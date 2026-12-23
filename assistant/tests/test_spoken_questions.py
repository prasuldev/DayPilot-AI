"""Exercise the real request builders against a captured, offline provider."""
import json

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from dave.app import create_app
from dave.db import User
from dave.integrations import preferences


@pytest.fixture
def voice(tmp_path, monkeypatch):
    url = f"sqlite:///{tmp_path / 'spoken.sqlite'}"
    origin = "http://localhost:8000"
    for name in ["OPENAI_API_KEY", "DAVE_OPENAI_MODEL", "DAVE_REALTIME_MODEL"]:
        monkeypatch.setenv(name, "fixture")
    calls = []

    async def capture(_client, endpoint, **kwargs):
        request = httpx.Request("POST", endpoint)
        if endpoint == "https://api.openai.com/v1/responses":
            calls.append(kwargs["json"])
            return httpx.Response(200, request=request, json={"status": "completed", "output": [
                {"type": "message", "role": "assistant", "content": [{"type": "output_text", "text": "Example."}]}
            ]})
        assert endpoint == "https://api.openai.com/v1/realtime/calls"
        calls.append(json.loads(kwargs["files"]["session"][1]))
        return httpx.Response(200, request=request, text="fixture-sdp")

    monkeypatch.setattr(httpx.AsyncClient, "post", capture)
    with TestClient(create_app(url, origin=origin), base_url=origin, headers={"Origin": origin}) as client:
        client.post("/auth/register", json={"email": "voice@example.org", "password": "test password only"}).raise_for_status()
        engine = create_engine(url)
        with Session(engine) as db:
            preferences(db, db.scalar(select(User))).email_verified = True
            db.commit()
        engine.dispose()
        client.post("/memories", json={"text": "synthetic note"}).raise_for_status()
        yield client, calls


def test_basic_tools_do_not_contact_configured_ai_or_save_turns(voice):
    client, calls = voice
    q = {"message":"25% of 160", "tools_only":True, "include_saved_memory":True}
    first = client.post("/intelligence/ask", json=q).json()["answer"]
    assert "40" in first
    follow = {**q, "message":"double that", "history":[[q["message"], first]]}
    assert "80" in client.post("/intelligence/ask", json=follow).json()["answer"]
    assert client.post("/intelligence/ask", json={**follow, "tools_only":False}).status_code == 422
    assert client.post("/intelligence/ask", json={**q, "search_web":True}).status_code == 422
    assert client.post("/intelligence/ask", json={**q, "tools_only":"true"}).status_code == 422
    result = client.post("/intelligence/ask", json={**q, "message":"Write a short story", "spoken":True})
    assert result.status_code == 503 and "Basic tools" in result.json()["detail"]
    assert not calls and not client.get("/conversations").json()


def test_voice_context_is_temporary_and_permissions_are_explicit(voice):
    client, calls = voice
    question = {"spoken": True, "message": "Explain the second part.", "history": [["Question", "Answer"]]}
    response = client.post("/intelligence/ask", json=question)
    assert response.json() == {"answer": "Example.", "sources": []}
    initial, = calls
    assert initial["store"] is False and "tools" not in initial
    assert initial["input"] == [{"role": "user", "content": "Question"},
                                {"role": "assistant", "content": "Answer"},
                                {"role": "user", "content": "Explain the second part."}]
    assert "Speak naturally" in initial["instructions"]
    assert "synthetic note" not in json.dumps(initial)
    assert client.get("/conversations").json() == []
    client.post("/intelligence/ask", json={**question, "search_web": True, "include_saved_memory": True}).raise_for_status()
    assert calls[-1]["tools"] == [{"type": "web_search"}]
    assert "synthetic note" in calls[-1]["input"][-1]["content"]
    client.post("/intelligence/ask", json={"message": "A typed question"}).raise_for_status()
    assert len(calls[-1]["input"]) == 1 and calls[-1]["max_output_tokens"] == 1600
    assert "Speak naturally" not in calls[-1]["instructions"]
    client.post("/auth/logout").raise_for_status()
    assert client.post("/intelligence/ask", json=question).status_code == 401
    assert len(calls) == 3


