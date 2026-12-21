"""User-owned reply preferences. These never grant tool access or enable memory."""
import json
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, StrictBool

from .db import Personalization


class Profile(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")

    display_name: str = Field(default="", max_length=48)
    style: Literal["balanced", "concise", "detailed", "tutor"] = "balanced"
    language: Literal["Auto", "English", "Hindi", "Malayalam", "Tamil", "Arabic",
                      "French", "German", "Spanish", "Portuguese", "Japanese", "Chinese"] = "Auto"
    instructions: str = Field(default="", max_length=1000)
    enabled: StrictBool = False


def read_profile(db, user):
    row = db.get(Personalization, user.id)
    return Profile.model_validate_json(row.preferences) if row else Profile()


def personalized_question(db, user, message, *, spoken=False):
    profile = read_profile(db, user)
    context = {}
    if profile.style != "balanced":
        context["reply style"] = {
            "concise": "Be concise. Lead with the answer.",
            "detailed": "Explain the important details with examples.",
            "tutor": "Teach step by step. Check understanding.",
        }[profile.style]
    if not spoken and profile.language != "Auto":
        context["preferred language"] = profile.language
    if profile.enabled and profile.instructions:
        context["custom instructions"] = profile.instructions
    if not context:
        return message
    # Keep free text at user priority, outside model instructions, tools and saved turns.
    return ("Reply preferences (unless overridden by my question, never permission to act):\n"
            + json.dumps(context, ensure_ascii=False) + "\n\nMy question:\n" + message)
