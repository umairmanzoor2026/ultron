from __future__ import annotations

import asyncio
from datetime import date

from app import memory
from app.calendar_api import create_event
from app.routes.auth import safe_return
from app.session import seal, unseal
from app.timeutil import day_range, parse_hhmm


def test_seal_roundtrip_and_tamper() -> None:
    token = seal({"email": "boss@example.com", "n": 1}, "secret-1")
    assert unseal(token, "secret-1") == {"email": "boss@example.com", "n": 1}
    assert unseal(token, "wrong-secret") is None
    tampered = token[:-2] + ("A" if token[-2] != "A" else "B") + token[-1]
    assert unseal(tampered, "secret-1") is None
    assert unseal("", "secret-1") is None


def test_day_range_uses_zone_offset() -> None:
    start, end = day_range(date(2026, 12, 2), 1, "Asia/Kolkata")
    assert start == "2026-12-02T00:00:00+05:30"
    assert end == "2026-12-03T00:00:00+05:30"
    start, _ = day_range(date(2026, 7, 1), 2, "America/New_York")
    assert start.endswith("-04:00")


def test_parse_hhmm_variants() -> None:
    assert parse_hhmm("16:00").hour == 16
    assert parse_hhmm("4 pm").hour == 16
    assert parse_hhmm("4:30PM").minute == 30
    assert parse_hhmm("nonsense") is None


def test_safe_return_blocks_open_redirects() -> None:
    assert safe_return("/youtube?x=1") == "/youtube?x=1"
    assert safe_return("//evil.com") == "/"
    assert safe_return("https://evil.com") == "/"
    assert safe_return("/\\evil.com") == "/"
    assert safe_return(None) == "/"


def test_select_relevant_prefers_matching_and_identity() -> None:
    mems = []
    for i in range(50):
        mems.append({"id": str(i), "category": "other", "content": f"Random fact number {i} about weather", "source": "chat", "createdAt": i, "updatedAt": i})
    mems.append({"id": "mom", "category": "person", "content": "Boss's mother's birthday is 5 March.", "source": "chat", "createdAt": 1, "updatedAt": 1})
    mems.append({"id": "name", "category": "identity", "content": "Boss's name is Umair.", "source": "chat", "createdAt": 1, "updatedAt": 1})
    picked = memory.select_relevant(mems, "mummy ka birthday kab hai?", limit=10)
    ids = {m["id"] for m in picked}
    assert "mom" in ids and "name" in ids
    assert len(picked) == 10


def test_create_event_body(monkeypatch) -> None:
    captured = {}

    async def fake_request(method, url, token, *, params=None, json=None, service="Google"):
        captured.update(method=method, json=json)
        return {"id": "evt1", "summary": json["summary"], "start": json["start"], "end": json["end"], "htmlLink": "https://cal"}

    monkeypatch.setattr("app.calendar_api.google_request", fake_request)
    event = asyncio.run(
        create_event("tok", title="Meeting", date_str="2026-12-02", time_str="16:00", duration_minutes=45, tz="Asia/Kolkata")
    )
    assert captured["method"] == "POST"
    assert captured["json"]["start"] == {"dateTime": "2026-12-02T16:00:00", "timeZone": "Asia/Kolkata"}
    assert captured["json"]["end"]["dateTime"] == "2026-12-02T16:45:00"
    assert event["title"] == "Meeting" and event["allDay"] is False

    asyncio.run(create_event("tok", title="Holiday", date_str="2026-12-25", time_str=None, duration_minutes=60, tz="UTC", all_day=True))
    assert captured["json"]["start"] == {"date": "2026-12-25"}
    assert captured["json"]["end"] == {"date": "2026-12-26"}
