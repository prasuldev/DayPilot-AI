"""Bounded calculations and explicit public lookups for chat and voice."""

import ast
from decimal import Decimal, DecimalException
import operator
import re

import httpx

from .intelligence import IntelligenceUnavailable

UNAVAILABLE = ("Dave’s AI provider is not connected. Turn on Wikipedia for a public topic, "
               "or ask me a calculation.")
SMALL_NUMBERS = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty".split()
OPS = {ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul, ast.Div: operator.truediv}
UNITS = {
    "length": {"mm": ".001", "cm": ".01", "m": "1", "km": "1000", "in": ".0254",
               "ft": ".3048", "yd": ".9144", "mi": "1609.344"},
    "mass": {"mg": ".001", "g": "1", "kg": "1000", "lb": "453.59237", "oz": "28.349523125"},
    "time": {"sec": "1", "min": "60", "hr": "3600", "day": "86400"},
}
ALIASES = dict(pair.split(":") for pair in (
    "metre:m meter:m kilometer:km kilometre:km centimetre:cm centimeter:cm millimeter:mm "
    "millimetre:mm mile:mi inch:in inches:in feet:ft foot:ft yard:yd pound:lb gram:g "
    "kilogram:kg ounce:oz milligram:mg minute:min second:sec hour:hr celsius:c fahrenheit:f"
).split())


def conversation_reply(text, spoken=False):
    """Only match a complete short exchange. Leave follow-up questions to the model."""
    if len(text) > 120:
        return None
    q = " ".join(re.sub(r"[,.!?…]+", " ", text.casefold().replace("’", "'")).split())
    name = r"(?:dave|andria|andrea)"
    greeting = r"(?:hi|hai|hello|hey|hi there|hello there|good morning|good afternoon|good evening)"
    q = re.sub(rf"^{name} | {name}$", "", q)
    if re.fullmatch(rf"{greeting}|{name}", q):
        hello = q.capitalize() if q.startswith("good ") else "Hi"
        return f"{hello}! I’m here. How can I help you today?"
    q = re.sub(rf"^{greeting} (?:{name} )?", "", q)
    if re.fullmatch(r"(?:how (?:are you|r u)(?: doing)?(?: today)?|how's it going|what's up)", q):
        return "I’m doing well, thanks for asking. How’s your day going?"
    if q in {"i'm fine", "i am fine", "i am good", "i'm good", "good thanks", "fine thanks", "i'm doing well"}:
        return "Glad to hear it. What would you like to work on today?"
    if q in {"who are you", "what is your name", "what's your name", "introduce yourself"}:
        return "I’m Dave, your DayPilot assistant. I can help you plan your day and keep track of tasks and reminders."
    if q in {"can you hear me", "are you listening", "are you there", "can you hear me now", "hello are you there"}:
        return "Yes, I heard you. What would you like to ask?" if spoken else "I’m here. I can see your message."
    if q in {"what can you do", "how can you help me", "what can you help me with", "what do you do"}:
        return "I can check your tasks, read reminders and do calculations. Try “Show my tasks” or “What’s 25% of 160?”"
    if q in {"ok thanks", "thanks", "thank you", "thanks a lot", "thank you very much"}:
        return "You’re welcome!"
    if q in {"bye", "goodbye", "good night"}:
        return "Good night!" if q == "good night" else "Bye! Take care."
    return None


def unit(value):
    return ALIASES.get(value, ALIASES.get(value.removesuffix("s"), value.removesuffix("s")))


def convert(value, source, target):
    if (source, target) == ("c", "f"):
        return value * 9 / 5 + 32
    if (source, target) == ("f", "c"):
        return (value - 32) * 5 / 9
    for units in UNITS.values():
        if source in units and target in units:
            return value * Decimal(units[source]) / Decimal(units[target])
    return None


