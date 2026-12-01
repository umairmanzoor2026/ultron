"""POST /api/chat — streams Ultron's reply as NDJSON events."""

from __future__ import annotations

import asyncio
import base64
import binascii
import json
import logging
from typing import Any, AsyncIterator, Literal

from fastapi import APIRouter, Depends, Request
from fastapi.responses import StreamingResponse
from google.genai import types
from pydantic import BaseModel, Field

from .. import gemini, memory, prayer, user_settings
from ..errors import ApiError
from ..google_auth import google_token, permission_flags
from ..prompts import build_system_prompt
from ..security import Access, require_access
from ..session import load_session
from ..timeutil import describe_now, tz_name
from ..tools import TOOL_LABELS, TOOLS, ToolContext, run_tool

router = APIRouter()

MAX_HISTORY = 24
MAX_STEPS = 5
FIRST_CHUNK_TIMEOUT = 12  # seconds before switching to a backup model
NEXT_CHUNK_TIMEOUT = 30

log = logging.getLogger("ultron.chat")


class ChatMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(max_length=8000)


class ChatImage(BaseModel):
    mimeType: Literal["image/jpeg", "image/png", "image/webp"] = "image/jpeg"
    data: str = Field(max_length=4_000_000)  # base64, ~3 MB
    source: Literal["screen", "camera"] | None = None


class ChatRequest(BaseModel):
    messages: list[ChatMessage] = Field(min_length=1, max_length=200)
    timeZone: str | None = None
    inputMode: Literal["voice", "text"] = "text"
    image: ChatImage | None = None


def _line(event: dict[str, Any]) -> bytes:
    return (json.dumps(event, ensure_ascii=False, default=str) + "\n").encode()


def _contents(messages: list[ChatMessage]) -> list[types.Content]:
    trimmed = [m for m in messages if m.content.strip()][-MAX_HISTORY:]
    while trimmed and trimmed[0].role != "user":
        trimmed.pop(0)
    return [
        types.Content(role="model" if m.role == "assistant" else "user", parts=[types.Part(text=m.content[:6000])])
        for m in trimmed
    ]


async def _prayer_line() -> str | None:
    """Today's namaz times for the prompt (cached; skipped if slow or not set up)."""
    try:
        saved = await user_settings.get_user_settings()
        if not saved.get("prayerCity"):
            return None
        return prayer.summary_line(await asyncio.wait_for(prayer.prayer_today(saved), 4))
    except Exception:
        return None


def _google_line(session: dict[str, Any] | None) -> str:
    if not session:
        return "not connected (calendar and YouTube tools will ask Boss to connect)"
    flags = permission_flags(session)
    return (
        f"connected as {session.get('email')} — calendar read: {'yes' if flags['calendarRead'] else 'no'}, "
        f"calendar write: {'yes' if flags['calendarWrite'] else 'not yet granted'}, "
        f"YouTube read: {'yes' if flags['youtubeRead'] else 'no'}"
    )


