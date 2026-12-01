"""Health, setup status, current user and settings."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field

from .. import prayer
from ..config import get_settings
from ..google_auth import permission_flags
from ..security import Access, is_email_allowed, require_access
from ..session import load_session
from ..user_settings import get_user_settings, update_user_settings

router = APIRouter()


class SettingsIn(BaseModel):
    watchlist: list[str] | None = Field(default=None, max_length=25)
    prayerCity: str | None = Field(default=None, max_length=60)
    prayerCountry: str | None = Field(default=None, max_length=60)
    prayerMethod: str | None = Field(default=None, max_length=4)
    asrSchool: str | None = Field(default=None, max_length=10)


@router.get("/api/health")
async def health() -> dict[str, Any]:
    return {"ok": True, "service": "ultron-backend"}


@router.get("/api/status")
async def status() -> dict[str, Any]:
    """Which services are configured (booleans only — never values)."""
    s = get_settings()
    return {
        "gemini": bool(s.gemini_api_key),
        "model": s.gemini_model,
        "elevenlabs": bool(s.elevenlabs_api_key and s.elevenlabs_voice_id),
        "ttsModel": s.elevenlabs_model_id,
        "googleOAuth": bool(s.google_client_id and s.google_client_secret),
        "sessionSecret": bool(s.session_secret),
        "storage": s.storage_kind,
        "authRequired": s.auth_required,
        "allowlist": bool(s.allowed_emails),
        "deployed": s.deployed,
    }


@router.get("/api/me")
async def me(request: Request) -> dict[str, Any]:
    s = get_settings()
    session = load_session(request)
    user = None
    if session:
        user = {"email": session.get("email"), "name": session.get("name"), "picture": session.get("picture")}
    allowed = (not s.auth_required) or (bool(session) and is_email_allowed((session or {}).get("email")) and not (s.deployed and not s.allowed_emails))
    return {
        "authRequired": s.auth_required,
        "googleConfigured": s.google_configured,
        "authenticated": bool(session),
        "allowed": allowed,
        "user": user,
        "permissions": permission_flags(session),
    }


@router.get("/api/settings")
async def read_settings(access: Access = Depends(require_access)) -> dict[str, Any]:
    return await get_user_settings()


@router.put("/api/settings")
async def write_settings(body: SettingsIn, access: Access = Depends(require_access)) -> dict[str, Any]:
    return await update_user_settings(body.model_dump(exclude_none=True))


@router.get("/api/prayer")
async def prayer_times(access: Access = Depends(require_access)) -> dict[str, Any]:
    """Today's namaz times for the saved city, the next prayer and the Hijri date."""
    saved = await get_user_settings()
    if not saved.get("prayerCity"):
        return {"configured": False}
    return {"configured": True, **(await prayer.prayer_today(saved))}


@router.get("/api/prayer/methods")
async def prayer_methods() -> dict[str, Any]:
    return {"methods": prayer.METHODS}
