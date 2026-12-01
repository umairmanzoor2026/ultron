"""Google OAuth 2.0 (authorization code + PKCE) with incremental scopes.

Sign-in asks only for READ-ONLY scopes. Write access (creating calendar
events, posting YouTube replies) is requested later, only when you first use
that feature.
"""

from __future__ import annotations

import base64
import hashlib
import secrets
import time
from typing import Any
from urllib.parse import urlencode

from fastapi import Request

from .config import get_settings
from .errors import ApiError, google_not_connected, needs_permission
from .http import http
from .session import load_session, save_session

AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN_URL = "https://oauth2.googleapis.com/token"
USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo"
REVOKE_URL = "https://oauth2.googleapis.com/revoke"

SCOPE_CAL_READ = "https://www.googleapis.com/auth/calendar.events.readonly"
SCOPE_CAL_WRITE = "https://www.googleapis.com/auth/calendar.events"
SCOPE_YT_READ = "https://www.googleapis.com/auth/youtube.readonly"
SCOPE_YT_WRITE = "https://www.googleapis.com/auth/youtube.force-ssl"
SCOPE_GMAIL_READ = "https://www.googleapis.com/auth/gmail.readonly"
SCOPE_GMAIL_COMPOSE = "https://www.googleapis.com/auth/gmail.compose"
_GMAIL_FULL = {"https://www.googleapis.com/auth/gmail.modify", "https://mail.google.com/"}

BASE_SCOPES = ["openid", "email", "profile", SCOPE_CAL_READ, SCOPE_YT_READ]

PERMISSIONS: dict[str, dict[str, Any]] = {
    "calendar_read": {
        "scopes": {SCOPE_CAL_READ, SCOPE_CAL_WRITE, "https://www.googleapis.com/auth/calendar",
                   "https://www.googleapis.com/auth/calendar.readonly"},
        "request": SCOPE_CAL_READ,
        "label": "read your calendar",
    },
    "calendar_write": {
        "scopes": {SCOPE_CAL_WRITE, "https://www.googleapis.com/auth/calendar"},
        "request": SCOPE_CAL_WRITE,
        "label": "add events to your calendar",
    },
    "youtube_read": {
        "scopes": {SCOPE_YT_READ, SCOPE_YT_WRITE, "https://www.googleapis.com/auth/youtube"},
        "request": SCOPE_YT_READ,
        "label": "read your YouTube channel",
    },
    "youtube_write": {
        "scopes": {SCOPE_YT_WRITE, "https://www.googleapis.com/auth/youtube"},
        "request": SCOPE_YT_WRITE,
        "label": "post replies on your YouTube channel",
    },
    "gmail_read": {
        "scopes": {SCOPE_GMAIL_READ, *_GMAIL_FULL},
        "request": SCOPE_GMAIL_READ,
        "label": "read your Gmail",
    },
    "gmail_compose": {
        "scopes": {SCOPE_GMAIL_COMPOSE, *_GMAIL_FULL},
        "request": SCOPE_GMAIL_COMPOSE,
        "label": "write Gmail drafts (never send)",
    },
}


def has_permission(session: dict[str, Any] | None, permission: str) -> bool:
    if not session:
        return False
    granted = set(session.get("scopes") or [])
    return bool(granted & PERMISSIONS[permission]["scopes"])


def permission_flags(session: dict[str, Any] | None) -> dict[str, bool]:
    return {
        "calendarRead": has_permission(session, "calendar_read"),
        "calendarWrite": has_permission(session, "calendar_write"),
        "youtubeRead": has_permission(session, "youtube_read"),
        "youtubeWrite": has_permission(session, "youtube_write"),
        "gmailRead": has_permission(session, "gmail_read"),
        "gmailCompose": has_permission(session, "gmail_compose"),
    }


def app_origin(request: Request) -> str:
    settings = get_settings()
    if settings.app_url:
        return settings.app_url
    if settings.vercel_env == "production" and settings.production_host:
        return f"https://{settings.production_host}"
    host = request.headers.get("x-forwarded-host") or request.headers.get("host") or request.url.netloc
    proto = request.headers.get("x-forwarded-proto") or request.url.scheme
    return f"{proto}://{host.split(',')[0].strip()}"


