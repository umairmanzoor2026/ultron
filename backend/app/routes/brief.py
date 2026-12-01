"""POST /api/brief — the one-tap morning brief, streamed section by section."""

from __future__ import annotations

import asyncio
import json
from typing import Any, AsyncIterator, Awaitable, Callable

from fastapi import APIRouter, Depends, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from .. import calendar_api, gemini, prayer, youtube_api
from ..errors import ApiError
from ..google_auth import google_token, has_permission
from ..prompts import BRIEF_MARKET_SYSTEM, BRIEF_SCRIPT_SYSTEM, DISCLAIMER
from ..security import Access, require_access
from ..session import load_session
from ..timeutil import now_in, tz_name
from ..user_settings import get_user_settings

router = APIRouter()


class BriefIn(BaseModel):
    timeZone: str | None = None


def _line(event: dict[str, Any]) -> bytes:
    return (json.dumps(event, ensure_ascii=False, default=str) + "\n").encode()


def _fail(exc: Exception) -> dict[str, Any]:
    err = exc if isinstance(exc, ApiError) else gemini.to_api_error(exc)
    return {"ok": False, "error": err.message, "code": err.code}


def _fallback_script(results: dict[str, dict[str, Any]], now_hour: int) -> str:
    parts = ["Assalam o Alaikum, Boss. Here's your brief."]
    pr = results.get("prayer", {})
    if pr.get("ok"):
        parts.append(f"Today is {pr['hijri']['text']}. Next namaz is {pr['next']['name']} at {pr['next']['time']}.")
    cal = results.get("calendar", {})
    if cal.get("ok"):
        events = cal.get("events", [])
        if events:
            first = events[0]
            parts.append(f"You have {len(events)} event{'s' if len(events) != 1 else ''} today, starting with {first.get('title')}.")
        else:
            parts.append("Your calendar is clear today.")
    yt = results.get("youtube", {})
    if yt.get("ok") and yt.get("channel"):
        subs = yt["channel"].get("subscribers")
        if subs is not None:
            parts.append(f"The channel is at {subs:,} subscribers.")
    if results.get("market", {}).get("ok"):
        parts.append(f"Your market notes are on screen. {DISCLAIMER}")
    return " ".join(parts)


@router.post("/api/brief")
async def morning_brief(body: BriefIn, request: Request, access: Access = Depends(require_access)) -> StreamingResponse:
    tz = tz_name(body.timeZone or request.headers.get("x-time-zone"))
    now = now_in(tz)

    token: str | None = None
    google_error: ApiError | None = None
    try:
        token = await google_token(request)  # refreshes before streaming starts
    except ApiError as exc:
        google_error = exc
    session = load_session(request)

    try:
        saved_settings = await get_user_settings()
    except ApiError:
        saved_settings = {}
    watchlist = saved_settings.get("watchlist", [])

    async def prayer_section() -> dict[str, Any]:
        if not saved_settings.get("prayerCity"):
            return {"ok": False, "error": "Set your city in Settings → Faith & prayer for namaz times.", "code": "prayer_city_missing"}
        return {"ok": True, **(await prayer.prayer_today(saved_settings))}

    async def calendar_section() -> dict[str, Any]:
        if token is None:
            return _fail(google_error) if google_error else {"ok": False, "error": "Google not connected", "code": "google_not_connected"}
        if not has_permission(session, "calendar_read"):
            return {"ok": False, "error": "Calendar access not granted.", "code": "needs_permission"}
        events = await calendar_api.list_events(token, tz=tz, start=now.date(), days=1)
        return {"ok": True, "events": events}

    async def youtube_section() -> dict[str, Any]:
        if token is None:
            return _fail(google_error) if google_error else {"ok": False, "error": "Google not connected", "code": "google_not_connected"}
        if not has_permission(session, "youtube_read"):
            return {"ok": False, "error": "YouTube access not granted.", "code": "needs_permission"}
        data = await youtube_api.overview(token, tz, video_limit=3)
        data["channel"].pop("uploadsPlaylist", None)
        return {"ok": True, **data}

    async def market_section() -> dict[str, Any]:
        if not watchlist:
            return {"ok": False, "error": "Your watchlist is empty. Add a few symbols.", "code": "empty_watchlist", "watchlist": []}
        prompt = (
            f"Today is {now.strftime('%A, %d %B %Y, %H:%M')} ({tz}). Watchlist: {', '.join(watchlist)}.\n"
            "Write a pre-market brief:\n"
            "1. One line per watchlist item in the form 'SYMBOL — latest move or last close, plus the single most relevant news from the last 48 hours'.\n"
            "2. Then one line starting with 'Market mood:' covering index direction and global cues.\n"
            "Under 170 words. Plain text, no markdown, no recommendations or price targets."
        )
        result = await gemini.grounded_answer(prompt, system=BRIEF_MARKET_SYSTEM)
        return {"ok": True, "watchlist": watchlist, "text": result["text"], "sources": result["sources"], "disclaimer": DISCLAIMER}

    sections: dict[str, Callable[[], Awaitable[dict[str, Any]]]] = {
        "prayer": prayer_section,
        "calendar": calendar_section,
        "youtube": youtube_section,
        "market": market_section,
    }

    async def run(name: str, fn: Callable[[], Awaitable[dict[str, Any]]]) -> tuple[str, dict[str, Any]]:
        try:
            return name, await fn()
        except Exception as exc:
            return name, _fail(exc)

    async def stream() -> AsyncIterator[bytes]:
        results: dict[str, dict[str, Any]] = {}
        yield _line({"type": "start", "date": now.strftime("%A, %d %B"), "timeZone": tz})
        for task in asyncio.as_completed([run(n, f) for n, f in sections.items()]):
            name, data = await task
            results[name] = data
            yield _line({"type": "section", "name": name, "data": data})

        compact = {
            "now": now.strftime("%A %d %B, %H:%M"),
            "prayer": {
                k: v for k, v in (results.get("prayer") or {}).items()
                if k in ("ok", "times", "next", "hijri", "ramadan", "imsak", "isFriday", "error")
            },
            "calendar": results.get("calendar"),
            "youtube": {
                k: v for k, v in (results.get("youtube") or {}).items() if k in ("ok", "channel", "delta", "videos", "error")
            },
            "market": {k: v for k, v in (results.get("market") or {}).items() if k in ("ok", "text", "error", "watchlist")},
        }
        try:
            script = await gemini.generate_text(
                "Write the spoken morning brief from this data (JSON):\n" + json.dumps(compact, ensure_ascii=False, default=str),
                system=BRIEF_SCRIPT_SYSTEM,
                temperature=0.7,
                max_output_tokens=600,
            )
        except Exception:
            script = ""
        if not script:
            script = _fallback_script(results, now.hour)
        if results.get("market", {}).get("ok") and DISCLAIMER.lower() not in script.lower():
            script = f"{script.rstrip()} {DISCLAIMER}"
        yield _line({"type": "script", "text": script})
        yield _line({"type": "done"})

    return StreamingResponse(
        stream(),
        media_type="application/x-ndjson",
        headers={"Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no"},
    )