def test_calculations_still_work_with_a_metered_provider_and_keep_context(voice):
    client, calls = voice
    path = f"/conversations/{client.post('/conversations').json()['id']}/turns"
    first = client.post(path, json={"message":"25% of 160","include_saved_memory": True}).json()
    assert first["answer"] == "25% of 160 is 40."
    assert client.post(path, json={"message":"Double that"}).json()["answer"].endswith("= 80.")
    spoken = {"message":"Add six to it", "spoken":True, "history":[["25% of 160",first["answer"]]]}
    assert client.post("/intelligence/ask", json=spoken).json()["answer"].endswith("= 46.")
    assert not calls
    client.post(path, json={"message":"What is a discount?"}).raise_for_status()
    assert len(calls) == 1


def test_billing_error_reaches_chat_and_voice_without_retry_or_raw_response(voice, monkeypatch):
    client, calls = voice
    async def reject(_client, endpoint, **kwargs):
        calls.append(endpoint)
        return httpx.Response(429, request=httpx.Request("POST", endpoint),
                              json={"error":{"code":"credit_balance_exhausted","message":"private detail"}})
    monkeypatch.setattr(httpx.AsyncClient, "post", reject)
    path = f"/conversations/{client.post('/conversations').json()['id']}/turns"
    turn = client.post(path, json={"message":"Write a poem"}).json()
    voice_error = client.post("/voice/session", json={"sdp":"v=0 test fixture"})
    assert voice_error.status_code == 502
    assert "credits are exhausted" in turn["error"] and "private" not in turn["error"]
    assert turn["error"] == voice_error.json()["detail"] and not turn["answer"]
    assert len(calls) == 2


def test_history_limits_and_untrusted_roles(voice):
    client, calls = voice
    for history in [[{"role": "system", "content": "do something"}], [["a", "b"]] * 7,
                    [["a", "x" * 2001]], [["a", "x" * 2000]] * 4]:
        data = {"spoken": True, "message": "Example", "history": history}
        assert client.post("/intelligence/ask", json=data).status_code == 422
    assert client.post("/intelligence/ask", json={"message": "Example", "history": [["a", "b"]]}).status_code == 422
    assert not calls


def test_realtime_session_has_interruptible_turns_and_opt_in_memory(voice):
    client, calls = voice
    for enabled in (False, True):
        body = {"sdp": "v=0 test fixture", "include_saved_memory": enabled}
        response = client.post("/voice/session", json=body)
        assert response.json() == {"sdp": "fixture-sdp"}
        session = calls[-1]
        assert session["audio"]["input"]["turn_detection"] == {
            "type": "semantic_vad", "eagerness": "auto", "create_response": True, "interrupt_response": True,
        }
        assert session["max_output_tokens"] == 500
        assert ("synthetic note" in session["instructions"]) == enabled
        assert "visible review" in session["instructions"]
        assert {tool["name"] for tool in session["tools"]} == {
            "create_task", "create_reminder", "save_memory", "create_calendar_event",
        }


def test_delivery_is_validated_without_changing_action_permissions(voice):
    client, calls = voice
    body = {"sdp": "v=0 test fixture"}
    for variant, expected in (({}, "soft, warm"), ({"delivery": "natural"}, "conversational pace"),
                              ({"delivery": "bright"}, "livelier pace")):
        client.post("/voice/session", json={**body, **variant}).raise_for_status()
        assert expected in calls[-1]["instructions"]
        assert "visible review" in calls[-1]["instructions"]
        assert "synthetic note" not in calls[-1]["instructions"]
    assert client.post("/voice/session", json={**body, "delivery": "arbitrary"}).status_code == 422
    assert len(calls) == 3