def redirect_uri(request: Request) -> str:
    return f"{app_origin(request)}/api/auth/callback"


def pkce_pair() -> tuple[str, str]:
    verifier = secrets.token_urlsafe(64)[:96]
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    return verifier, challenge


def build_auth_url(request: Request, *, state: str, challenge: str, extra_scopes: list[str], login_hint: str | None) -> str:
    settings = get_settings()
    scopes = list(dict.fromkeys(BASE_SCOPES + extra_scopes))
    params = {
        "client_id": settings.google_client_id,
        "redirect_uri": redirect_uri(request),
        "response_type": "code",
        "scope": " ".join(scopes),
        "access_type": "offline",
        "include_granted_scopes": "true",
        "prompt": "consent",
        "state": state,
        "code_challenge": challenge,
        "code_challenge_method": "S256",
    }
    if login_hint:
        params["login_hint"] = login_hint
    return f"{AUTH_URL}?{urlencode(params)}"


async def exchange_code(request: Request, code: str, verifier: str) -> dict[str, Any]:
    settings = get_settings()
    res = await http().post(
        TOKEN_URL,
        data={
            "code": code,
            "client_id": settings.google_client_id,
            "client_secret": settings.google_client_secret,
            "redirect_uri": redirect_uri(request),
            "grant_type": "authorization_code",
            "code_verifier": verifier,
        },
    )
    data = res.json() if res.content else {}
    if res.status_code != 200 or "access_token" not in data:
        raise ApiError(400, f"Google sign-in failed: {data.get('error_description') or data.get('error') or res.status_code}", code="oauth_failed")
    return data


async def fetch_userinfo(access_token: str) -> dict[str, Any]:
    res = await http().get(USERINFO_URL, headers={"Authorization": f"Bearer {access_token}"})
    if res.status_code != 200:
        raise ApiError(400, "Couldn't read your Google profile.", code="oauth_failed")
    return res.json()


async def _refresh(session: dict[str, Any]) -> dict[str, Any]:
    settings = get_settings()
    refresh_token = session.get("refresh_token")
    if not refresh_token:
        raise ApiError(401, "Google session expired. Reconnect Google, Boss.", code="google_reauth")
    res = await http().post(
        TOKEN_URL,
        data={
            "client_id": settings.google_client_id,
            "client_secret": settings.google_client_secret,
            "refresh_token": refresh_token,
            "grant_type": "refresh_token",
        },
    )
    data = res.json() if res.content else {}
    if res.status_code != 200 or "access_token" not in data:
        # invalid_grant: revoked, or a 7-day "Testing" mode refresh token expired.
        raise ApiError(401, "Google access expired or was revoked. Reconnect Google, Boss.", code="google_reauth")
    updated = {
        **session,
        "access_token": data["access_token"],
        "expires_at": int(time.time()) + int(data.get("expires_in", 3600)),
    }
    if data.get("scope"):
        updated["scopes"] = sorted(set(data["scope"].split()))
    if data.get("refresh_token"):
        updated["refresh_token"] = data["refresh_token"]
    return updated


async def google_token(request: Request, permission: str | None = None, *, persist: bool = True) -> str:
    """Return a valid Google access token, refreshing it if needed.

    Call this BEFORE starting a streaming response so a refreshed token can be
    saved back into the session cookie.
    """
    if not get_settings().google_configured:
        raise ApiError(
            503,
            "Google isn't configured. Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and SESSION_SECRET.",
            code="google_not_configured",
        )
    session = load_session(request)
    if not session or not (session.get("access_token") or session.get("refresh_token")):
        raise google_not_connected()
    if permission and not has_permission(session, permission):
        raise needs_permission(permission, PERMISSIONS[permission]["label"])
    if int(session.get("expires_at", 0)) - 90 <= int(time.time()):
        session = await _refresh(session)
        if persist:
            save_session(request, session)
        else:
            request.state.session = session
    return session["access_token"]


async def revoke(token: str) -> None:
    try:
        await http().post(REVOKE_URL, data={"token": token})
    except Exception:
        pass
