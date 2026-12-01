from __future__ import annotations

import os
from typing import Callable, Iterator

import pytest
from fastapi.testclient import TestClient

ENV_VARS = [
    "GEMINI_API_KEY", "GEMINI_MODEL", "ELEVENLABS_API_KEY", "ELEVENLABS_VOICE_ID", "ELEVENLABS_MODEL_ID",
    "ELEVENLABS_OUTPUT_FORMAT", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "SESSION_SECRET", "APP_URL",
    "ALLOWED_EMAILS", "KV_REST_API_URL", "KV_REST_API_TOKEN", "UPSTASH_REDIS_REST_URL",
    "UPSTASH_REDIS_REST_TOKEN", "VERCEL", "VERCEL_ENV", "VERCEL_PROJECT_PRODUCTION_URL", "GEMINI_FALLBACK_MODELS",
    "DESKTOP_AGENT_TOKEN",
]


@pytest.fixture
def make_client(monkeypatch: pytest.MonkeyPatch, tmp_path) -> Iterator[Callable[..., TestClient]]:
    """Build a TestClient with a clean environment and a temp JSON store."""
    from app import store
    from app.config import get_settings

    def factory(**env: str) -> TestClient:
        for name in ENV_VARS:
            monkeypatch.delenv(name, raising=False)
        for name, value in env.items():
            monkeypatch.setenv(name, value)
        monkeypatch.setenv("ULTRON_DATA_FILE", str(tmp_path / "db.json"))
        get_settings.cache_clear()
        store._store = None
        store._store_sig = None
        from app import gemini
        from app.main import app

        gemini._cooldown_until.clear()

        return TestClient(app, base_url="http://localhost:3000")

    yield factory
    get_settings.cache_clear()
    store._store = None
    os.environ.pop("ULTRON_DATA_FILE", None)
