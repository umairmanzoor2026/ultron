"""Google Gemini helpers (google-genai SDK).

Every call tries GEMINI_MODEL first and falls back to GEMINI_FALLBACK_MODELS
when Google reports the model as overloaded (429/500/503/504) or it doesn't
answer in time, so Ultron keeps talking during Gemini demand spikes.
"""

from __future__ import annotations

import asyncio
import json
import logging
import time
from typing import Any, Awaitable, Callable, TypeVar

from google import genai
from google.genai import errors as genai_errors
from google.genai import types

from .config import get_settings
from .errors import ApiError, not_configured

log = logging.getLogger("ultron.gemini")

T = TypeVar("T")
TRANSIENT_CODES = {408, 429, 500, 502, 503, 504}


def model_name() -> str:
    return get_settings().gemini_model


COOLDOWN_SECONDS = 120
_cooldown_until: dict[str, float] = {}


def mark_overloaded(model: str) -> None:
    """Skip this model for a couple of minutes so the next replies stay fast."""
    _cooldown_until[model] = time.monotonic() + COOLDOWN_SECONDS


def candidate_models() -> list[str]:
    """Primary model first, then the configured backups (deduplicated).

    Models that were overloaded in the last couple of minutes move to the end.
    """
    settings = get_settings()
    seen: list[str] = []
    for m in (settings.gemini_model, *settings.gemini_fallback_models):
        if m and m not in seen:
            seen.append(m)
    now = time.monotonic()
    healthy = [m for m in seen if _cooldown_until.get(m, 0) <= now]
    cooling = [m for m in seen if _cooldown_until.get(m, 0) > now]
    return healthy + cooling


def client() -> genai.Client:
    settings = get_settings()
    if not settings.gemini_api_key:
        raise not_configured("Gemini", "GEMINI_API_KEY")
    # A fresh client per request keeps the async HTTP client on the current
    # event loop (safe on serverless); it only costs an in-memory object.
    return genai.Client(api_key=settings.gemini_api_key)


def thinking_config(model: str | None = None) -> types.ThinkingConfig | None:
    """Keep latency low for a voice assistant."""
    m = (model or model_name()).lower()
    if "2.5" in m:
        # 2.5 Flash can disable thinking entirely; 2.5 Pro needs a small budget.
        return types.ThinkingConfig(thinking_budget=128 if "pro" in m else 0)
    if "gemini-3" in m:
        return types.ThinkingConfig(thinking_level=types.ThinkingLevel.LOW)
    return None


def is_transient(exc: BaseException) -> bool:
    """Overload / timeout errors worth retrying on a backup model."""
    if isinstance(exc, (asyncio.TimeoutError, TimeoutError)):
        return True
    if isinstance(exc, genai_errors.APIError):
        return (getattr(exc, "code", 0) or 0) in TRANSIENT_CODES
    name = type(exc).__name__.lower()
    return "timeout" in name or "connecterror" in name or "remoteprotocol" in name


def to_api_error(exc: BaseException, model: str | None = None) -> ApiError:
    model = model or model_name()
    if isinstance(exc, ApiError):
        return exc
    if isinstance(exc, (asyncio.TimeoutError, TimeoutError)):
        log.warning("Gemini timed out (model %s)", model)
        return ApiError(504, "Gemini is overloaded right now. Try again in a minute, Boss.", code="gemini_timeout")
    if isinstance(exc, genai_errors.APIError):
        code = getattr(exc, "code", 500) or 500
        message = (getattr(exc, "message", None) or str(exc))[:300]
        log.warning("Gemini API error %s (model %s): %s", code, model, message)
        lower = message.lower()
        if code in (400, 401, 403) and ("api key" in lower or "api_key" in lower or "permission" in lower):
            return ApiError(502, "Gemini rejected the API key. Check GEMINI_API_KEY.", code="gemini_auth")
        if code == 404:
            return ApiError(
                502,
                f"Gemini model “{model}” isn't available. Set GEMINI_MODEL to a current model.",
                code="gemini_model",
            )
        if code == 429:
            return ApiError(429, "Gemini rate limit or quota hit. Give me a moment, Boss.", code="gemini_quota")
        if code >= 500:
            return ApiError(502, "Gemini is overloaded right now. Try again in a minute, Boss.", code="gemini_unavailable")
        return ApiError(502, f"Gemini error: {message}", code="gemini_error")
    log.warning("Gemini call failed (model %s): %r", model, exc)
    return ApiError(500, "Something went wrong talking to Gemini.", code="gemini_error")


