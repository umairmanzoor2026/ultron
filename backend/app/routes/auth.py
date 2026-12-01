"""Google sign-in, incremental permission upgrades, and sign-out."""

from __future__ import annotations

import secrets
import time
from typing import Any
from urllib.parse import urlencode, urlsplit

from fastapi import APIRouter, Request
from fastapi.responses import RedirectResponse
from pydantic import BaseModel

from ..config import get_settings
from ..errors import ApiError
from ..google_auth import PERMISSIONS, build_auth_url, exchange_code, fetch_userinfo, pkce_pair, revoke
from ..security import is_email_allowed
from ..session import OAUTH_COOKIE, clear_session, cookie_header, load_session, queue_cookie, save_session, seal, unseal

router = APIRouter()


def safe_return(path: str | None) -> str:
    """Only allow same-site relative paths (prevents open redirects)."""
    if not path or not path.startswith("/") or path.startswith("//") or "\\" in path:
        return "/"
    parts = urlsplit(path)
    if parts.scheme or parts.netloc:
        return "/"
    return path


def with_params(path: str, **params: str) -> str:
    joiner = "&" if "?" in path else "?"
    return f"{path}{joiner}{urlencode(params)}"


@router.get("/api/auth/google")
async def google_login(request: Request, perm: str | None = None, returnTo: str | None = None) -> RedirectResponse:
    settings = get_settings()
    return_to = safe_return(returnTo)
    if not settings.google_configured:
        return RedirectResponse(with_params("/settings", google="not_configured"), status_code=302)
    extra: list[str] = []
    if perm:
        if perm not in PERMISSIONS:
            return RedirectResponse(with_params(return_to, google="error"), status_code=302)
        extra.append(PERMISSIONS[perm]["request"])

    state = secrets.token_urlsafe(24)
    verifier, challenge = pkce_pair()
    stash = {"state": state, "verifier": verifier, "returnTo": return_to, "perm": perm or "", "ts": int(time.time())}
    session = load_session(request)
    url = build_auth_url(
        request,
        state=state,
        challenge=challenge,
        extra_scopes=extra,
        login_hint=(session or {}).get("email"),
    )
    queue_cookie(
        request,
        cookie_header(request, OAUTH_COOKIE, seal(stash, settings.session_secret), max_age=600, path="/api/auth"),
    )
    return RedirectResponse(url, status_code=302)


@router.get("/api/auth/callback")
async def google_callback(
    request: Request, code: str | None = None, state: str | None = None, error: str | None = None
) -> RedirectResponse:
    settings = get_settings()
    stash = unseal(request.cookies.get(OAUTH_COOKIE, ""), settings.session_secret)
    queue_cookie(request, cookie_header(request, OAUTH_COOKIE, "", max_age=0, path="/api/auth"))
    return_to = safe_return((stash or {}).get("returnTo"))

    def back(status: str, **extra: str) -> RedirectResponse:
        return RedirectResponse(with_params(return_to, google=status, **extra), status_code=302)

    if error:
        return back("denied" if error == "access_denied" else "error")
    if (
        not stash
        or not state
        or not secrets.compare_digest(str(stash.get("state", "")), state)
        or time.time() - int(stash.get("ts", 0)) > 900
    ):
        return back("expired")
    if not code:
        return back("error")

    try:
        tokens = await exchange_code(request, code, stash["verifier"])
        profile = await fetch_userinfo(tokens["access_token"])
    except ApiError:
        return back("error")

    email = str(profile.get("email") or "").lower()
    if not email or profile.get("email_verified") is False:
        return back("error")
    if not is_email_allowed(email):
        await revoke(tokens["access_token"])
        return back("not_allowed")

    previous = load_session(request) or {}
    same_user = previous.get("email") == email
    session: dict[str, Any] = {
        "v": 1,
        "email": email,
        "name": profile.get("name") or email.split("@")[0],
        "picture": profile.get("picture"),
        "access_token": tokens["access_token"],
        "expires_at": int(time.time()) + int(tokens.get("expires_in", 3600)),
        "refresh_token": tokens.get("refresh_token") or (previous.get("refresh_token") if same_user else None),
        "scopes": sorted(set(str(tokens.get("scope", "")).split())),
    }
    save_session(request, session)
    perm = str(stash.get("perm") or "")
    return back("granted", perm=perm) if perm else back("connected")


class LogoutIn(BaseModel):
    revoke: bool = False


@router.post("/api/auth/logout")
async def logout(request: Request, body: LogoutIn | None = None) -> dict[str, Any]:
    session = load_session(request)
    if body and body.revoke and session:
        token = session.get("refresh_token") or session.get("access_token")
        if token:
            await revoke(token)
    clear_session(request)
    return {"ok": True}
