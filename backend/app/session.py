"""Encrypted, HttpOnly cookie sessions (AES-256-GCM).

The Google tokens live only inside this encrypted cookie: the browser can't
read them (HttpOnly) and can't decrypt or forge them (SESSION_SECRET never
leaves the server).
"""

from __future__ import annotations

import base64
import hashlib
import json
import os
import time
from typing import Any

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from starlette.requests import Request
from starlette.responses import Response
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from .config import get_settings

SESSION_COOKIE = "ultron_session"
OAUTH_COOKIE = "ultron_oauth"
SESSION_MAX_AGE = 60 * 60 * 24 * 180  # 180 days
_AAD = b"ultron-cookie-v1"


def _key(secret: str) -> bytes:
    return hashlib.sha256(f"ultron-session:{secret}".encode()).digest()


def seal(data: dict[str, Any], secret: str) -> str:
    nonce = os.urandom(12)
    payload = json.dumps(data, separators=(",", ":")).encode()
    ciphertext = AESGCM(_key(secret)).encrypt(nonce, payload, _AAD)
    return base64.urlsafe_b64encode(nonce + ciphertext).decode().rstrip("=")


def unseal(token: str, secret: str) -> dict[str, Any] | None:
    if not token or not secret:
        return None
    try:
        raw = base64.urlsafe_b64decode(token + "=" * (-len(token) % 4))
        plaintext = AESGCM(_key(secret)).decrypt(raw[:12], raw[12:], _AAD)
        data = json.loads(plaintext)
        return data if isinstance(data, dict) else None
    except Exception:
        return None


def _secure_cookies(request: Request) -> bool:
    settings = get_settings()
    if settings.deployed or settings.app_url.startswith("https://"):
        return True
    proto = request.headers.get("x-forwarded-proto") or request.url.scheme
    return proto == "https"


def cookie_header(
    request: Request, name: str, value: str, *, max_age: int, path: str = "/"
) -> str:
    response = Response()
    if max_age <= 0:
        response.delete_cookie(
            name, path=path, secure=_secure_cookies(request), httponly=True, samesite="lax"
        )
    else:
        response.set_cookie(
            name,
            value,
            max_age=max_age,
            path=path,
            secure=_secure_cookies(request),
            httponly=True,
            samesite="lax",
        )
    for key, header_value in response.raw_headers:
        if key == b"set-cookie":
            return header_value.decode("latin-1")
    raise RuntimeError("cookie header was not generated")


def queue_cookie(request: Request, header_value: str) -> None:
    """Attach a Set-Cookie header to whatever response this request produces."""
    pending: list[str] = getattr(request.state, "pending_cookies", None) or []
    pending.append(header_value)
    request.state.pending_cookies = pending


class PendingCookieMiddleware:
    """Pure ASGI middleware that adds queued Set-Cookie headers.

    Works for streaming responses too, because headers are injected into the
    `http.response.start` message before any body bytes are sent.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        state = scope.setdefault("state", {})

        async def send_with_cookies(message: Message) -> None:
            if message["type"] == "http.response.start":
                pending = state.get("pending_cookies") or []
                if pending:
                    headers = list(message.get("headers", []))
                    headers.extend((b"set-cookie", c.encode("latin-1")) for c in pending)
                    message["headers"] = headers
                    state["pending_cookies"] = []
            await send(message)

        await self.app(scope, receive, send_with_cookies)


# ---- session helpers -------------------------------------------------------


def load_session(request: Request) -> dict[str, Any] | None:
    cached = getattr(request.state, "session_loaded", False)
    if cached:
        return request.state.session
    settings = get_settings()
    data = unseal(request.cookies.get(SESSION_COOKIE, ""), settings.session_secret)
    if data and not data.get("email"):
        data = None
    request.state.session = data
    request.state.session_loaded = True
    return data


def save_session(request: Request, data: dict[str, Any]) -> None:
    settings = get_settings()
    data = {**data, "updated_at": int(time.time())}
    request.state.session = data
    request.state.session_loaded = True
    queue_cookie(
        request,
        cookie_header(
            request, SESSION_COOKIE, seal(data, settings.session_secret), max_age=SESSION_MAX_AGE
        ),
    )


def clear_session(request: Request) -> None:
    request.state.session = None
    request.state.session_loaded = True
    queue_cookie(request, cookie_header(request, SESSION_COOKIE, "", max_age=0))
