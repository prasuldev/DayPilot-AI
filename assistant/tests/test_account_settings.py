"""Settings remain private across accounts and sessions, including bulk exports."""
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from dave.app import create_app
from dave.db import Memory, User
from sqlalchemy import select

ORIGIN = "http://localhost:8000"
USER = {"email": "alex@example.org", "password": "fixture password only"}
OTHER = {**USER, "email": "sam@example.org"}


@pytest.fixture
def accounts(tmp_path):
    url = f"sqlite:///{tmp_path / 'profile.sqlite'}"
    app = create_app(url, origin=ORIGIN)
    with TestClient(app, base_url=ORIGIN, headers={"Origin": ORIGIN}) as current:
        other = TestClient(app, base_url=ORIGIN, headers={"Origin": ORIGIN})
        current.post("/auth/register", json=USER).raise_for_status()
        other.post("/auth/register", json=OTHER).raise_for_status()
        yield current, other, url
        other.close()


def test_account_preferences_are_scoped_and_validated(accounts):
    current, other, _ = accounts
    profile = {"display_name": "  Alex  ", "style": "tutor", "language": "Tamil",
               "instructions": "Use everyday examples", "enabled": True}
    original = other.get("/workspace").json()["profile"]
    result = current.put("/account/profile", json=profile)
    assert result.json() == {**profile, "display_name": "Alex"}
    assert other.get("/workspace").json()["profile"] == original
    for invalid in ({"enabled": "yes"}, {"display_name": "x" * 49}, {"instructions": "x" * 1001},
                    {"style": "arbitrary"}, {"language": "unknown"}, {"user_id": 2}):
        assert current.put("/account/profile", json=invalid).status_code == 422
    assert current.get("/workspace").json()["profile"] == result.json()
    assert current.put("/account/profile", json={}).json() == original


def test_export_is_complete_and_excludes_other_accounts_and_credentials(accounts):
    current, other, url = accounts
    for client, key in [(current, "first"), (other, "second")]:
        client.put("/account/profile", json={"display_name": key}).raise_for_status()
        client.post("/tasks", json={"title": key, "minutes": 30}).raise_for_status()
        client.post("/reminders", json={"title": key, "due_at": "2086-01-01T10:00:00Z"}).raise_for_status()
        client.post("/plans", json={"windows": [
            {"start": "2086-01-01T09:00:00Z", "end": "2086-01-01T11:00:00Z"}]}).raise_for_status()
        chat = client.post("/conversations").json()
        client.post(f"/conversations/{chat['id']}/turns", json={"message": key}).raise_for_status()
        client.post("/memories", json={"text": key}).raise_for_status()
    engine = create_engine(url)
    with Session(engine) as db:
        account_id = db.scalar(select(User.id).where(User.email == USER["email"]))
        db.add_all([Memory(user_id=account_id, text=f"note {i}") for i in range(102)])
        db.commit()
    engine.dispose()
    response = current.post("/account/export")
    assert response.headers["cache-control"] == "no-store"
    data = response.json()
    assert data["email"] == USER["email"]
    assert data["profile"]["display_name"] == "first"
    assert len(data["memories"]) == 103
    assert data["chats"][0]["turns"][0]["prompt"] == "first"
    assert len(data["tasks"]) == len(data["reminders"]) == len(data["plans"]) == 1
    for forbidden in ("second", OTHER["email"], "password", "token_hash", current.cookies["dave-session"]):
        assert forbidden not in response.text


def test_revoke_only_other_sessions_for_current_account(accounts):
    current, other, _ = accounts
    with TestClient(current.app, base_url=ORIGIN, headers={"Origin": ORIGIN}) as old:
        old.post("/auth/login", json=USER).raise_for_status()
        assert current.get("/account/sessions").json() == {"active": 2}
        assert other.get("/account/sessions").json() == {"active": 1}
        assert current.delete("/account/sessions/others").status_code == 204
        assert old.get("/workspace").status_code == 401
        assert current.get("/account/sessions").json() == {"active": 1}
        assert other.get("/workspace").status_code == 200
        assert current.delete("/account/sessions/others").status_code == 204


def test_settings_require_auth_and_origin(accounts):
    current, _, _ = accounts
    for method, path in (("POST", "/account/export"), ("PUT", "/account/profile"),
                         ("DELETE", "/account/sessions/others")):
        assert current.request(method, path, headers={"Origin": "https://example.org"}, json={}).status_code == 403
    current.post("/auth/logout").raise_for_status()
    assert current.get("/account/sessions").status_code == 401
    assert current.post("/account/export").status_code == 401
    assert current.put("/account/profile", json={}).status_code == 401
    assert current.delete("/account/sessions/others").status_code == 401
