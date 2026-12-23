"""Provider contract tests use synthetic replies only. No remote services or real API keys."""
import asyncio

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from dave import ai_models
from dave.app import create_app
from dave.db import TurnProvider
from dave.intelligence import IntelligenceUnavailable


def completion(answer="A synthetic reply."):
    return {"choices": [{"finish_reason": "stop", "message": {"role": "assistant", "content": answer}}]}


@pytest.fixture
def requests_sent(monkeypatch):
    calls = []
    for name, info in ai_models.PROVIDERS.items():
        if info.key_env:
            monkeypatch.setenv(info.key_env, "dummy-" + name)
        monkeypatch.setenv(info.model_env, "fixture-" + name)
    monkeypatch.setenv("DAVE_OPENROUTER_HOST", "test-host")

    async def send(client, url, *, headers, json):
        calls.append((url, headers, json))
        payload = completion()
        if url == ai_models.PROVIDERS["claude"].endpoint:
            payload = {"role": "assistant", "stop_reason": "end_turn",
                       "content": [{"type": "thinking", "thinking": "hidden"}, {"type": "text", "text": "A synthetic reply."}]}
        if url == "https://api.openai.com/v1/responses":
            payload = {"status": "completed", "output": [{"role": "assistant", "type": "message",
                       "content": [{"type": "output_text", "text": "OpenAI sample."}]}]}
        return httpx.Response(200, request=httpx.Request("POST", url), json=payload)

    monkeypatch.setattr(httpx.AsyncClient, "post", send)
    return calls


@pytest.mark.parametrize("name", [name for name in ai_models.PROVIDERS if name != "openai"])
def test_each_provider_uses_only_its_own_credentials_and_final_text(name, requests_sent):
    result = asyncio.run(ai_models.ask_alternative(name, "Follow-up?", memory=["Allowed note"],
                          history=[("first", "first answer")], spoken=True))
    assert result == {"answer": "A synthetic reply.", "sources": []}
    (url, headers, body), = requests_sent
    spec = ai_models.PROVIDERS[name]
    assert url == spec.endpoint and body["model"] == "fixture-" + name
    assert body[spec.limit_field] == 800 and "tools" not in body
    assert "Allowed note" in body["messages"][-1]["content"]
    assert body["messages"][-2] == {"role": "assistant", "content": "first answer"}
    if name == "claude":
        assert headers["x-api-key"] == "dummy-claude" and "Authorization" not in headers
        assert "Speak naturally" in body["system"]
    else:
        assert headers == ({} if name == "ollama" else {"Authorization": "Bearer dummy-" + name})
        assert "Speak naturally" in body["messages"][0]["content"]
    if name == "openrouter":
        assert body["provider"] == {"only": ["test-host"], "allow_fallbacks": False}


@pytest.mark.parametrize("code", [401, 402, 429, 503])
def test_provider_failure_is_private_and_never_retried(requests_sent, monkeypatch, code):
    async def fail(client, url, **kwargs):
        requests_sent.append(url)
        return httpx.Response(code, request=httpx.Request("POST", url), text="private provider detail")
    monkeypatch.setattr(httpx.AsyncClient, "post", fail)
    with pytest.raises(IntelligenceUnavailable) as caught:
        asyncio.run(ai_models.ask_alternative("muse", "Private question", history=[], memory=[]))
    assert str(caught.value).startswith("Meta Muse") and "private" not in str(caught.value).lower()
    assert requests_sent == ["https://api.meta.ai/v1/chat/completions"]


@pytest.mark.parametrize("payload", [completion(""), completion(["raw"]), {"choices": []},
    {"choices": [{"finish_reason": "length", "message": {"role": "assistant", "content": "partial"}}]}])
def test_empty_truncated_or_malformed_replies_fail_closed(requests_sent, monkeypatch, payload):
    async def bad(client, url, **kwargs):
        return httpx.Response(200, request=httpx.Request("POST", url), json=payload)
    monkeypatch.setattr(httpx.AsyncClient, "post", bad)
    with pytest.raises(IntelligenceUnavailable):
        asyncio.run(ai_models.ask_alternative("gemini", "Sample question", history=[], memory=[]))


def test_authenticated_switch_isolates_turns_and_preserves_legacy_chats(tmp_path, requests_sent, monkeypatch):
    url = f"sqlite:///{tmp_path / 'providers.db'}"
    origin = "http://localhost:8000"
    with TestClient(create_app(url, origin=origin), base_url=origin, headers={"Origin": origin}) as client:
        assert client.get("/integrations/status").status_code == 401
        client.post("/auth/register", json={"email": "demo@example.org", "password": "provider test only"}).raise_for_status()
        status = client.get("/integrations/status")
        assert "dummy-" not in status.text and "fixture-" not in status.text
        assert {item["id"] for item in status.json()["ai_providers"] if item["configured"]} == set(ai_models.PROVIDERS)
        client.post("/memories", json={"text": "I like blue skies."}).raise_for_status()
        cid = client.post("/conversations").json()["id"]
        path = f"/conversations/{cid}"
        send = lambda **kw: client.post(path + "/turns", json=kw)
        assert send(message="Explain the Moon").json()["provider"] == "OpenAI GPT"
        # Simulate a conversation saved before provider tracking was added.
        engine = create_engine(url)
        with Session(engine) as db:
            db.delete(db.scalar(select(TurnProvider)))
            db.commit()
        assert send(provider="muse", message="Explain sunlight").json()["provider"] == "Meta Muse"
        assert "Moon" not in str(requests_sent[-1]) and "blue skies" not in str(requests_sent[-1])
        assert send(provider="claude", message="Why do skies look blue?", include_saved_memory=True).is_success
        assert "blue skies" in str(requests_sent[-1]) and "sunlight" not in str(requests_sent[-1])
        assert send(provider="muse", message="Give an example").is_success
        assert "sunlight" in str(requests_sent[-1]) and "skies" not in str(requests_sent[-1])
        assert send(message="Explain further").is_success
        assert "Moon" in str(requests_sent[-1]) and "sunlight" not in str(requests_sent[-1])
        assert client.get(path).json()["turns"][1]["provider"] == "Meta Muse"
        assert client.post("/intelligence/ask", json={"message": "Explain sunrise", "spoken": True, "provider": "claude"}).is_success
        assert requests_sent[-1][2]["max_tokens"] == 800
        assert len(requests_sent) == 6
        assert send(provider="unknown", message="Explain wind").status_code == 422
        assert send(provider="claude", search_web=True, message="Explain wind").status_code == 422
        monkeypatch.delenv("META_API_KEY")
        assert send(provider="muse", message="Explain rain").status_code == 503
        assert send(provider="muse", message="15% of 240").is_success
        monkeypatch.delenv("DAVE_OPENROUTER_HOST")
        assert not ai_models.configured("openrouter")
        assert send(provider="openrouter", message="Explain clouds").status_code == 503
        assert len(requests_sent) == 6
        client.delete(path).raise_for_status()
        with Session(engine) as db:
            assert db.scalar(select(TurnProvider)) is None
        engine.dispose()
