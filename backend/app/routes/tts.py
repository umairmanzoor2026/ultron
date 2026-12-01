"""POST /api/tts — proxies ElevenLabs streaming TTS as raw 16-bit PCM."""

from __future__ import annotations

from typing import AsyncIterator

from fastapi import APIRouter, Depends
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from ..config import get_settings
from ..errors import ApiError, not_configured
from ..http import http
from ..security import Access, require_access

router = APIRouter()

ELEVEN_URL = "https://api.elevenlabs.io/v1/text-to-speech/{voice_id}/stream"


class TtsRequest(BaseModel):
    text: str = Field(min_length=1, max_length=2500)
    previousText: str | None = Field(default=None, max_length=1000)


def _eleven_error(status: int, body: bytes) -> ApiError:
    text = body.decode("utf-8", "ignore")[:400].lower()
    if status == 401 and "missing_permissions" in text:
        return ApiError(
            502,
            "Your ElevenLabs API key lacks the Text to Speech permission. In ElevenLabs → Developers → API Keys, "
            "edit the key and enable Text to Speech.",
            code="tts_permission",
            fallback=True,
        )
    if status == 401:
        return ApiError(502, "ElevenLabs rejected the API key. Check ELEVENLABS_API_KEY.", code="tts_auth", fallback=True)
    if "paid_plan_required" in text or "library voices" in text:
        return ApiError(
            402,
            "This is an ElevenLabs Voice Library voice, and the free plan can't use Library voices through the API. "
            "Upgrade ElevenLabs to a paid plan, or set ELEVENLABS_VOICE_ID to a built-in voice (e.g. Adam, Brian, Daniel).",
            code="tts_plan",
            fallback=True,
        )
    if status in (400, 404) and "voice" in text:
        return ApiError(502, "ElevenLabs voice not found. Check ELEVENLABS_VOICE_ID.", code="tts_voice", fallback=True)
    if status == 429 or "concurrent" in text:
        return ApiError(429, "ElevenLabs is busy (rate/concurrency limit).", code="tts_busy", fallback=True)
    if status in (402, 403) or "quota" in text or "credits" in text:
        return ApiError(402, "ElevenLabs quota exhausted.", code="tts_quota", fallback=True)
    return ApiError(502, f"ElevenLabs error {status}.", code="tts_error", fallback=True)


@router.post("/api/tts")
async def tts(body: TtsRequest, access: Access = Depends(require_access)) -> StreamingResponse:
    settings = get_settings()
    if not settings.elevenlabs_api_key or not settings.elevenlabs_voice_id:
        err = not_configured("ElevenLabs voice", "ELEVENLABS_API_KEY and ELEVENLABS_VOICE_ID")
        err.extra["fallback"] = True
        raise err

    payload: dict[str, object] = {"text": body.text.strip(), "model_id": settings.elevenlabs_model_id}
    if body.previousText:
        payload["previous_text"] = body.previousText.strip()

    client = http()
    request = client.build_request(
        "POST",
        ELEVEN_URL.format(voice_id=settings.elevenlabs_voice_id),
        params={"output_format": settings.elevenlabs_output_format},
        headers={"xi-api-key": settings.elevenlabs_api_key, "Content-Type": "application/json"},
        json=payload,
    )
    try:
        upstream = await client.send(request, stream=True)
    except Exception as exc:
        raise ApiError(502, "ElevenLabs is unreachable.", code="tts_unreachable", fallback=True) from exc

    if upstream.status_code != 200:
        error_body = await upstream.aread()
        await upstream.aclose()
        raise _eleven_error(upstream.status_code, error_body)

    async def audio() -> AsyncIterator[bytes]:
        try:
            async for chunk in upstream.aiter_bytes():
                if chunk:
                    yield chunk
        finally:
            await upstream.aclose()

    return StreamingResponse(
        audio(),
        media_type="audio/pcm",
        headers={
            "Cache-Control": "no-store",
            "X-Accel-Buffering": "no",
            "X-Sample-Rate": str(settings.tts_sample_rate),
        },
    )
