import os

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text

from dave.app import create_app

ORIGIN = "http://localhost:8000"
HEADERS = {"Origin": ORIGIN}
PASSWORD = "correct horse battery staple"


@pytest.fixture
def workspace(tmp_path):
    url = os.environ.get("DAVE_TEST_DATABASE_URL", f"sqlite:///{tmp_path / 'workspace.db'}")
    with TestClient(create_app(url, origin=ORIGIN), base_url=ORIGIN) as client:
        yield client, url


def register(client, email):
    response = client.post("/auth/register", json={"email": email, "password": PASSWORD}, headers=HEADERS)
    assert response.status_code == 201, response.text
    assert "HttpOnly" in response.headers["set-cookie"]
    assert "SameSite=strict" in response.headers["set-cookie"]


def test_private_workspace_and_sessions(workspace):
    client, url = workspace
    assert client.get("/workspace").status_code == 401
    assert client.post("/auth/register", json={"email": "one@example.org", "password": PASSWORD}).status_code == 403
    register(client, "one@example.org")
    original_token = client.cookies.get("dave-session")
    task = client.post("/tasks", json={"title": "Private task", "minutes": 15}, headers=HEADERS).json()
    memory = client.post("/memories", json={"text": "Prefer afternoons"}, headers=HEADERS).json()
    assert client.get("/workspace").json()["memories"] == [memory]
    assert client.get("/admin/analytics").status_code == 403

    assert client.post("/auth/logout", headers=HEADERS).status_code == 200
    assert client.get("/workspace").status_code == 401
    client.cookies.set("dave-session", original_token)
    assert client.get("/workspace").status_code == 401
    client.cookies.clear()

    register(client, "two@example.org")
    assert client.get("/workspace").json()["open_count"] == 0
    assert client.get("/workspace").json()["tasks"] == []
    assert client.delete(f"/memories/{memory['id']}", headers=HEADERS).status_code == 404
    assert client.patch(f"/tasks/{task['id']}", json={"status": "completed"}, headers=HEADERS).status_code == 404
    assert client.post("/auth/login", json={"email": "one@example.org", "password": "a bad password"}, headers=HEADERS).status_code == 401

    engine = create_engine(url)
    with engine.begin() as db:
        db.execute(text("UPDATE users SET admin = true WHERE email = :email"), {"email": "one@example.org"})
    engine.dispose()
    response = client.post("/auth/login", json={"email": "one@example.org", "password": PASSWORD}, headers=HEADERS)
    assert response.status_code == 200
    assert client.get("/workspace").json()["open_count"] == 1
    assert client.get("/workspace").json()["tasks"] == [task]
    assert client.get("/admin/analytics").json()["users"] >= 2
    assert client.delete(f"/memories/{memory['id']}", headers=HEADERS).status_code == 204


def test_daily_plan_and_persisted_reminders(workspace):
    client, _ = workspace
    register(client, "planner@example.org")

    def add_task(title, minutes, priority):
        response = client.post("/tasks", json={
            "title": title, "priority": priority, "minutes": minutes,
        }, headers=HEADERS)
        assert response.status_code == 201
        return response.json()["id"]

    long = add_task("Oversized", 90, "high")
    short = add_task("Write the brief", 25, "medium")
    review = add_task("Review the brief", 10, "low")
    windows = [{"start": "2026-12-10T09:00:00+04:00", "end": "2026-12-10T09:40:00+04:00"}]
    response = client.post("/plans", json={"windows": windows, "break_minutes": 5}, headers=HEADERS)
    assert response.status_code == 201
    plan = response.json()
    assert [slot["task_id"] for slot in plan["slots"]] == [short, review]
    assert plan["slots"][1]["start"] == "2026-12-10T05:30:00+00:00"
    assert plan["unscheduled_task_ids"] == [long]
    assert client.get("/workspace").json()["plans"] == [plan]
    assert client.post("/plans", json={"windows": windows * 2}, headers=HEADERS).status_code == 422

    response = client.post("/reminders", json={
        "title": "Review plan", "due_at": "2020-01-01T00:00:00Z",
    }, headers=HEADERS)
    assert response.status_code == 201
    reminder = response.json()
    assert client.get("/reminders/due").json()[0]["id"] == reminder["id"]
    response = client.post(f"/reminders/{reminder['id']}/acknowledge", headers=HEADERS)
    assert response.json()["acknowledged"] is True
    assert client.get("/reminders/due").json() == []


def test_unconfigured_intelligence_requires_session_and_fails_explicitly(workspace, monkeypatch):
    client, _ = workspace
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    monkeypatch.delenv("DAVE_OPENAI_MODEL", raising=False)
    question = {"message": "What is on the schedule?"}
    assert client.post("/intelligence/ask", json=question, headers=HEADERS).status_code == 401
    register(client, "intelligence@example.org")
    assert client.post("/intelligence/ask", json=question, headers=HEADERS).status_code == 503


def test_hosted_preview_requires_invite_for_registration(tmp_path, monkeypatch):
    invite = "one-time-local-test-invite-value"
    monkeypatch.setenv("DAVE_PREVIEW_INVITE", invite)
    url = f"sqlite:///{tmp_path / 'invite.db'}"
    with TestClient(create_app(url, origin=ORIGIN), base_url=ORIGIN) as client:
        assert client.get("/preview/config").json() == {"invite_required": True, "temporary_storage": False}
        data = {"email": "invited@example.org", "password": PASSWORD}
        assert client.post("/auth/register", json=data, headers=HEADERS).status_code == 403
        assert client.post("/auth/register", json={**data, "invite_code": invite}, headers=HEADERS).status_code == 201


