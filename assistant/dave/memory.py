"""Bounded, account-scoped retrieval. Notes stay in the existing memory table."""
import re
from sqlalchemy import select

from .db import Memory


_NOISE = frozenset(("a about am an and are as at be can could did do does for from have how i in is it "
                    "me my of on or our please remember should that the this to was what when where "
                    "which who will with would you your").split())


def _terms(text):
    return {word for word in re.findall(r"[^\W_]+", text.casefold()) if len(word) > 1} - _NOISE


def relevant_notes(db, user_id, topic, *, recall=False):
    """Prefer matches, breaking ties by recency. An explicit search never guesses."""
    terms = _terms(topic)
    candidates = db.scalars(select(Memory).where(Memory.user_id == user_id)
                            .order_by(Memory.id.desc()).limit(500 if terms else 10))
    seen, recent, matches = set(), [], []
    for note in candidates:
        key = " ".join(note.text.casefold().split())
        if key in seen:
            continue
        seen.add(key)
        recent.append(note)
        score = len(terms & _terms(note.text))
        if score:
            matches.append((score, note))
    if matches:
        return [row for _, row in sorted(matches, key=lambda item: -item[0])[:10]]
    return [] if recall and topic.strip() else recent[:10]
