"""Private Dave workspace API. Run with uvicorn dave.app:create_app --factory."""

import asyncio
import hashlib
import json
import os
import secrets
import time
from collections import deque
from threading import BoundedSemaphore, Lock
from collections.abc import Iterator
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Annotated, Literal
from urllib.parse import urlsplit

from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import AwareDatetime, BaseModel, EmailStr, Field, StrictBool, StringConstraints, field_validator
from sqlalchemy import create_engine, func, select, delete
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from . import ai_models
from .db import Base, ChatTurn, Conversation, FreeAccount, LoginSession, Memory, Personalization, Plan, Reminder, Task, TurnProvider, User
from .intelligence import IntelligenceUnavailable, ask_openai
from .knowledge import LIVE, UNAVAILABLE, calculate, conversation_reply, local_answer, topic_for
from .personalization import Profile, personalized_question, read_profile
from .memory import relevant_notes
from .scheduling import allocate, ordered_windows
from .recovery import install_recovery
from .integrations import install, limit, primary_busy
from .integration_models import Delivery

COOKIE = "dave-session"
SESSION_SECONDS = 60 * 60 * 24 * 7
PASSWORDS = PasswordHasher()
DUMMY_PASSWORD = PASSWORDS.hash(secrets.token_hex(32))
Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]


class Credentials(BaseModel):
    email: EmailStr
    password: Annotated[str, StringConstraints(min_length=12, max_length=128)]


class Registration(Credentials):
    invite_code: Annotated[str, StringConstraints(max_length=128)] = ""


class TaskInput(BaseModel):
    title: Title
    minutes: int = Field(ge=1, le=1440)
    priority: Literal["high", "medium", "low"] = "medium"
    deadline: AwareDatetime | None = None


class StatusInput(BaseModel):
    status: Literal["pending", "completed", "skipped"]


class Window(BaseModel):
    start: AwareDatetime
    end: AwareDatetime


class PlanInput(BaseModel):
    windows: list[Window] = Field(min_length=1, max_length=12)
    break_minutes: int = Field(default=0, ge=0, le=120)
    use_calendar: StrictBool = False


class MemoryInput(BaseModel):
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]


class MemorySearch(BaseModel):
    topic: Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)] = ""


class QuestionInput(BaseModel):
    provider: str = "openai"
    lookup_wikipedia: bool = Field(default=False, strict=True)
    message: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000)]
    search_web: bool = False
    include_saved_memory: bool = False

    @field_validator("provider")
    @classmethod
    def known_provider(cls, value):
        if value not in ai_models.PROVIDERS:
            raise ValueError("Unknown provider")
        return value


VoiceText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]


class DirectQuestion(QuestionInput):
    # Browser calls are temporary. Never accept arbitrary model roles or tool output.
    tools_only: StrictBool = False
    spoken: bool = Field(default=False, strict=True)
    history: list[tuple[VoiceText, VoiceText]] = Field(default_factory=list, max_length=6)


class ConversationTitle(BaseModel):
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]


class ReminderInput(BaseModel):
    title: Title
    due_at: AwareDatetime


def utc(value: datetime) -> str:
    return value.astimezone(timezone.utc).isoformat(timespec="microseconds")


