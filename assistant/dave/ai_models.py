"""Opt-in text providers for Dave. Credentials, endpoints and model IDs stay on the server."""
from dataclasses import dataclass
import os
import re

import httpx

from .intelligence import IntelligenceUnavailable, question_context


@dataclass(frozen=True)
class Provider:
    label: str
    key_env: str
    model_env: str
    endpoint: str = ""
    limit_field: str = "max_tokens"

    def ready(self):
        return bool(os.getenv(self.model_env, "").strip()
                    and (not self.key_env or os.getenv(self.key_env, "").strip()))


PROVIDERS = {
    "openai": Provider("OpenAI GPT", "OPENAI_API_KEY", "DAVE_OPENAI_MODEL"),
    "claude": Provider("Claude", "ANTHROPIC_API_KEY", "DAVE_CLAUDE_MODEL",
                       "https://api.anthropic.com/v1/messages"),
    "muse": Provider("Meta Muse", "META_API_KEY", "DAVE_MUSE_MODEL",
                     "https://api.meta.ai/v1/chat/completions", "max_completion_tokens"),
    "gemini": Provider("Gemini", "GEMINI_API_KEY", "DAVE_GEMINI_MODEL",
                       "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions"),
    "mistral": Provider("Mistral", "MISTRAL_API_KEY", "DAVE_MISTRAL_MODEL",
                        "https://api.mistral.ai/v1/chat/completions"),
    "deepseek": Provider("DeepSeek", "DEEPSEEK_API_KEY", "DAVE_DEEPSEEK_MODEL",
                         "https://api.deepseek.com/chat/completions"),
    "grok": Provider("Grok", "XAI_API_KEY", "DAVE_GROK_MODEL",
                     "https://api.grok.com/v1/chat/completions", "max_completion_tokens"),
    "groq": Provider("Groq", "GROQ_API_KEY", "DAVE_GROQ_MODEL",
                     "https://api.groq.com/openai/v1/chat/completions", "max_completion_tokens"),
    "openrouter": Provider("OpenRouter", "OPENROUTER_API_KEY", "DAVE_OPENROUTER_MODEL",
                           "https://openrouter.ai/api/v1/chat/completions"),
    "ollama": Provider("Ollama", "", "DAVE_OLLAMA_MODEL",
                       "http://127.0.0.1:11434/v1/chat/completions"),
}


def router_host():
    name = os.getenv("DAVE_OPENROUTER_HOST", "").strip()
    return name if re.fullmatch(r"[A-Za-z0-9_./-]{1,100}", name) else ""


def configured(name):
    return PROVIDERS[name].ready() and (name != "openrouter" or bool(router_host()))


def catalog():
    # Give setup hints, never configuration values, and never probe a paid API.
    return [{"id": name, "label": spec.label, "configured": configured(name),
             "variables": [v for v in (spec.key_env, spec.model_env,
                                       "DAVE_OPENROUTER_HOST" if name == "openrouter" else "") if v]}
            for name, spec in PROVIDERS.items()]


def extract_answer(name, data):
    if name == "claude":
        if data.get("stop_reason") != "end_turn" or data.get("role") != "assistant":
            raise ValueError("Incomplete response")
        parts = [part["text"] for part in data["content"] if part["type"] == "text"]
        answer = "\n".join(parts)
    else:
        first = data["choices"][0]
        message = first["message"]
        if first.get("finish_reason") != "stop" or message.get("role") != "assistant" or message.get("tool_calls"):
            raise ValueError("Incomplete response")
        answer = message["content"]
    if not isinstance(answer, str) or not answer.strip() or len(answer) > 32000:
        raise ValueError("Invalid response")
    return {"answer": answer.strip(), "sources": []}


async def ask_alternative(name, message, *, memory, history, spoken=False):
    spec = PROVIDERS[name]
    if not spec.endpoint or not configured(name):
        raise IntelligenceUnavailable("This provider is unavailable. Choose another in Settings → Apps.")
    instructions, messages = question_context(
        message, memory=memory, search_web=False, history=history, spoken=spoken)
    key = os.environ[spec.key_env].strip() if spec.key_env else None
    body = {"model": os.environ[spec.model_env].strip(), "messages": messages,
            spec.limit_field: 800 if spoken else 1600}
    if name == "claude":
        headers = {"x-api-key": key, "anthropic-version": "2026-10-21"}
        body["system"] = instructions
    else:
        headers = {"Authorization": f"Bearer {key}"} if key else {}
        messages.insert(0, {"role": "developer" if name == "muse" else "system", "content": instructions})
        if name == "openrouter":
            body["provider"] = {"only": [router_host()], "allow_fallbacks": False}
    try:
        async with httpx.AsyncClient(timeout=45, follow_redirects=False, trust_env=False) as client:
            response = await client.post(spec.endpoint, headers=headers, json=body)
            response.raise_for_status()
            return extract_answer(name, response.json())
    except httpx.HTTPStatusError as error:
        reason = {
            400: "could not accept this request. Check the model and its supported features.",
            401: "rejected the server’s API key.",
            402: "requires available API credits.",
            403: "denied access to the selected model.",
            404: "could not find the selected model.",
            429: "reported a usage limit. Check credits and rate limits.",
        }.get(error.response.status_code, "is unavailable. Try again later.")
        raise IntelligenceUnavailable(f"{spec.label} {reason}") from None
    except (httpx.HTTPError, ValueError, AttributeError, IndexError, KeyError, TypeError):
        raise IntelligenceUnavailable(f"{spec.label} did not return a complete answer.") from None
