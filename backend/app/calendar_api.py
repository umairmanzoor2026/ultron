"""Google Calendar API v3 (primary calendar)."""

from __future__ import annotations

from datetime import date, datetime, timedelta
from typing import Any
from urllib.parse import quote

from .errors import ApiError
from .google_api import google_request
from .timeutil import day_range, parse_date, parse_hhmm, safe_tz, tz_name

BASE = "https://www.googleapis.com/calendar/v3/calendars/primary/events"


def _meet_link(item: dict[str, Any]) -> str | None:
    if item.get("hangoutLink"):
        return item["hangoutLink"]
    for entry in (item.get("conferenceData") or {}).get("entryPoints", []) or []:
        if entry.get("entryPointType") == "video" and entry.get("uri"):
            return entry["uri"]
    return None


def simplify_event(item: dict[str, Any], tz: str | None) -> dict[str, Any]:
    start, end = item.get("start", {}), item.get("end", {})
    all_day = "date" in start and "dateTime" not in start
    zone = safe_tz(tz)

    def local(value: dict[str, Any]) -> str | None:
        if value.get("dateTime"):
            try:
                return datetime.fromisoformat(value["dateTime"].replace("Z", "+00:00")).astimezone(zone).isoformat()
            except ValueError:
                return value["dateTime"]
        return value.get("date")

    return {
        "id": item.get("id"),
        "title": item.get("summary") or "(no title)",
        "start": local(start),
        "end": local(end),
        "allDay": all_day,
        "location": item.get("location"),
        "meetLink": _meet_link(item),
        "htmlLink": item.get("htmlLink"),
        "attendees": len(item.get("attendees") or []),
        "status": item.get("status"),
    }


async def list_events(token: str, *, tz: str | None, start: date | None = None, days: int = 1, limit: int = 25) -> list[dict[str, Any]]:
    start = start or parse_date(None, tz)
    time_min, time_max = day_range(start, min(max(days, 1), 31), tz)
    data = await google_request(
        "GET",
        BASE,
        token,
        params={
            "timeMin": time_min,
            "timeMax": time_max,
            "singleEvents": "true",
            "orderBy": "startTime",
            "maxResults": limit,
            "timeZone": tz_name(tz),
        },
        service="Google Calendar",
    )
    return [simplify_event(i, tz) for i in data.get("items", []) if i.get("status") != "cancelled"]


async def create_event(
    token: str,
    *,
    title: str,
    date_str: str,
    time_str: str | None,
    duration_minutes: int,
    tz: str | None,
    all_day: bool = False,
    description: str | None = None,
    location: str | None = None,
) -> dict[str, Any]:
    title = (title or "").strip()[:200] or "Meeting"
    zone_name = tz_name(tz)
    try:
        day = date.fromisoformat((date_str or "").strip()[:10])
    except ValueError as exc:
        raise ApiError(400, "I couldn't understand the date for that event.", code="invalid_date") from exc

    body: dict[str, Any] = {"summary": title}
    if description:
        body["description"] = description[:2000]
    if location:
        body["location"] = location[:300]

    start_time = parse_hhmm(time_str)
    if all_day or start_time is None:
        body["start"] = {"date": day.isoformat()}
        body["end"] = {"date": (day + timedelta(days=1)).isoformat()}
    else:
        duration = min(max(int(duration_minutes or 60), 5), 24 * 60)
        start_dt = datetime.combine(day, start_time)
        end_dt = start_dt + timedelta(minutes=duration)
        body["start"] = {"dateTime": start_dt.strftime("%Y-%m-%dT%H:%M:%S"), "timeZone": zone_name}
        body["end"] = {"dateTime": end_dt.strftime("%Y-%m-%dT%H:%M:%S"), "timeZone": zone_name}

    item = await google_request("POST", BASE, token, json=body, service="Google Calendar")
    return simplify_event(item, tz)


async def delete_event(token: str, event_id: str) -> None:
    await google_request("DELETE", f"{BASE}/{quote(event_id, safe='')}", token, service="Google Calendar")
