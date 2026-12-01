"""Access gate: keeps your API keys from being used by anyone but you."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from fastapi import Request

from .config import get_settings
from .errors import ApiError
from .session import load_session


@dataclass
class Access:
    session: dict[str, Any] | None

    @property
    def email(self) -> str | None:
        return (self.session or {}).get("email")


def is_email_allowed(email: str | None) -> bool:
    settings = get_settings()
    if not email:
        return False
    if settings.allowed_emails:
        return email.lower() in settings.allowed_emails
    # No allow-list: only acceptable for local development.
    return not settings.deployed


async def require_access(request: Request) -> Access:
    """FastAPI dependency used by every endpoint that costs money or reads data.

    - Local dev without ALLOWED_EMAILS: open (so you can try Ultron before
      setting up Google OAuth).
    - Deployed on Vercel, or ALLOWED_EMAILS set: you must be signed in with an
      allowed Google account.
    """
    settings = get_settings()
    session = load_session(request)
    if not settings.auth_required:
        return Access(session=session)

    if not settings.google_configured:
        raise ApiError(
            503,
            "Sign-in isn't configured. Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and SESSION_SECRET.",
            code="auth_not_configured",
        )
    if not session:
        raise ApiError(401, "Sign in with Google to wake Ultron.", code="auth_required")
    if settings.deployed and not settings.allowed_emails:
        raise ApiError(
            403,
            "Locked: set ALLOWED_EMAILS to your Google email in Vercel → Settings → Environment Variables, then redeploy.",
            code="allowlist_missing",
        )
    if not is_email_allowed(session.get("email")):
        raise ApiError(403, "This Google account isn't allowed to use this Ultron.", code="forbidden")
    return Access(session=session)