def evaluate(node, expression):
    if isinstance(node, ast.Constant) and type(node.value) in (int, float):
        return Decimal(ast.get_source_segment(expression, node))
    if isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.USub, ast.UAdd)):
        value = evaluate(node.operand, expression)
        return -value if isinstance(node.op, ast.USub) else value
    if isinstance(node, ast.BinOp) and type(node.op) in OPS:
        return OPS[type(node.op)](evaluate(node.left, expression), evaluate(node.right, expression))
    raise ValueError()


def display(value):
    # Avoid rounding a very small value to zero or expanding enormous answers.
    if not value:
        return "0"
    if value.adjusted() < -7:
        return format(value.normalize(), ".12g")
    if value == value.to_integral_value():
        return str(int(value))
    rounded = format(Decimal(format(value, ".15g")), "f")
    return rounded.rstrip("0").rstrip(".") if "." in rounded else rounded


def calculate(text, last_answer=""):
    if len(text) > 150:
        return None
    q = re.sub(r"^(?:(?:hey )?(?:dave|andria|andrea)[, ]+)?(?:please )?(?:(?:what(?:'s| is)|calculate|convert|how much is|solve)\s+)?",
               "", text.lower().replace("’", "'").strip()).rstrip(" ?.=")
    q = q.replace("×", "*").replace("÷", "/").replace("−", "-").replace("°", "")
    q = re.sub(r"\b(?:" + "|".join(SMALL_NUMBERS) + r")\b", lambda m: str(SMALL_NUMBERS.index(m[0])), q)
    q = re.sub(r"(?<=\d)x(?=\d)", "*", q)
    q = re.sub(r"(?<=\d),(?=\d{3}(?:,|\.|\b))", "", q)
    previous = re.fullmatch(r"[0-9.% +*/()\-]+(?: = | of [\d.\-]+ is )(-?\d+(?:\.\d+)?)\.", last_answer[:200])
    if previous:
        q = re.sub(r"^(?:and |then )?", "", q)
        q = re.sub(r"^(double|triple|half)(?: of)? (?:it|that)$",
                   lambda m: "that * " + {"double": "2", "triple": "3", "half": "0.5"}[m[1]], q)
        q = re.sub(r"^(?:multiply|divide) (it|that) by (.+)$",
                   lambda m: "that " + ("* " if q.startswith("multiply") else "/ ") + m[2], q)
        q = re.sub(r"^(add|subtract) (.+?) (?:to|from) (it|that)$",
                   lambda m: "that " + ("+ " if m[1] == "add" else "- ") + m[2], q)
        q = re.sub(r"\b(that|it)\b", previous[1], q)
    conversion = re.fullmatch(r"(-?\d{1,14}(?:\.\d{1,10})?)\s*([a-z]+)\s+(?:to|in|into)\s+([a-z]+)", q)
    if conversion:
        value, source, target = conversion.groups()
        result = convert(Decimal(value), unit(source), unit(target))
        if result is not None:
            return f"{value} {source} = {display(result)} {target}."
        return None
    pct = re.fullmatch(r"(\d{1,14}(?:\.\d+)?)\s*(?:%|percent) of (-?\d{1,14}(?:\.\d+)?)", q)
    if pct:
        return f"{pct[1]}% of {pct[2]} is {display(Decimal(pct[1]) * Decimal(pct[2]) / 100)}."
    for word, sign in [("plus", "+"), ("minus", "-"), ("times", "*"), ("multiplied by", "*"),
                       ("x", "*"), ("divided by", "/")]:
        q = re.sub(r"\b" + word + r"\b", sign, q)
    if len(q) > 180 or not re.fullmatch(r"[0-9. +*/()-]+", q) or not re.search(r"[+*/-]", q):
        return None
    try:
        node = ast.parse(q, mode="eval").body
        if not isinstance(node, ast.BinOp) or len(list(ast.walk(node))) > 65:
            return None
        result = evaluate(node, q)
        if result.adjusted() <= 24:
            return f"{q} = {display(result)}."
    except DecimalException:
        return "That calculation is undefined. Check for division by zero."
    except (SyntaxError, ValueError):
        pass
    return None


