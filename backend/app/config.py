"""Runtime configuration.

All secrets are read from environment variables. Locally they come from the
repo-root `.env.local` (never committed); on Vercel they come from the
project's Environment Variables. Nothing here is ever sent to the browser.
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path

from dotenv import load_dotenv

# Used when the main model is overloaded (Gemini demand spikes happen).
DEFAULT_FALLBACK_MODELS = "gemini-3.5-flash-lite,gemini-3.1-flash-lite"

BACKEND_DIR = Path(__file__).resolve().parent.parent
REPO_ROOT = BACKEND_DIR.parent


def _load_local_env_files() -> None:
    # Vercel (and `vercel dev`) inject env vars themselves.
    if os.environ.get("VERCEL"):
        return
    for candidate in (
        REPO_ROOT / ".env.local",
        REPO_ROOT / ".env",
        BACKEND_DIR / ".env.local",
        BACKEND_DIR / ".env",
    ):
        if candidate.is_file():
            load_dotenv(candidate, override=False)


_load_local_env_files()


def _env(name: str, default: str = "") -> str:
    value = os.environ.get(name)
    if value is None:
        return default
    value = value.strip()
    return value or default


@dataclass(frozen=True)
class Settings:
    gemini_api_key: str = ""
    gemini_model: str = "gemini-3.8-flash"
    gemini_fallback_models: tuple[str, ...] = ()

    elevenlabs_api_key: str = ""
    elevenlabs_voice_id: str = ""
    elevenlabs_model_id: str = "eleven_flash_v2_5"
    elevenlabs_output_format: str = "pcm_24000"

    google_client_id: str = ""
    google_client_secret: str = ""
    session_secret: str = ""
    app_url: str = ""
    allowed_emails: frozenset[str] = field(default_factory=frozenset)

    desktop_token: str = ""
    redis_url: str = ""
    redis_token: str = ""

    is_vercel: bool = False
    vercel_env: str = ""
    production_host: str = ""

    @property
    def deployed(self) -> bool:
        """True on a real Vercel deployment (preview or production)."""
        return self.is_vercel and self.vercel_env in ("production", "preview")

    @property
    def auth_required(self) -> bool:
        """Sign-in is mandatory when deployed, or locally once ALLOWED_EMAILS is set."""
        return self.deployed or bool(self.allowed_emails)

    @property
    def google_configured(self) -> bool:
        return bool(self.google_client_id and self.google_client_secret and self.session_secret)

    @property
    def storage_kind(self) -> str:
        if self.redis_url and self.redis_token:
            return "redis"
        return "ephemeral" if self.is_vercel else "file"

    @property
    def tts_sample_rate(self) -> int:
        try:
            return int(self.elevenlabs_output_format.split("_", 1)[1])
        except (IndexError, ValueError):
            return 24000


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    output_format = _env("ELEVENLABS_OUTPUT_FORMAT", "pcm_24000")
    if not output_format.startswith("pcm_"):
        # The browser player expects raw 16-bit PCM.
        output_format = "pcm_24000"
    return Settings(
        gemini_api_key=_env("GEMINI_API_KEY"),
        gemini_model=_env("GEMINI_MODEL", "gemini-3.8-flash"),
        gemini_fallback_models=tuple(
            m.strip()
            for m in _env("GEMINI_FALLBACK_MODELS", DEFAULT_FALLBACK_MODELS).split(",")
            if m.strip()
        ),
        elevenlabs_api_key=_env("ELEVENLABS_API_KEY"),
        elevenlabs_voice_id=_env("ELEVENLABS_VOICE_ID"),
        elevenlabs_model_id=_env("ELEVENLABS_MODEL_ID", "eleven_flash_v2_5"),
        elevenlabs_output_format=output_format,
        google_client_id=_env("GOOGLE_CLIENT_ID"),
        google_client_secret=_env("GOOGLE_CLIENT_SECRET"),
        session_secret=_env("SESSION_SECRET"),
        app_url=_env("APP_URL").rstrip("/"),
        allowed_emails=frozenset(
            e.strip().lower() for e in _env("ALLOWED_EMAILS").split(",") if e.strip()
        ),
        desktop_token=_env("DESKTOP_AGENT_TOKEN"),
        redis_url=(_env("KV_REST_API_URL") or _env("UPSTASH_REDIS_REST_URL")).rstrip("/"),
        redis_token=_env("KV_REST_API_TOKEN") or _env("UPSTASH_REDIS_REST_TOKEN"),
        is_vercel=_env("VERCEL") == "1",
        vercel_env=_env("VERCEL_ENV"),
        production_host=_env("VERCEL_PROJECT_PRODUCTION_URL"),
    )
