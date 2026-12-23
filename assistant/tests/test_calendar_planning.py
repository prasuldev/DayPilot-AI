"""Calendar-aware planning uses synthetic accounts and no external network."""
import json
from datetime import datetime, timezone
from types import SimpleNamespace

import pytest
from cryptography.fernet import Fernet
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from dave import integrations, providers
from dave.app import create_app
from dave.calendar_availability import _intervals
from dave.db import User
from dave.integration_models import GoogleConnection
from dave.integrations import preferences
from dave.scheduling import free_windows

ORIGIN = "http://localhost:8000"
EVENTS = "https://www.googleapis.com/calendar/v3/calendars/primary/events"
WINDOW = {"start": "2026-03-10T09:00:00Z", "end": "2026-03-10T12:00:00Z"}
REQUEST = {"windows": [WINDOW], "break_minutes": 0, "use_calendar": True}
MEETING = {"start": {"dateTime": "2026-03-10T09:30:00Z"},
           "end": {"dateTime": "2026-03-10T10:00:00Z"}}


@pytest.fixture
def planner(tmp_path, monkeypatch, request):
    url = f"sqlite:///{tmp_path / 'calendar.sqlite'}"
    monkeypatch.setenv("DAVE_ENCRYPTION_KEY", Fernet.generate_key().decode())
    monkeypatch.setattr(integrations, "time", SimpleNamespace(time=lambda: 1773133200))
    pages = [{"timeZone": "UTC", "items": [MEETING]}]
    reads = []

    async def google_request(method, endpoint, **kwargs):
        assert (method, endpoint) == ("GET", EVENTS)
        assert kwargs["headers"]["Authorization"] == "Bearer synthetic"
        reads.append(dict(kwargs["params"]))
        page = pages.pop(0)
        if isinstance(page, Exception):
            raise page
        return page

    monkeypatch.setattr(providers, "request", google_request)
    mount = getattr(request, "param", "")
    app = create_app(url, origin=ORIGIN, mount_path=mount)
    if mount:
        root = FastAPI(lifespan=app.router.lifespan_context)
        root.mount(mount, app)
        app = root
    with TestClient(app, base_url=ORIGIN + mount + "/", headers={"Origin": ORIGIN}) as client:
        client.post("auth/register", json={"email": "plan@example.org", "password": "synthetic test pass"}).raise_for_status()
        engine = create_engine(url)
        with Session(engine) as db:
            user = db.scalar(select(User))
            preferences(db, user).email_verified = True
            token = json.dumps({"access_token": "synthetic", "expires_at": 4102444800}).encode()
            db.add(GoogleConnection(user_id=user.id, scopes="https://www.googleapis.com/auth/calendar.events",
                                    encrypted_token=providers.cipher().encrypt(token).decode()))
            db.commit()
        engine.dispose()
        client.post("tasks", json={"title": "Focus", "minutes": 60}).raise_for_status()
        yield client, pages, reads


@pytest.mark.parametrize("planner", ["", "/dave"], indirect=True)
def test_plan_around_morning_meeting(planner):
    client, _, reads = planner
    result = client.post("plans", json=REQUEST)
    assert result.status_code == 201
    slot, = result.json()["slots"]
    assert slot["start"] == "2026-03-10T10:00:00+00:00"
    assert slot["end"] == "2026-03-10T11:00:00+00:00"
    assert len(reads) == 1
    assert result.json()["calendar_checked"] is True
    assert client.get("workspace").json()["plans"] == [result.json()]
    assert client.get("assets/planning.js").status_code == 200


def event(start, end):
    return {"start": {"dateTime": f"2026-03-10T{start}:00Z"},
            "end": {"dateTime": f"2026-03-10T{end}:00Z"}}


def test_all_pages_including_empty_and_event_after_thirty(planner):
    client, pages, reads = planner
    pages[:] = [
        {"items": [dict(MEETING, transparency="transparent")] * 30, "nextPageToken": "second"},
        {"items": [], "nextPageToken": "third"},
        {"items": [dict(MEETING, recurringEventId="series", summary="Send a private document")]},
    ]
    result = client.post("/plans", json=REQUEST).json()
    assert result["slots"][0]["start"].endswith("10:00:00+00:00")
    assert "private document" not in client.get("/workspace").text
    assert [r.get("pageToken") for r in reads] == [None, "second", "third"]
    for query in reads:
        assert query["singleEvents"] == "true" and query["showDeleted"] == "false"
        assert query["fields"] == "timeZone,nextPageToken,items(status,transparency,start,end)"
        assert query["timeMin"] == "2026-03-10T09:00:00+00:00"
        assert query["timeMax"] == "2026-03-10T12:00:00+00:00"