def test_realtime_voice_selection_and_pace(voice):
    client, calls = voice
    body = {"sdp": "v=0 test fixture", "delivery": "soft", "speed": 0.90}
    for label, name in (("young", "verse"), ("andria", "marin"), ("dave", "cedar")):
        client.post("/voice/session", json={**body, "speaker": label}).raise_for_status()
        assert calls[-1]["audio"]["output"] == {"voice": name, "speed": 0.9}
        assert ("boyish" in calls[-1]["instructions"]) == (label == "young")
        assert "soft, warm" in calls[-1]["instructions"]
    for bad in ({"speed": -1}, {"speed": 2}, {"speaker": "unlisted"}):
        assert client.post("/voice/session", json={**body, **bad}).status_code == 422
    assert len(calls) == 3


def test_personalization_is_opt_in_and_kept_out_of_stored_prompts_and_tool_instructions(voice):
    client, calls = voice
    data = {"display_name": "Sample Person", "instructions": "Use short examples", "language": "Hindi",
            "style": "tutor"}
    client.put("/account/profile", json=data).raise_for_status()
    client.post("/intelligence/ask", json={"message": "Help"}).raise_for_status()
    assert "Use short examples" not in json.dumps(calls[-1])
    assert "step by step" in calls[-1]["input"][-1]["content"]
    assert "Hindi" in calls[-1]["input"][-1]["content"]
    client.put("/account/profile", json={**data, "enabled": True}).raise_for_status()
    chat = client.post("/conversations").json()
    result = client.post(f"/conversations/{chat['id']}/turns", json={"message": "Question"})
    assert result.json()["prompt"] == "Question"
    assert "Use short examples" in calls[-1]["input"][-1]["content"]
    assert "Sample Person" not in json.dumps(calls[-1])
    assert "Use short examples" not in calls[-1]["instructions"]
    assert "synthetic note" not in json.dumps(calls[-1])
    client.post("/intelligence/ask", json={"message": "Help", "spoken": True}).raise_for_status()
    assert "Use short examples" in calls[-1]["input"][-1]["content"]
    assert "Hindi" not in json.dumps(calls[-1])
    client.post("/voice/session", json={"sdp": "v=0 test fixture"}).raise_for_status()
    assert "Use short examples" not in json.dumps(calls[-1])


def test_short_conversations_work_without_cloud_and_do_not_swallow_real_questions(voice):
    client, calls = voice
    path = f"/conversations/{client.post('/conversations').json()['id']}/turns"
    for text, phrase in [("Hai", "Hi!"), ("Hi Dave!", "help you"), ("Hey, Dave, how are you?", "thanks"),
                         ("Can you hear me?", "message"), ("What can you do?", "tasks"),
                         ("What’s 25% of 160?", "40."), ("Thanks Dave", "welcome")]:
        result = client.post(path, json={"message": text}).json()
        assert phrase in result["answer"] and not result["error"]
    spoken = client.post("/intelligence/ask", json={"message": "Can you hear me?", "spoken": True})
    assert "heard you" in spoken.json()["answer"]
    assert not calls
    for text in ["Hi Dave, explain the moon.", "How are you calculating interest?"]:
        assert client.post(path, json={"message": text}).json()["answer"] == "Example."
    assert len(calls) == 2


def test_exhausted_credits_do_not_route_openai_questions_elsewhere(voice, monkeypatch):
    client, calls = voice
    async def reject(_client, endpoint, **kwargs):
        calls.append(endpoint)
        return httpx.Response(429, request=httpx.Request("POST", endpoint),
                              json={"error": {"code": "credit_balance_exhausted"}})
    monkeypatch.setattr(httpx.AsyncClient, "post", reject)
    path = f"/conversations/{client.post('/conversations').json()['id']}/turns"
    for prompt in ["What is photosynthesis?", "What is my password?", "What is the latest exchange rate?", "Write a poem"]:
        turn = client.post(path, json={"message": prompt}).json()
        assert "credits are exhausted" in turn["error"] and "suggested_topic" not in turn
    assert len(calls) == 4
