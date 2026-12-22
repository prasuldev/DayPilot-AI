"""No external requests. These tests exercise the full question and chat routes."""
import json

import httpx
import pytest
from fastapi.testclient import TestClient

from dave.app import create_app
from dave.knowledge import calculate


@pytest.mark.parametrize(("question", "fragment"), [
    ("What is 15 percent of 1,200?", "is 180."), ("Dave, what is twelve times five?", "= 60."),
    ("Convert 10 km to miles", "= 6.21371"), ("98.6 Fahrenheit in Celsius", "= 37"),
    ("1 hour in minutes", "= 60"), ("What is (4+5) * 2?", "= 18."),
    ("0.1 plus 0.2", "= 0.3."), ("9 divided by zero", "undefined"),
    ("What is 2x6?", "= 12."), ("eight minus twelve", "= -4."),
])
def test_calculations(question, fragment):
    assert fragment in calculate(question)


@pytest.mark.parametrize("text", ["", "7**2000", "__import__('os')", "1 /", "1 ft in kg",
                                  "1+2" * 90, "What is Python?", "double that", "What is 1999?"])
def test_unsupported_input(text):
    assert calculate(text) is None


@pytest.fixture
def workspace(tmp_path, monkeypatch):
    for name in ("OPENAI_API_KEY", "DAVE_OPENAI_MODEL"):
        monkeypatch.delenv(name, raising=False)
    calls = []

    async def get(client, url, **kwargs):
        calls.append((url, kwargs))
        request = httpx.Request("GET", url)
        if kwargs["params"]["gsrsearch"] == "offline":
            raise httpx.ConnectError("offline", request=request)
        pages = [{"title": "Second", "extract": "second", "index": 2, "pageid": 2},
                 {"title": "Solar energy", "extract": "Sample introduction. " * 36, "index": 1, "pageid": 123}]
        return httpx.Response(200, request=request, json={"query": {"pages": pages}})

    monkeypatch.setattr(httpx.AsyncClient, "get", get)
    origin = "http://localhost:8000"
    with TestClient(create_app(f"sqlite:///{tmp_path / 'chat.db'}", origin=origin),
                    base_url=origin, headers={"Origin": origin}) as client:
        register(client, "first")
        yield client, calls


def register(client, name):
    client.post("/auth/register", json={"email": f"{name}@example.org",
                                       "password": "sample test only"}).raise_for_status()


def test_lookup_explicit_only_and_no_private_context(workspace):
    client, calls = workspace
    client.post("/memories", json={"text": "private-note"}).raise_for_status()
    path = f"/conversations/{client.post('/conversations').json()['id']}/turns"
    client.post(path, json={"message": "private-history"}).raise_for_status()
    q = {"message": "What is solar energy?", "include_saved_memory": True}
    result = client.post(path, json={**q, "search_web": True}).json()
    assert not calls and result["suggested_topic"] == "solar energy"
    assert client.post(path, json={**q, "lookup_wikipedia": "true"}).status_code == 422
    result = client.post(path, json={**q, "lookup_wikipedia": True}).json()
    assert len(calls) == 1
    url, options = calls[0]
    assert url == "https://en.wikipedia.org/w/api.php"
    assert options["params"]["gsrsearch"] == "solar energy"
    assert "private-" not in json.dumps(calls)
    assert "Sample introduction" in result["answer"] and result["error"] is None
    assert result["sources"][0]["url"] == "https://en.wikipedia.org/?curid=123"
    assert "CC BY-SA" in result["sources"][1]["title"]
    assert client.get(path[:-6]).json()["turns"][-1] == result
    client.post("/auth/logout").raise_for_status()
    register(client, "second")
    assert client.get(path[:-6]).status_code == 404


def test_spoken_lookup_is_short_and_temporary(workspace):
    client, calls = workspace
    data = {"spoken": True, "message": "Tell me about solar energy.", "lookup_wikipedia": True,
            "history": [["Earlier", "Personal information"]]}
    result = client.post("/intelligence/ask", json=data).json()
    assert result["answer"].startswith("From Wikipedia") and len(result["answer"]) < 330
    assert len(calls) == 1 and "Personal information" not in json.dumps(calls)
    assert client.get("/conversations").json() == []
    assert client.post("/intelligence/ask", json={"message": "offline", "lookup_wikipedia": True}).status_code == 503
    client.post("/auth/logout").raise_for_status()
    assert client.post("/intelligence/ask", json=data).status_code == 401
    assert len(calls) == 2


def test_disconnected_ai_does_not_redirect_writing_requests_to_wikipedia(workspace):
    client, calls = workspace
    path = f"/conversations/{client.post('/conversations').json()['id']}/turns"
    response = client.post(path, json={"message":"Write a two-line poem about sunrise."}).json()
    assert response["error"] and "suggested_topic" not in response
    assert not calls


def test_calculation_context_and_lookup_guards(workspace):
    client, calls = workspace
    path = f"/conversations/{client.post('/conversations').json()['id']}/turns"
    first = client.post(path, json={"message": "25% of 160"}).json()
    assert "is 40." in first["answer"]
    assert "= 80." in client.post(path, json={"message": "Double that"}).json()["answer"]
    result = client.post("/intelligence/ask", json={"message": "Add six to it", "spoken": True,
                         "history": [["25% of 160", first["answer"]]]}).json()
    assert "= 46." in result["answer"]
    for text in ["my tasks", "my password", "hello@example.org", "123456789", "https://example.org/",
                 "latest market news", "today's weather", "X" * 130]:
        turn = client.post(path, json={"message": text, "lookup_wikipedia": True}).json()
        assert turn["error"] and not turn["answer"]
    assert not calls
