import pytest

from dave.intelligence import IntelligenceUnavailable, response_text


def test_extracts_answer_and_safe_citations():
    payload = {"status": "completed", "output": [
        {"type": "web_search_call"},
        {"type": "message", "role": "assistant", "content": [{
            "type": "output_text", "text": "Answer with a source.", "annotations": [
                {"type": "url_citation", "url": "https://example.org/report", "title": "Report"},
                {"type": "url_citation", "url": "https://example.org/report", "title": "Report"},
                {"type": "url_citation", "url": "javascript:alert(1)", "title": "Unsafe"},
            ],
        }]},
    ]}
    assert response_text(payload) == {
        "answer": "Answer with a source.",
        "sources": [{"title": "Report", "url": "https://example.org/report"}],
    }


def test_provider_errors_are_actionable_without_exposing_credentials(monkeypatch):
    import asyncio
    import httpx
    from dave.intelligence import ask_openai
    async def reject(client, url, **kwargs):
        return httpx.Response(401, request=httpx.Request("POST",url), text="secret response detail")
    monkeypatch.setattr(httpx.AsyncClient,"post",reject)
    with pytest.raises(IntelligenceUnavailable, match="OpenAI key") as error:
        asyncio.run(ask_openai("Test",memory=[],search_web=False,api_key="private-token",model="test"))
    assert "secret" not in str(error.value) and "private-token" not in str(error.value)


def test_incomplete_output_is_never_presented_as_an_answer():
    with pytest.raises(IntelligenceUnavailable):
        response_text({"status": "incomplete"})


@pytest.mark.parametrize("code,expected", [
    ("billing_not_active", "inactive"),
    ("credit_balance_exhausted", "credits are exhausted"),
    ("api_key_spend_limit_exceeded", "key reached"),
    ("project_spend_limit_exceeded", "project reached"),
    ("organization_spend_limit_exceeded", "spending limit"),
    ("organization_usage_limit_exceeded", "usage limit"),
    ("slow_down", "rate limit"),
    ("rate_limit_exceeded", "rate limit"),
    ("insufficient_quota", "credit balance and spending limits"),
    ("unknown", "credit balance and spending limits"),
])
def test_quota_error_does_not_guess_the_billing_cause(code, expected):
    import httpx
    from dave.intelligence import usage_limit_message
    error = {"code": code, "type": "insufficient_quota", "message": "private account detail"}
    message = usage_limit_message(httpx.Response(429, json={"error": error}))
    assert expected in message and "private" not in message


def test_unknown_limit_responses_are_safe():
    import httpx
    from dave.intelligence import usage_limit_message
    for body in ("private", "[]", '{"error":null}', '{"error":{"code":["private"]}}'):
        message = usage_limit_message(httpx.Response(429, text=body))
        assert "usage limit" in message and "private" not in message
