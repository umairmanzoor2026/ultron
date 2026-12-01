"""Calendar endpoints (used by the UI; chat uses the same helpers via tools)."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field

from .. import calendar_api
from ..google_auth import google_token
from ..security import Access, require_access
from ..timeutil import parse_date, tz_name

router = APIRouter()


class EventsIn(BaseModel):
    date: str | None = None
    days: int = Field(default=1, ge=1, le=31)
    timeZone: str | None = None


class CreateIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    date: str = Field(min_length=8, max_length=10)
    time: str | None = Field(default=None, max_length=10)
    duration_minutes: int = Field(default=60, ge=5, le=1440)
    all_day: bool = False
    description: str | None = Field(default=None, max_length=2000)
    location: str | None = Field(default=None, max_length=300)
    timeZone: str | None = None


@router.post("/api/calendar/events")
async def events(body: EventsIn, request: Request, access: Access = Depends(require_access)) -> dict[str, Any]:
    tz = tz_name(body.timeZone or request.headers.get("x-time-zone"))
    token = await google_token(request, "calendar_read")
    start = parse_date(body.date, tz)
    return {"date": start.isoformat(), "events": await calendar_api.list_events(token, tz=tz, start=start, days=body.days)}


@router.post("/api/calendar/create")
async def create(body: CreateIn, request: Request, access: Access = Depends(require_access)) -> dict[str, Any]:
    tz = tz_name(body.timeZone or request.headers.get("x-time-zone"))
    token = await google_token(request, "calendar_write")
    event = await calendar_api.create_event(
        token,
        title=body.title,
        date_str=body.date,
        time_str=body.time,
        duration_minutes=body.duration_minutes,
        tz=tz,
        all_day=body.all_day,
        description=body.description,
        location=body.location,
    )
    return {"event": event}


@router.delete("/api/calendar/events/{event_id}")
async def delete(event_id: str, request: Request, access: Access = Depends(require_access)) -> dict[str, Any]:
    token = await google_token(request, "calendar_write")
    await calendar_api.delete_event(token, event_id)
    return {"ok": True}