@router.post("/api/chat")
async def chat(body: ChatRequest, request: Request, access: Access = Depends(require_access)) -> StreamingResponse:
    client = gemini.client()  # raises a friendly 503 if GEMINI_API_KEY is missing
    tz = tz_name(body.timeZone)
    contents = _contents(body.messages)
    if not contents:
        raise ApiError(400, "Say something first, Boss.", code="invalid")
    if body.image:
        try:
            raw = base64.b64decode(body.image.data, validate=True)
        except (binascii.Error, ValueError) as exc:
            raise ApiError(400, "The screen/camera image couldn't be read.", code="invalid_image") from exc
        what = "Boss's screen" if body.image.source == "screen" else "Boss's camera view"
        contents[-1].parts = [
            types.Part(text=f"[Attached: a live image of {what}. Use it to answer.]"),
            types.Part.from_bytes(data=raw, mime_type=body.image.mimeType),
            *(contents[-1].parts or []),
        ]

    last_user = next((m.content for m in reversed(body.messages) if m.role == "user"), "")
    try:
        all_memories = await memory.list_memories()
    except ApiError:
        all_memories = []
    relevant = memory.select_relevant(all_memories, last_user, limit=30)

    # Refresh the Google token now (before streaming) so the cookie can be updated.
    session = load_session(request)
    if session:
        try:
            await google_token(request)
        except ApiError:
            pass
        session = load_session(request)

    system = build_system_prompt(
        now_text=describe_now(tz),
        memories=relevant,
        google_line=_google_line(session),
        input_mode=body.inputMode,
        prayer_line=await _prayer_line(),
    )

    def make_config(model: str) -> types.GenerateContentConfig:
        return types.GenerateContentConfig(
            system_instruction=system,
            temperature=0.8,
            max_output_tokens=1500,
            tools=TOOLS,
            automatic_function_calling=types.AutomaticFunctionCallingConfig(disable=True),
            thinking_config=gemini.thinking_config(model),
        )

    ctx = ToolContext(request=request, tz=tz)
    models = gemini.candidate_models()

    async def open_stream() -> tuple[str, types.GenerateContentResponse | None, AsyncIterator[types.GenerateContentResponse]]:
        """Start streaming on the first model that answers quickly (overload fallback)."""
        nonlocal models
        last: BaseException | None = None
        for i, model in enumerate(models):
            try:
                stream_it = await asyncio.wait_for(
                    client.aio.models.generate_content_stream(model=model, contents=contents, config=make_config(model)),
                    FIRST_CHUNK_TIMEOUT,
                )
                try:
                    first = await asyncio.wait_for(anext(stream_it), FIRST_CHUNK_TIMEOUT)
                except StopAsyncIteration:
                    first = None
                models = models[i:]  # keep using the model that works for the tool loop
                return model, first, stream_it
            except Exception as exc:
                if not gemini.is_transient(exc):
                    raise
                gemini.mark_overloaded(model)
                reason = getattr(exc, "message", None) or type(exc).__name__
                log.warning(
                    "Chat: model %s unavailable (%s %s), trying backup",
                    model,
                    getattr(exc, "code", ""),
                    str(reason)[:160],
                )
                last = exc
        assert last is not None
        raise last

    async def chunks() -> AsyncIterator[types.GenerateContentResponse]:
        model, first, stream_it = await open_stream()
        if first is not None:
            yield first
        while True:
            try:
                yield await asyncio.wait_for(anext(stream_it), NEXT_CHUNK_TIMEOUT)
            except StopAsyncIteration:
                return

    async def stream() -> AsyncIterator[bytes]:
        produced_text = False
        try:
            for _step in range(MAX_STEPS):
                model_parts: list[types.Part] = []
                calls: list[types.FunctionCall] = []
                async for chunk in chunks():
                    candidate = chunk.candidates[0] if chunk.candidates else None
                    if not candidate or not candidate.content or not candidate.content.parts:
                        continue
                    for part in candidate.content.parts:
                        if part.function_call:
                            calls.append(part.function_call)
                            model_parts.append(part)
                        elif part.text and not part.thought:
                            produced_text = True
                            model_parts.append(part)
                            yield _line({"type": "text", "delta": part.text})
                        elif part.thought_signature:
                            model_parts.append(part)

                if not calls:
                    break

                contents.append(types.Content(role="model", parts=model_parts))
                response_parts: list[types.Part] = []
                for call in calls:
                    name = call.name or ""
                    yield _line({"type": "tool", "name": name, "status": "start", "label": TOOL_LABELS.get(name, "Working")})
                    result = await run_tool(name, dict(call.args or {}), ctx)
                    for event in ctx.events:
                        yield _line(event)
                    ctx.events.clear()
                    yield _line({"type": "tool", "name": name, "status": "done"})
                    response_parts.append(
                        types.Part(
                            function_response=types.FunctionResponse(id=call.id, name=name, response={"result": result})
                        )
                    )
                contents.append(types.Content(role="user", parts=response_parts))

            if not produced_text:
                yield _line({"type": "text", "delta": "Done, Boss."})
            yield _line({"type": "done"})
        except Exception as exc:  # stream already started: report inline
            err = gemini.to_api_error(exc, models[0] if models else None)
            yield _line({"type": "error", "message": err.message, "code": err.code})

    return StreamingResponse(
        stream(),
        media_type="application/x-ndjson",
        headers={"Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no"},
    )
