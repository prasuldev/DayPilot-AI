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


def test_incomplete_output_is_never_presented_as_an_answer():
    with pytest.raises(IntelligenceUnavailable):
        response_text({"status": "incomplete"})