def test_multi_day_range_sorted_with_clipping_and_offsets(planner):
    client, pages, reads = planner
    tomorrow = {"start": "2026-03-11T14:00:00+04:00", "end": "2026-03-11T17:00:00.500+04:00"}
    pages[0]["items"] = [
        event("09:15", "11:30"), event("08:45", "10:00"),
        {"start": {"dateTime": "2026-03-10T11:30:00Z"}, "end": {"dateTime": "2026-03-11T13:00:00+02:00"}},
    ]
    result = client.post("/plans", json={**REQUEST, "windows": [tomorrow, WINDOW]}).json()
    assert result["slots"][0]["start"] == "2026-03-11T11:00:00+00:00"
    assert reads[0]["timeMin"] == "2026-03-10T09:00:00+00:00"
    assert reads[0]["timeMax"] == "2026-03-11T13:00:01+00:00"


def test_boundaries_cancelled_and_free_events(planner):
    client, pages, _ = planner
    pages[0]["items"] = [event("08:00", "09:00"), event("10:00", "11:00"),
                         event("12:00", "13:00"), {"status": "cancelled"},
                         dict(MEETING, transparency="transparent")]
    client.post("/tasks", json={"title": "Second", "minutes": 60}).raise_for_status()
    result = client.post("/plans", json=REQUEST).json()
    assert [slot["start"][11:16] for slot in result["slots"]] == ["09:00", "11:00"]
    assert result["unscheduled_task_ids"] == []


def test_whole_tasks_priority_deadline_and_breaks(planner):
    client, _, _ = planner
    for title, hour in [("Later", 17), ("Soon", 13)]:
        client.post("/tasks", json={"title": title, "priority": "high", "minutes": 30,
                                     "deadline": f"2026-03-10T{hour}:00:00Z"}).raise_for_status()
    result = client.post("/plans", json={**REQUEST, "break_minutes": 15}).json()
    assert [(s["title"], s["start"][11:16]) for s in result["slots"]] == [
        ("Soon", "09:00"), ("Later", "10:00"), ("Focus", "10:45")]


@pytest.mark.parametrize("events", [
    [{"start": {"date": "2026-03-10"}, "end": {"date": "2026-03-11"}}],
    [event("08:00", "10:00"), event("09:00", "11:00"), event("11:00", "13:00")],
    [event("09:45", "10:15"), event("11:00", "11:30")],
])
def test_fully_booked_or_fragmented(planner, events):
    client, pages, _ = planner
    pages[0]["items"] = events
    result = client.post("/plans", json=REQUEST).json()
    assert result["calendar_checked"] and result["slots"] == []
    assert result["unscheduled_task_ids"] == [client.get("/workspace").json()["tasks"][0]["id"]]


def test_merge_does_not_join_separate_windows():
    assert list(free_windows([(0, 10), (10, 20), (30, 40)],
                             [(5, 7), (1, 4), (-2, 1), (2, 6), (15, 32), (38, 45)])) == [
        (7, 10), (10, 15), (32, 38)]


@pytest.mark.parametrize("day,following,hours", [
    ("2026-03-08", "2026-03-09", 23), ("2026-11-01", "2026-11-02", 25),
])
def test_all_day_end_is_exclusive_in_calendar_zone(day, following, hours):
    item = {"start": {"date": day}, "end": {"date": following}}
    (start, end), = _intervals({"timeZone": "America/New_York", "items": [item]})
    assert start.tzinfo == end.tzinfo == timezone.utc
    assert (end - start).total_seconds() == hours * 3600
    assert end.date().isoformat() == following


def test_timed_event_with_fold_and_named_time_zone():
    repeated = {"start": {"dateTime": "2026-11-01T01:30:00-04:00"},
                "end": {"dateTime": "2026-11-01T01:30:00-05:00"}}
    named = {"start": {"dateTime": "2026-11-01T02:00:00", "timeZone": "America/New_York"},
             "end": {"dateTime": "2026-11-01T03:00:00", "timeZone": "America/New_York"}}
    fold, local = _intervals({"items": [repeated, named]})
    assert (fold[1] - fold[0]).total_seconds() == 3600
    assert local[0] == datetime(2026, 11, 1, 7, tzinfo=timezone.utc)