async def with_fallback(call: Callable[[str], Awaitable[T]], *, timeout: float, cooldown: bool = True) -> T:
    """Run `call(model)` on each candidate model until one succeeds."""
    last: BaseException | None = None
    last_model = model_name()
    for model in candidate_models():
        try:
            return await asyncio.wait_for(call(model), timeout)
        except Exception as exc:
            if not is_transient(exc):
                raise to_api_error(exc, model) from exc
            log.warning("Gemini model %s unavailable (%s) — trying backup", model, type(exc).__name__)
            if cooldown:
                mark_overloaded(model)
            last, last_model = exc, model
    assert last is not None
    raise to_api_error(last, last_model) from last


def parse_json_text(text: str | None) -> Any:
    if not text:
        return None
    raw = text.strip()
    if raw.startswith("```"):
        raw = raw.strip("`")
        if raw.lower().startswith("json"):
            raw = raw[4:]
    try:
        return json.loads(raw)
    except ValueError:
        start, end = raw.find("{"), raw.rfind("}")
        if start != -1 and end > start:
            try:
                return json.loads(raw[start : end + 1])
            except ValueError:
                return None
    return None


async def generate_json(
    contents: Any,
    schema: dict[str, Any],
    *,
    system: str | None = None,
    temperature: float = 0.4,
    max_output_tokens: int = 4096,
) -> Any:
    c = client()

    async def call(model: str) -> types.GenerateContentResponse:
        return await c.aio.models.generate_content(
            model=model,
            contents=contents,
            config=types.GenerateContentConfig(
                system_instruction=system,
                temperature=temperature,
                max_output_tokens=max_output_tokens,
                response_mime_type="application/json",
                response_json_schema=schema,
                thinking_config=thinking_config(model),
            ),
        )

    response = await with_fallback(call, timeout=30)
    data = parse_json_text(response.text)
    if data is None:
        raise ApiError(502, "Gemini returned an unreadable answer. Try again.", code="gemini_parse")
    return data


async def generate_text(
    contents: Any,
    *,
    system: str | None = None,
    temperature: float = 0.7,
    max_output_tokens: int = 2048,
) -> str:
    c = client()

    async def call(model: str) -> types.GenerateContentResponse:
        return await c.aio.models.generate_content(
            model=model,
            contents=contents,
            config=types.GenerateContentConfig(
                system_instruction=system,
                temperature=temperature,
                max_output_tokens=max_output_tokens,
                thinking_config=thinking_config(model),
            ),
        )

    response = await with_fallback(call, timeout=25)
    return (response.text or "").strip()


def _sources(response: types.GenerateContentResponse) -> list[dict[str, str]]:
    sources: list[dict[str, str]] = []
    seen: set[str] = set()
    for candidate in response.candidates or []:
        meta = candidate.grounding_metadata
        for chunk in (meta.grounding_chunks if meta else None) or []:
            web = chunk.web
            if web and web.uri and web.uri not in seen:
                seen.add(web.uri)
                sources.append({"title": web.title or web.domain or "source", "url": web.uri})
    return sources[:8]


async def grounded_answer(
    prompt: str, *, system: str | None = None, temperature: float = 0.3
) -> dict[str, Any]:
    """Gemini + Google Search grounding. Returns {text, sources}."""
    c = client()

    async def call(model: str) -> types.GenerateContentResponse:
        return await c.aio.models.generate_content(
            model=model,
            contents=prompt,
            config=types.GenerateContentConfig(
                system_instruction=system,
                temperature=temperature,
                tools=[types.Tool(google_search=types.GoogleSearch())],
                thinking_config=thinking_config(model),
            ),
        )

    try:
        # Search quota is separate from chat quota: don't put chat models in cooldown.
        response = await with_fallback(call, timeout=40, cooldown=False)
    except ApiError as exc:
        if exc.code == "gemini_quota":
            raise ApiError(
                429,
                "Live Google Search isn't available on your Gemini API plan (quota exceeded). "
                "Enable billing for your key in Google AI Studio to turn on web search and the market brief.",
                code="search_quota",
            ) from exc
        raise
    return {"text": (response.text or "").strip(), "sources": _sources(response)}


async def transcribe_audio(audio: bytes, mime_type: str, prompt: str) -> str:
    c = client()

    async def call(model: str) -> types.GenerateContentResponse:
        return await c.aio.models.generate_content(
            model=model,
            contents=[prompt, types.Part.from_bytes(data=audio, mime_type=mime_type)],
            config=types.GenerateContentConfig(
                temperature=0.0,
                max_output_tokens=8192,
                thinking_config=thinking_config(model),
            ),
        )

    response = await with_fallback(call, timeout=90)
    return (response.text or "").strip()