LIVE = re.compile(r"\b(today(?:'s)?|latest|right now|currently|current (?:price|time|news|president|score)|live (?:score|price)|"
                  r"weather (?:in|for|tomorrow)|breaking news|stock price|exchange rate)\b", re.I)
PRIVATE = re.compile(r"[@:/\\]|(?:\d[\s().-]*){8}|\b(my|me|our|mine|password|passcode|secret|token|api key|I|we)\b", re.I)


def topic_for(text):
    topic = re.sub(r"^(?:(?:hey )?(?:dave|andria|andrea)[, ]+)?(?:please )?(?:(?:can|could) you )?"
                   r"(?:what (?:is|are|was|were)|who (?:is|was|were)|what's|define|explain|"
                   r"tell me about|look up|search for|what about|where is)\s+(?:(?:a|an|the) )?",
                   "", text.strip(), flags=re.I).strip(" .?!")
    if (not 2 <= len(topic) <= 120 or len(topic.split()) > 14 or PRIVATE.search(topic)
            or not re.fullmatch(r"[\w .,'’()\-]+", topic)):
        raise IntelligenceUnavailable("For Wikipedia, enter a short public topic without private details.")
    return topic


async def wikipedia(text, spoken):
    # Only this explicitly requested topic leaves Dave. No profile, history or memory.
    query = topic_for(text)
    params = {"action": "query", "format": "json", "formatversion": 2, "generator": "search",
              "gsrsearch": query, "gsrlimit": 3, "prop": "extracts", "exintro": 1,
              "explaintext": 1, "exchars": 900, "exlimit": 3}
    try:
        async with httpx.AsyncClient(timeout=9) as client:
            response = await client.get("https://en.wikipedia.org/w/api.php", params=params,
                                        headers={"User-Agent": "DaveKnowledge/1.0 (https://github.com/prasuldev/DayPilot-AI)"})
            response.raise_for_status()
            payload = response.json()
        if "error" in payload:
            raise ValueError()
        pages = sorted(payload.get("query", {}).get("pages", []), key=lambda row: row["index"])
        for page in pages:
            title = page["title"]
            extract = " ".join(page.get("extract", "").split())
            if "may refer to:" in extract[:200] or "(disambiguation)" in title:
                raise IntelligenceUnavailable("That name has several meanings. Add a detail to narrow the topic.")
            if not extract:
                continue
            if spoken and len(extract) > 280:
                boundary = re.search(r"[.!?](?=\s)", extract[60:280])
                extract = extract[:61 + boundary.start()] if boundary else extract[:275].rsplit(" ", 1)[0] + "…"
            return {"answer": f"From Wikipedia, {title}. {extract}" if spoken else f"Wikipedia · {title}\n\n{extract}",
                    "sources": [{"title": f"{title} · Wikipedia contributors",
                                 "url": f"https://en.wikipedia.org/?curid={int(page['pageid'])}"},
                                {"title": "CC BY-SA 4.0", "url": "https://creativecommons.org/licenses/by-sa/4.0/"}]}
    except (httpx.HTTPError, ValueError, AttributeError, TypeError, KeyError) as error:
        raise IntelligenceUnavailable("Wikipedia is unavailable. Try again later.") from error
    raise IntelligenceUnavailable("I couldn’t find a clear Wikipedia match. Try a more specific topic.")


async def local_answer(data, history):
    result = calculate(data.message, history[-1][1] if history else "")
    if result:
        return {"answer": result, "sources": []}
    if LIVE.search(data.message):
        raise IntelligenceUnavailable("I can’t verify live information here. Check a current source.")
    if data.lookup_wikipedia:
        return await wikipedia(data.message, getattr(data, "spoken", False))
    if getattr(data, "tools_only", False):
        raise IntelligenceUnavailable("Basic tools mode is on. Try a calculation, a task, a reminder "
                                      "or select Wikipedia for one public topic.")
    raise IntelligenceUnavailable(UNAVAILABLE)