def test_https_temporary_preview_is_explicit_and_invite_only(monkeypatch):
    origin = "https://dave-preview.example.org"
    monkeypatch.setenv("DAVE_TEMPORARY_PREVIEW", "1")
    invite = "preview-only-test-authorization"
    monkeypatch.setenv("DAVE_PREVIEW_INVITE", invite)
    with TestClient(create_app(origin=origin), base_url=origin) as client:
        assert client.get("/health").json() == {"status": "ok"}
        assert client.get("/preview/config").json() == {
            "invite_required": True, "temporary_storage": True,
        }
        response = client.post("/auth/register", json={
            "email": "temporary@example.org", "password": PASSWORD, "invite_code": invite,
        }, headers={"Origin": origin})
        assert response.status_code == 201
        assert "Secure" in response.headers["set-cookie"]
        assert client.get("/workspace").status_code == 200


def test_conversation_history_is_saved_and_private(workspace, monkeypatch):
    client, _ = workspace
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    monkeypatch.delenv("DAVE_OPENAI_MODEL", raising=False)
    assert client.get("/conversations").status_code == 401
    register(client, "chat-owner@example.org")
    response = client.post("/conversations", headers=HEADERS)
    assert response.status_code == 201
    conversation = response.json()
    assert conversation["title"] == "New chat"
    path = f"/conversations/{conversation['id']}"
    response = client.post(f"{path}/turns", json={"message": "Help me plan my day"}, headers=HEADERS)
    assert response.status_code == 201
    turn = response.json()
    assert turn["answer"] is None
    assert "provider is not connected" in turn["error"]
    assert client.get(path).json()["turns"] == [turn]
    assert client.get("/conversations").json()[0]["title"] == "Help me plan my day"
    assert client.patch(path, json={"title": "Morning plan"}, headers=HEADERS).json()["title"] == "Morning plan"
    assert client.post("/auth/logout", headers=HEADERS).status_code == 200

    register(client, "chat-visitor@example.org")
    assert client.get("/conversations").json() == []
    assert client.get(path).status_code == 404
    assert client.patch(path, json={"title": "Wrong user"}, headers=HEADERS).status_code == 404
    assert client.post(f"{path}/turns", json={"message": "Wrong user"}, headers=HEADERS).status_code == 404
    assert client.delete(path, headers=HEADERS).status_code == 404

    assert client.post("/auth/login", json={
        "email": "chat-owner@example.org", "password": PASSWORD,
    }, headers=HEADERS).status_code == 200
    assert client.get(path).json()["title"] == "Morning plan"
    assert client.delete(path, headers=HEADERS).status_code == 204
    assert client.get(path).status_code == 404
    assert client.get("/conversations").json() == []


def test_password_recovery(workspace, monkeypatch):
    from dave import providers
    client, url = workspace
    address = "recover@example.org"
    register(client, address)
    sent = []

    async def capture(to, subject, body, key):
        assert to == address
        assert ORIGIN + "/#reset=" in body
        sent.append(body.split("#reset=")[1].split()[0])

    monkeypatch.setattr(providers, "email", capture)
    monkeypatch.delenv("RESEND_API_KEY", raising=False)

    def request_link(email=address):
        return client.post("/auth/forgot-password", json={"email":email}, headers=HEADERS)

    assert request_link().status_code == 503
    monkeypatch.setenv("RESEND_API_KEY", "test")
    monkeypatch.setenv("DAVE_EMAIL_FROM", "sender@example.org")
    unknown = request_link("missing@example.org")
    assert not sent
    known = request_link()
    assert known.status_code == unknown.status_code == 202
    assert known.json() == unknown.json()
    assert len(sent) == 1
    password = "my new strong password"

    def change(token):
        return client.post("/auth/reset-password", headers=HEADERS,
                           json={"token":token, "password":password})

    with create_engine(url).begin() as conn:
        stored = conn.execute(text("SELECT value FROM verification_challenges WHERE key LIKE 'reset:%'")).scalar()
        assert stored and sent[0] not in stored
        conn.execute(text("UPDATE verification_challenges SET expires=0 WHERE key LIKE 'reset:%'"))
    assert change(sent[0]).status_code == 400
    assert request_link().status_code == request_link().status_code == 202
    assert change(sent[1]).status_code == 400
    assert change(sent[2]).status_code == 200
    assert change(sent[2]).status_code == 400
    assert client.get("/workspace").status_code == 401
    for value, status in [(PASSWORD,401),(password,200)]:
        assert client.post("/auth/login",headers=HEADERS,json={"email":address,"password":value}).status_code == status
    assert request_link().status_code == 429


@pytest.mark.parametrize('status, attempts', [(503, 2), (403, 1)])
def test_reset_delivery_retry(workspace, monkeypatch, status, attempts):
    import httpx
    from dave import providers
    client, _ = workspace
    address = 'retry@example.org'
    register(client, address)
    monkeypatch.setenv('RESEND_API_KEY', 'test')
    monkeypatch.setenv('DAVE_EMAIL_FROM', 'sender@example.org')
    deliveries = []

    async def deliver(self, method, url, **kwargs):
        deliveries.append((kwargs['headers']['Idempotency-Key'], kwargs['json']['text']))
        return httpx.Response(status if len(deliveries) == 1 else 200,
                              request=httpx.Request(method, url), json={'id': 'test'})

    monkeypatch.setattr(providers.httpx.AsyncClient, 'request', deliver)
    response = client.post('/auth/forgot-password', json={'email': address}, headers=HEADERS)
    assert response.status_code == 202
    assert len(deliveries) == attempts
    assert len(set(deliveries)) == 1