def token_digest(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def serialize(record, *fields):
    return {key: getattr(record, key) for key in ("id", *fields)}


def create_app(database_url=None, *, origin=None, mount_path=""):
    temporary_storage = os.environ.get("DAVE_TEMPORARY_PREVIEW") == "1"
    temporary_directory = TemporaryDirectory(prefix="dave-preview-") if temporary_storage else None
    database_url = database_url or (
        f"sqlite:///{temporary_directory.name}/workspace.db" if temporary_directory
        else os.environ["DAVE_DATABASE_URL"]
    )
    if database_url.startswith(("postgresql://", "postgres://")):
        database_url = "postgresql+psycopg://" + database_url.split("://", 1)[1]
    origin = (origin or os.environ.get("DAVE_ORIGIN") or os.environ["RENDER_EXTERNAL_URL"]).rstrip("/")
    parsed_origin = urlsplit(origin)
    secure = parsed_origin.scheme == "https"
    local = parsed_origin.scheme == "http" and parsed_origin.hostname in {"localhost", "127.0.0.1"}
    if not (secure or local) or not parsed_origin.hostname or any((
        parsed_origin.path, parsed_origin.query, parsed_origin.fragment, parsed_origin.username,
    )):
        raise ValueError("Dave requires an HTTPS origin outside local development.")
    if secure and not temporary_storage and not database_url.startswith("postgresql+psycopg://"):
        raise ValueError("Deployed workspaces require PostgreSQL.")
    invite_code = os.environ.get("DAVE_PREVIEW_INVITE", "")
    # Only the existing mounted production site opens by default. Operators
    # can return to invite-only without changing existing accounts' access.
    public = not temporary_storage and os.getenv(
        "DAVE_PUBLIC_REGISTRATION",
        "1" if origin == "https://daypilot-ai-28fd.onrender.com" and mount_path == "/dave" else "0",
    ) == "1"
    if secure and not public and len(invite_code) < 24:
        raise ValueError("Hosted previews require a generated registration invite code.")
    engine = create_engine(database_url, pool_pre_ping=True)
    recent_auth_attempts = {}
    free_writes = {}
    limiter_lock = Lock()
    password_slots = BoundedSemaphore(2)

    def limit_auth_attempts(request, action, identity):
        # Use the client supplied by the ASGI server, never arbitrary client headers.
        address = request.client.host if request.client else "unknown"
        now = time.monotonic()
        with limiter_lock:
            for key, queue in list(recent_auth_attempts.items()):
                while queue and queue[0] <= now - 60:
                    queue.popleft()
                if not queue:
                    del recent_auth_attempts[key]
            for key, maximum in (
                ((action, "all"), 60 if action == "register" else 240),
                ((action, "client", address), 8 if action == "register" else 20),
                ((action, "identity", token_digest(identity.casefold())), 8),
            ):
                window = recent_auth_attempts.setdefault(key, deque())
                if len(window) >= maximum:
                    raise HTTPException(429, "Too many attempts. Try again in a minute.",
                                        headers={"Retry-After": "60"})
                window.append(now)

    @asynccontextmanager
    async def lifespan(_app):
        Base.metadata.create_all(engine)
        try:
            yield
        finally:
            engine.dispose()
            if temporary_directory:
                temporary_directory.cleanup()

    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)

    assets = Path(__file__).with_name("public")
    app.mount("/assets", StaticFiles(directory=assets), name="assets")

    @app.get("/")
    def index():
        return FileResponse(assets / "index.html")

    @app.get("/manifest.webmanifest")
    def manifest():
        return FileResponse(assets / "manifest.webmanifest", media_type="application/manifest+json")

    @app.get("/install-worker.js")
    def install_worker():
        return FileResponse(assets / "install-worker.js", media_type="text/javascript")

    @app.exception_handler(RequestValidationError)
    async def invalid_input(_request, _error):
        return JSONResponse(status_code=422, content={"detail": "Check your input and try again."})

    @app.middleware("http")
    async def protect(request: Request, call_next):
        if (request.method not in {"GET", "HEAD", "OPTIONS"}
                and request.url.path not in {mount_path + "/internal/notifications/run",
                    mount_path + "/hooks/twilio/calls", mount_path + "/hooks/twilio/whatsapp"}
                and request.headers.get("origin") != origin):
            return Response(status_code=403)
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
        )
        if request.url.path.endswith("/assets/voice-pack.js"):
            response.headers["Content-Security-Policy"] = (
                "default-src 'none'; connect-src https://cdn.jsdelivr.net https://huggingface.co https://*.hf.co; "
                "frame-ancestors 'none'"
            )
        if request.url.path.endswith("/assets/local-asr.js"):
            response.headers["Content-Security-Policy"] = (
                "default-src 'none'; script-src blob: 'wasm-unsafe-eval'; connect-src blob:; "
                "worker-src 'none'; frame-ancestors 'none'"
            )
        if request.url.path.endswith("/assets/neural.js"):
            response.headers["Content-Security-Policy"] = (
                "default-src 'none'; script-src 'self' 'wasm-unsafe-eval' https://esm.sh https://cdn.jsdelivr.net; "
                "connect-src 'self' https://esm.sh https://cdn.jsdelivr.net https://huggingface.co https://*.huggingface.co https://*.hf.co https://raw.githubusercontent.com; "
                "worker-src 'self' blob:; frame-ancestors 'none'"
            )
        response.headers["Referrer-Policy"] = "no-referrer"
        return response

    # Wait outside the sync worker pool. If all workers block acquiring a
    # connection, even the requests holding connections cannot finish.
    db_slots = asyncio.Semaphore(10)

    async def request_slot():
        async with db_slots:
            yield

    def database(_slot=Depends(request_slot)) -> Iterator[Session]:
        with Session(engine) as db:
            yield db

    def session_user(request, db):
        token = request.cookies.get(COOKIE)
        return db.scalar(
            select(User)
            .join(LoginSession, LoginSession.user_id == User.id)
            .where(LoginSession.token_hash == token_digest(token), LoginSession.expires > int(time.time()))
        ) if token and len(token) <= 64 else None

    def current_user(request: Request, db: Session = Depends(database)) -> User:
        user = session_user(request, db)
        if user is None:
            raise HTTPException(401, "Sign in to access your workspace.")
        # A different tab may have changed the session cookie since this tab loaded.
        # This optional UI guard never replaces session validation or row ownership.
        expected = request.headers.get("X-Dave-Workspace")
        if expected is not None and expected != str(user.id):
            raise HTTPException(409, "Your signed-in workspace changed. Refresh Dave before continuing.")
        # Slow automated writes without metering reads or daily use of built-in tools.
        if user.free and request.method in {"POST", "PUT", "PATCH"} and not request.url.path.endswith(
            ("/intelligence/ask", "/memories/recall")
        ):
            now = time.monotonic()
            with limiter_lock:
                for key in list(free_writes):
                    if free_writes[key][0] <= now:
                        del free_writes[key]
                end, count = free_writes.get(user.id, (now + 60, 0))
                if count >= 120:
                    raise HTTPException(429, "Too many changes. Try again in a minute.",
                                        headers={"Retry-After": "60"})
                free_writes[user.id] = (end, count + 1)
        return user

    def owned(model, record_id: int, user: User, db: Session):
        record = db.scalar(select(model).where(model.id == record_id, model.user_id == user.id))
        if record is None:
            raise HTTPException(404, "Item not found.")
        return record

    def issue_session(user, db, response, previous_token=None):
        token = secrets.token_urlsafe(32)
        now = int(time.time())
        db.execute(delete(LoginSession).where(LoginSession.expires <= now))
        if previous_token and len(previous_token) <= 64:
            db.execute(delete(LoginSession).where(LoginSession.token_hash == token_digest(previous_token)))
        db.add(LoginSession(token_hash=token_digest(token), user_id=user.id, expires=now + SESSION_SECONDS))
        db.commit()
        response.set_cookie(COOKIE, token, max_age=SESSION_SECONDS, secure=secure, httponly=True, samesite="strict")
        return {"email": user.email}

    def use_model(data, user):
        if user.free:
            if data.search_web:
                raise HTTPException(403, "Free accounts can use Wikipedia for a public topic.")
            return False
        if data.lookup_wikipedia or getattr(data, "tools_only", False):
            return False
        if data.provider != "openai":
            if data.search_web:
                raise HTTPException(422, "Choose Wikipedia or switch to OpenAI GPT for web search.")
            if not ai_models.configured(data.provider):
                raise HTTPException(503, "Selected AI is unavailable. Choose a provider in Settings → Apps.")
        return ai_models.configured(data.provider)

    async def ask_model(data, question, memory, history):
        spoken = getattr(data, "spoken", False)
        if data.provider == "openai":
            return await ask_openai(question, memory=memory, search_web=data.search_web,
                                    api_key=os.environ["OPENAI_API_KEY"], model=os.environ["DAVE_OPENAI_MODEL"],
                                    history=history, spoken=spoken)
        return await ai_models.ask_alternative(data.provider, question, memory=memory,
                                              history=history, spoken=spoken)

    def quick_reply(data, history):
        # Keep small, complete requests independent of the cloud provider.
        if data.search_web or data.lookup_wikipedia:
            return None
        value = calculate(data.message, history[-1][1] if history else "")
        value = value or conversation_reply(data.message, getattr(data, "spoken", False))
        return {"answer": value, "sources": []} if value else None

    def conversation_summary(conversation):
        return {"id": conversation.id, "title": conversation.title or "New chat", "updated_at": conversation.updated_at}

    def turn_data(turn):
        data = {**serialize(turn, "prompt", "answer", "error"), "sources": json.loads(turn.sources)}
        if turn.route and turn.route.sent:
            data["provider"] = ai_models.PROVIDERS[turn.route.provider].label
        question = turn.prompt.casefold()
        if turn.error == UNAVAILABLE and not LIVE.search(question) and not question.startswith((
            "write ", "plan ", "compose ", "create ", "draft ", "help ", "make ", "generate ", "translate "
        )):
            try:
                data["suggested_topic"] = topic_for(turn.prompt)
            except IntelligenceUnavailable:
                pass
        return data

    def context_notes(db, user, data):
        if not data.include_saved_memory:
            return []
        return [note.text for note in relevant_notes(db, user.id, data.message)]

    @app.get("/preview/config")
    def preview_config():
        if public:
            return {"invite_required": False, "temporary_storage": False, "public_registration": True}
        return {"invite_required": bool(invite_code), "temporary_storage": temporary_storage}

    @app.get("/health")
    def health(db: Session = Depends(database)):
        db.execute(select(1))
        return {"status": "ok"}

    @app.post("/auth/register", status_code=201)
    def register(data: Registration, request: Request, response: Response, db: Session = Depends(database)):
        limit_auth_attempts(request, "register", data.email)
        if not public and invite_code and not secrets.compare_digest(data.invite_code.encode(), invite_code.encode()):
            raise HTTPException(403, "A valid preview invite code is required.")
        if public:
            limit(db, "public", "signup", 100, seconds=3600)
        with password_slots:
            user = User(email=data.email.casefold(), password_hash=PASSWORDS.hash(data.password))
        if public:
            user.free = FreeAccount()
        db.add(user)
        try:
            db.flush()
        except IntegrityError as error:
            raise HTTPException(409, "Unable to register this address.") from error
        return issue_session(user, db, response, request.cookies.get(COOKIE))

    @app.post("/auth/login")
    def login(data: Credentials, request: Request, response: Response, db: Session = Depends(database)):
        limit_auth_attempts(request, "login", data.email)
        user = db.scalar(select(User).where(User.email == data.email.casefold()))
        try:
            with password_slots:
                PASSWORDS.verify(user.password_hash if user else DUMMY_PASSWORD, data.password)
        except VerifyMismatchError as error:
            raise HTTPException(401, "Invalid email or password.") from error
        if user is None:
            raise HTTPException(401, "Invalid email or password.")
        if PASSWORDS.check_needs_rehash(user.password_hash):
            with password_slots:
                user.password_hash = PASSWORDS.hash(data.password)
        return issue_session(user, db, response, request.cookies.get(COOKIE))

    @app.post("/auth/logout")
    def logout(request: Request, response: Response, db: Session = Depends(database)):
        token = request.cookies.get(COOKIE)
        if token and len(token) <= 64:
            db.execute(delete(LoginSession).where(LoginSession.token_hash == token_digest(token)))
            db.commit()
        response.delete_cookie(COOKIE, secure=secure, httponly=True, samesite="strict")
        return {"signed_out": True}

    @app.put("/account/profile")
    def save_profile(data: Profile, user: User = Depends(current_user), db: Session = Depends(database)):
        db.merge(Personalization(user_id=user.id, preferences=data.model_dump_json()))
        db.commit()
        return data

    @app.get("/account/sessions")
    def active_sessions(user: User = Depends(current_user), db: Session = Depends(database)):
        return {"active": db.scalar(select(func.count()).select_from(LoginSession).where(
            LoginSession.user_id == user.id, LoginSession.expires > int(time.time())))}

    @app.delete("/account/sessions/others", status_code=204)
    def revoke_others(request: Request, user: User = Depends(current_user), db: Session = Depends(database)):
        db.execute(delete(LoginSession).where(LoginSession.user_id == user.id,
                   LoginSession.token_hash != token_digest(request.cookies[COOKIE])))
        db.commit()

    @app.post("/account/export")
    def export_workspace(user: User = Depends(current_user), db: Session = Depends(database)):
        def owned_rows(model):
            return db.scalars(select(model).where(model.user_id == user.id).order_by(model.id))

        chats = {c.id: {**conversation_summary(c), "turns": []} for c in owned_rows(Conversation)}
        for turn in db.scalars(select(ChatTurn).join(Conversation).where(
                Conversation.user_id == user.id).order_by(ChatTurn.id)):
            if turn.conversation_id in chats:
                chats[turn.conversation_id]["turns"].append(turn_data(turn))
        return {
            "email": user.email, "profile": read_profile(db, user), "chats": list(chats.values()),
            "tasks": [serialize(t, "title", "minutes", "priority", "deadline", "status") for t in owned_rows(Task)],
            "memories": [serialize(m, "text") for m in owned_rows(Memory)],
            "reminders": [serialize(r, "title", "due_at", "acknowledged") for r in owned_rows(Reminder)],
            "plans": [{"id": p.id, "created_at": p.created_at, **json.loads(p.content)} for p in owned_rows(Plan)],
        }

    @app.get("/workspace")
    def workspace(user: User = Depends(current_user), db: Session = Depends(database)):
        def latest(model):
            return db.scalars(select(model).where(model.user_id == user.id).order_by(model.id.desc()).limit(100))

        reminders = list(latest(Reminder))
        deliveries = {row.key: {"channel": row.channel, "status": row.status} for row in db.execute(
            select(Delivery.key, Delivery.channel, Delivery.status).where(
                Delivery.user_id == user.id, Delivery.channel.in_(["email", "sms"]),
                Delivery.key.in_([f"reminder:{r.id}" for r in reminders]))
        )} if reminders else {}
        calendar_keys = set(db.scalars(select(Delivery.key).where(
            Delivery.user_id == user.id, Delivery.channel == 'calendar', Delivery.status == 'scheduled',
            Delivery.key.in_([f'calendar:{user.id}:{r.id}' for r in reminders])
        ))) if reminders else set()
        return {
            "email": user.email,
            "workspace_id": str(user.id),
            "free_account": bool(user.free),
            "profile": read_profile(db, user),
            "open_count": db.scalar(select(func.count()).select_from(Task).where(
                Task.user_id == user.id, Task.status == "pending")),
            "reminder_count": db.scalar(select(func.count()).select_from(Reminder).where(
                Reminder.user_id == user.id, Reminder.acknowledged.is_(False))),
            "tasks": [serialize(t, "title", "minutes", "priority", "deadline", "status") for t in latest(Task)],
            "memories": [serialize(m, "text") for m in latest(Memory)],
            "reminders": [{**serialize(r, "title", "due_at", "acknowledged"),
                           "delivery": deliveries.get(f"reminder:{r.id}"),
                           "calendar_alert": f"calendar:{user.id}:{r.id}" in calendar_keys} for r in reminders],
            "plans": [{"id": p.id, "created_at": p.created_at, **json.loads(p.content)} for p in latest(Plan)],
        }

    @app.post("/tasks", status_code=201)
    def add_task(data: TaskInput, user: User = Depends(current_user), db: Session = Depends(database)):
        task = Task(user_id=user.id, title=data.title, minutes=data.minutes, priority=data.priority,
                    deadline=utc(data.deadline) if data.deadline else None)
        db.add(task)
        db.commit()
        return serialize(task, "title", "minutes", "priority", "deadline", "status")

    @app.patch("/tasks/{task_id}")
    def set_status(task_id: int, data: StatusInput, user: User = Depends(current_user), db: Session = Depends(database)):
        task = owned(Task, task_id, user, db)
        task.status = data.status
        db.commit()
        return serialize(task, "status")

    @app.post("/plans", status_code=201)
    async def new_plan(data: PlanInput, user: User = Depends(current_user), db: Session = Depends(database)):
        try:
            windows = ordered_windows((w.start.astimezone(timezone.utc), w.end.astimezone(timezone.utc))
                                      for w in data.windows)
        except ValueError as error:
            raise HTTPException(422, str(error)) from error
        except OverflowError as error:
            raise HTTPException(422, "Choose dates within the supported range.") from error
        if user.free and data.use_calendar:
            raise HTTPException(403, "Choose a manual plan on your free account.")
        busy = await primary_busy(db, user, windows[0][0], windows[-1][1]) if data.use_calendar else ()
        tasks = list(db.scalars(select(Task).where(Task.user_id == user.id, Task.status == "pending")))
        result = allocate(tasks, windows, data.break_minutes, busy)
        result["calendar_checked"] = data.use_calendar
        plan = Plan(user_id=user.id, content=json.dumps(result), created_at=utc(datetime.now(timezone.utc)))
        db.add(plan)
        db.commit()
        return {"id": plan.id, "created_at": plan.created_at, **result}

    @app.get("/memories")
    def older_memories(before: int, user: User = Depends(current_user), db: Session = Depends(database)):
        notes = db.scalars(select(Memory).where(Memory.user_id == user.id, Memory.id < before)
                           .order_by(Memory.id.desc()).limit(100))
        return [serialize(note, "text") for note in notes]

    @app.post("/memories/recall")
    def recall(data: MemorySearch, user: User = Depends(current_user), db: Session = Depends(database)):
        limit(db, user.id, "recall", 120)
        return [serialize(note, "text") for note in relevant_notes(db, user.id, data.topic, recall=True)]

    @app.post("/memories", status_code=201)
    def add_memory(data: MemoryInput, user: User = Depends(current_user), db: Session = Depends(database)):
        old = db.scalar(select(Memory).where(Memory.user_id == user.id, Memory.text == data.text))
        if old:
            return serialize(old, "text")
        record = Memory(user_id=user.id, text=data.text)
        db.add(record)
        db.commit()
        return serialize(record, "text")

    @app.delete("/memories/{memory_id}", status_code=204)
    def remove_memory(memory_id: int, user: User = Depends(current_user), db: Session = Depends(database)):
        db.delete(owned(Memory, memory_id, user, db))
        db.commit()

    @app.post("/reminders", status_code=201)
    def add_reminder(data: ReminderInput, user: User = Depends(current_user), db: Session = Depends(database)):
        record = Reminder(user_id=user.id, title=data.title, due_at=utc(data.due_at))
        db.add(record)
        db.commit()
        return serialize(record, "title", "due_at", "acknowledged")

    @app.get("/reminders/due")
    def due_reminders(user: User = Depends(current_user), db: Session = Depends(database)):
        items = db.scalars(select(Reminder).where(
            Reminder.user_id == user.id, Reminder.acknowledged.is_(False),
            Reminder.due_at <= utc(datetime.now(timezone.utc)),
        ).order_by(Reminder.due_at, Reminder.id).limit(100))
        return [serialize(item, "title", "due_at") for item in items]

    @app.post("/reminders/{reminder_id}/acknowledge")
    def acknowledge(reminder_id: int, user: User = Depends(current_user), db: Session = Depends(database)):
        record = owned(Reminder, reminder_id, user, db)
        record.acknowledged = True
        db.commit()
        return serialize(record, "acknowledged")

    @app.post("/intelligence/ask")
    async def ask(data: DirectQuestion, user: User = Depends(current_user), db: Session = Depends(database)):
        if data.history and (not (data.spoken or data.tools_only)
                             or sum(len(q) + len(a) for q, a in data.history) > 8000):
            raise HTTPException(422, "Invalid or oversized temporary history.")
        if result := quick_reply(data, data.history):
            return result
        if data.tools_only and data.search_web:
            raise HTTPException(422, "Web search requires cloud AI. Choose Wikipedia for a public topic.")
        if not use_model(data, user):
            if data.lookup_wikipedia:
                limit(db, user.id, "wikipedia", 60)
            if user.free:
                data.tools_only = True
            db.close()
            try:
                return await local_answer(data, data.history)
            except IntelligenceUnavailable as error:
                raise HTTPException(503, str(error)) from error
        limit(db, user.id, "ai", 60)
        memory = context_notes(db, user, data)
        try:
            question = personalized_question(db, user, data.message, spoken=data.spoken)
            db.close()
            return await ask_model(data, question, memory, data.history)
        except IntelligenceUnavailable as error:
            raise HTTPException(502, str(error)) from error

    @app.get("/conversations")
    def list_conversations(user: User = Depends(current_user), db: Session = Depends(database)):
        conversations = db.scalars(
            select(Conversation).where(Conversation.user_id == user.id)
            .order_by(Conversation.updated_at.desc(), Conversation.id.desc()).limit(100)
        )
        return [conversation_summary(conversation) for conversation in conversations]

    @app.post("/conversations", status_code=201)
    def new_conversation(user: User = Depends(current_user), db: Session = Depends(database)):
        conversation = Conversation(user_id=user.id, updated_at=utc(datetime.now(timezone.utc)))
        db.add(conversation)
        db.commit()
        return conversation_summary(conversation)

    @app.get("/conversations/{conversation_id}")
    def conversation_history(conversation_id: int, before: int | None = None,
                             user: User = Depends(current_user), db: Session = Depends(database)):
        conversation = owned(Conversation, conversation_id, user, db)
        query = select(ChatTurn).where(ChatTurn.conversation_id == conversation.id)
        if before is not None:
            query = query.where(ChatTurn.id < before)
        turns = list(db.scalars(query.order_by(ChatTurn.id.desc()).limit(51)))
        previous_page = turns[49].id if len(turns) == 51 else None
        return {**conversation_summary(conversation), "turns": [turn_data(turn) for turn in reversed(turns[:50])],
                "before": previous_page}

    @app.patch("/conversations/{conversation_id}")
    def rename_conversation(conversation_id: int, data: ConversationTitle,
                            user: User = Depends(current_user), db: Session = Depends(database)):
        conversation = owned(Conversation, conversation_id, user, db)
        conversation.title = data.title
        db.commit()
        return conversation_summary(conversation)

    @app.delete("/conversations/{conversation_id}", status_code=204)
    def delete_conversation(conversation_id: int, user: User = Depends(current_user), db: Session = Depends(database)):
        conversation = owned(Conversation, conversation_id, user, db)
        ids = select(ChatTurn.id).where(ChatTurn.conversation_id == conversation.id)
        db.execute(delete(TurnProvider).where(TurnProvider.turn_id.in_(ids)))
        db.execute(delete(ChatTurn).where(ChatTurn.conversation_id == conversation.id))
        db.delete(conversation)
        db.commit()

    @app.post("/conversations/{conversation_id}/turns", status_code=201)
    async def send_turn(conversation_id: int, data: QuestionInput,
                        user: User = Depends(current_user), db: Session = Depends(database)):
        conversation = owned(Conversation, conversation_id, user, db)
        # Legacy chats used OpenAI. A provider switch never shares another provider's turns.
        same_provider = ChatTurn.route.has(TurnProvider.provider == data.provider)
        if data.provider == "openai":
            same_provider = same_provider | ~ChatTurn.route.has()
        prior = list(db.scalars(
            select(ChatTurn).where(ChatTurn.conversation_id == conversation.id,
                                   ChatTurn.answer.is_not(None), same_provider)
            .order_by(ChatTurn.id.desc()).limit(6)
        ))
        history = [(turn.prompt, turn.answer) for turn in reversed(prior)]
        quick = quick_reply(data, history)
        cloud = not quick and use_model(data, user)
        if cloud:
            limit(db, user.id, "ai", 60)
        elif data.lookup_wikipedia:
            limit(db, user.id, "wikipedia", 60)
        elif user.free and not quick:
            data = DirectQuestion(**data.model_dump(), tools_only=True)
        memory = context_notes(db, user, data) if cloud else []
        turn = ChatTurn(conversation_id=conversation.id, prompt=data.message,
                        route=TurnProvider(provider=data.provider, sent=cloud))
        if not conversation.title:
            conversation.title = " ".join(data.message.split())[:95]
        conversation.updated_at = utc(datetime.now(timezone.utc))
        db.add(turn)
        db.flush()
        turn_id = turn.id
        db.commit()

        try:
            if quick:
                result = quick
            elif cloud:
                question = personalized_question(db, user, data.message)
                db.close()
                result = await ask_model(data, question, memory, history)
            else:
                result = await local_answer(data, history)
        except IntelligenceUnavailable as error:
            answer, sources, message = None, [], str(error)
        else:
            answer, sources, message = result["answer"], result["sources"], None

        turn = db.get(ChatTurn, turn_id, populate_existing=True)
        if turn is None:
            raise HTTPException(404, "Conversation no longer exists.")
        turn.answer = answer
        turn.sources = json.dumps(sources)
        turn.error = message
        db.commit()
        return turn_data(turn)

    @app.get("/admin/analytics")
    def analytics(user: User = Depends(current_user), db: Session = Depends(database)):
        if not user.admin:
            raise HTTPException(403, "Administrator access required.")
        return {label: db.scalar(select(func.count()).select_from(model))
                for label, model in (("users", User), ("tasks", Task), ("plans", Plan), ("reminders", Reminder), ("conversations", Conversation), ("chat_turns", ChatTurn))}

    install_recovery(app, engine, database, origin + mount_path, PASSWORDS, limit_auth_attempts,
                     password_slots, session_user)
    install(app, database, current_user, origin + mount_path, mount_path)
    return app