@pytest.mark.parametrize("bad", [
    HTTPException(502, "Sensitive provider detail"), TimeoutError(), {}, {"items": None},
    {"items": [], "error": {}}, {"items": [None]}, {"items": [{"start": {}}]},
    {"items": [event("12:00", "10:00")]}, {"items": [], "nextPageToken": "more"},
    {"items": [], "nextPageToken": ""},
    {"items": [{"start": {"date": "2026-03-10"}, "end": {"date": "2026-03-11"}}], "timeZone": "Missing/Zone"},
    {"items": [{"start": {"dateTime": "2026-03-08T02:30:00", "timeZone": "America/New_York"},
                "end": {"dateTime": "2026-03-08T08:00:00Z"}}]},
])
def test_incomplete_data_keeps_last_plan_until_explicit_manual_request(planner, bad):
    client, pages, reads = planner
    existing = client.post("/plans", json={"windows": [WINDOW]}).json()
    assert not existing["calendar_checked"] and not reads
    pages[:] = [{"items": [MEETING], "nextPageToken": "more"}, bad]
    response = client.post("/plans", json=REQUEST)
    assert response.status_code == 503
    assert "Sensitive" not in response.text
    assert client.get("/workspace").json()["plans"] == [existing]
    manual = client.post("/plans", json={**REQUEST, "use_calendar": False}).json()
    assert manual["slots"][0]["start"] == "2026-03-10T09:00:00+00:00"
    assert not manual["calendar_checked"] and len(reads) == 2


def test_invalid_requests_do_not_read_calendar(planner):
    client, _, reads = planner
    for change in [{"windows": [WINDOW, WINDOW]}, {"use_calendar": "true"}, {"break_minutes": -1}]:
        assert client.post("/plans", json={**REQUEST, **change}).status_code == 422
    assert not reads


def test_other_account_never_uses_first_users_calendar_or_plan(planner, tmp_path):
    client, _, reads = planner
    client.post("/plans", json=REQUEST).raise_for_status()
    client.post("/auth/logout").raise_for_status()
    assert client.post("/plans", json=REQUEST).status_code == 401
    client.post("/auth/register", json={"email": "second@example.org", "password": "another test password"}).raise_for_status()
    assert client.post("/plans", json=REQUEST).status_code == 403
    engine = create_engine(f"sqlite:///{tmp_path / 'calendar.sqlite'}")
    with Session(engine) as db:
        other = db.scalar(select(User).where(User.email == "second@example.org"))
        preferences(db, other).email_verified = True
        db.commit()
    engine.dispose()
    assert client.post("/plans", json=REQUEST).status_code == 409
    assert client.get("/workspace").json()["plans"] == []
    assert len(reads) == 1


def test_expired_connection_uses_existing_refresh_flow_once(planner, monkeypatch, tmp_path):
    client, pages, reads = planner
    pages.append({"items": []})
    engine = create_engine(f"sqlite:///{tmp_path / 'calendar.sqlite'}")
    with Session(engine) as db:
        connection = db.scalar(select(GoogleConnection))
        expired = json.dumps({"refresh_token": "fixture", "expires_at": 1}).encode()
        connection.encrypted_token = providers.cipher().encrypt(expired).decode()
        db.commit()
    engine.dispose()
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "fixture-id")
    monkeypatch.setenv("GOOGLE_CLIENT_SECRET", "fixture-secret")
    events = providers.request
    refreshes = []

    async def with_refresh(method, endpoint, **kwargs):
        if endpoint == "https://oauth2.googleapis.com/token":
            assert method == "POST" and kwargs["data"]["grant_type"] == "refresh_token"
            refreshes.append(endpoint)
            return {"access_token": "synthetic", "expires_in": 3600}
        return await events(method, endpoint, **kwargs)

    monkeypatch.setattr(providers, "request", with_refresh)
    for _ in range(2):
        assert client.post("/plans", json=REQUEST).json()["calendar_checked"]
    assert len(reads) == 2 and len(refreshes) == 1
