"""Meeting mode: transcribe audio segments, then summarise and save to memory."""

from __future__ import annotations

import json
import secrets
import time
from typing import Any

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field

from .. import gemini, memory
from ..errors import ApiError
from ..prompts import MEETING_SCHEMA, MEETING_SYSTEM, TRANSCRIBE_PROMPT
from ..security import Access, require_access
from ..store import get_store
from ..timeutil import now_in

router = APIRouter()

MEETINGS_KEY = "meetings"
MAX_SEGMENT_BYTES = 4_300_000  # stay under Vercel's 4.5 MB request limit
ALLOWED_AUDIO = {"audio/wav", "audio/x-wav", "audio/wave", "audio/webm", "audio/ogg", "audio/mp4", "audio/mpeg", "audio/aac", "audio/flac"}


class SummarizeIn(BaseModel):
    transcript: str = Field(min_length=1, max_length=400_000)
    durationSec: int = 0
    startedAt: int | None = None
    timeZone: str | None = None
    title: str | None = Field(default=None, max_length=120)


@router.post("/api/meeting/transcribe")
async def transcribe(request: Request, access: Access = Depends(require_access)) -> dict[str, Any]:
    mime = (request.headers.get("content-type") or "audio/wav").split(";")[0].strip().lower()
    if mime not in ALLOWED_AUDIO:
        raise ApiError(415, f"Unsupported audio type {mime}.", code="invalid_audio")
    declared = int(request.headers.get("content-length") or 0)
    if declared > MAX_SEGMENT_BYTES:
        raise ApiError(413, "Audio segment too large.", code="too_large")
    audio = await request.body()
    if not audio:
        raise ApiError(400, "Empty audio segment.", code="invalid_audio")
    if len(audio) > MAX_SEGMENT_BYTES:
        raise ApiError(413, "Audio segment too large.", code="too_large")
    if mime in ("audio/x-wav", "audio/wave"):
        mime = "audio/wav"
    text = await gemini.transcribe_audio(audio, mime, TRANSCRIBE_PROMPT)
    if text.strip().lower() in ("[silence]", "silence", ""):
        text = ""
    return {"text": text}


@router.post("/api/meeting/summarize")
async def summarize(body: SummarizeIn, access: Access = Depends(require_access)) -> dict[str, Any]:
    transcript = body.transcript.strip()
    if len(transcript) < 20:
        raise ApiError(400, "Not enough speech was captured to summarise.", code="too_short")
    now = now_in(body.timeZone)
    prompt = (
        f"Meeting date: {now.strftime('%A, %d %B %Y')}. Duration: about {max(1, body.durationSec // 60)} minutes.\n"
        + (f"Boss's title for it: {body.title}\n" if body.title else "")
        + f"\nTRANSCRIPT:\n{transcript}"
    )
    result = await gemini.generate_json(prompt, MEETING_SCHEMA, system=MEETING_SYSTEM, temperature=0.2, max_output_tokens=4096)
    if not isinstance(result, dict):
        raise ApiError(502, "Couldn't summarise the meeting.", code="gemini_parse")

    meeting = {
        "id": secrets.token_hex(5),
        "title": (body.title or result.get("title") or "Meeting").strip()[:120],
        "summary": result.get("summary", ""),
        "keyPoints": result.get("key_points") or [],
        "decisions": result.get("decisions") or [],
        "actionItems": result.get("action_items") or [],
        "date": now.strftime("%Y-%m-%d"),
        "durationSec": body.durationSec,
        "createdAt": int(time.time() * 1000),
        "transcript": transcript[:60_000],
    }
    note = (result.get("memory_note") or "").strip()
    if not note:
        items = "; ".join(f"{a.get('owner', '')}: {a.get('task', '')}" for a in meeting["actionItems"][:5])
        note = f"{meeting['title']}: {meeting['summary'][:180]}" + (f" Action items — {items}." if items else "")
    saved_memory = await memory.add_memory("meeting", f"Meeting on {now.strftime('%d %b %Y')} — {note}", source="meeting")
    meeting["memoryId"] = saved_memory["id"]
    await get_store().lpush_trim(MEETINGS_KEY, json.dumps(meeting, ensure_ascii=False), 30)
    return {"meeting": meeting, "memory": saved_memory}


@router.get("/api/meeting")
async def list_meetings(access: Access = Depends(require_access)) -> dict[str, Any]:
    raw = await get_store().lrange(MEETINGS_KEY, 0, 29)
    meetings = []
    for item in raw:
        try:
            m = json.loads(item)
            m.pop("transcript", None)
            meetings.append(m)
        except ValueError:
            continue
    return {"meetings": meetings}


@router.get("/api/meeting/{meeting_id}")
async def get_meeting(meeting_id: str, access: Access = Depends(require_access)) -> dict[str, Any]:
    for item in await get_store().lrange(MEETINGS_KEY, 0, 29):
        try:
            m = json.loads(item)
        except ValueError:
            continue
        if m.get("id") == meeting_id:
            return {"meeting": m}
    raise ApiError(404, "Meeting not found.", code="not_found")


@router.delete("/api/meeting/{meeting_id}")
async def delete_meeting(meeting_id: str, access: Access = Depends(require_access)) -> dict[str, Any]:
    store = get_store()
    raw = await store.lrange(MEETINGS_KEY, 0, 29)
    keep = []
    for item in raw:
        try:
            if json.loads(item).get("id") == meeting_id:
                continue
        except ValueError:
            pass
        keep.append(item)
    await store.lset_all(MEETINGS_KEY, keep)
    return {"ok": True}
