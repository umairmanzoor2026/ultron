"""Authorized calls to Google REST APIs (Calendar, YouTube)."""

from __future__ import annotations

from typing import Any

from .errors import ApiError
from .http import http


def _error_message(res: Any) -> tuple[str, str]:
    try:
        err = res.json().get("error", {})
    except ValueError:
        err = {}
    reason = ""
    if isinstance(err, dict):
        details = err.get("errors") or []
        if details and isinstance(details, list):
            reason = details[0].get("reason", "")
        return (err.get("message") or str(res.status_code)), reason
    return str(err or res.status_code), reason


async def google_request(
    method: str,
    url: str,
    token: str,
    *,
    params: Any = None,
    json: Any = None,
    service: str = "Google",
) -> Any:
    try:
        res = await http().request(
            method, url, params=params, json=json, headers={"Authorization": f"Bearer {token}"}
        )
    except Exception as exc:
        raise ApiError(502, f"{service} is unreachable right now.", code="google_unreachable") from exc

    if res.status_code in (200, 201):
        return res.json() if res.content else {}
    if res.status_code == 204:
        return {}

    message, reason = _error_message(res)
    if res.status_code == 401:
        raise ApiError(401, "Google access expired. Reconnect Google, Boss.", code="google_reauth")
    if res.status_code == 403:
        if reason in ("quotaExceeded", "dailyLimitExceeded", "rateLimitExceeded", "userRateLimitExceeded"):
            raise ApiError(429, f"{service} quota exceeded for today.", code="google_quota")
        if reason in ("accessNotConfigured", "SERVICE_DISABLED") or "has not been used" in message or "disabled" in message:
            raise ApiError(
                503,
                f"The {service} API is not enabled in your Google Cloud project. Enable it, then try again.",
                code="google_api_disabled",
            )
        if reason in ("insufficientPermissions", "ACCESS_TOKEN_SCOPE_INSUFFICIENT") or "insufficient" in message.lower():
            raise ApiError(403, f"Ultron needs more {service} permissions. Reconnect Google.", code="google_scope")
        raise ApiError(403, f"{service} refused the request: {message}", code="google_forbidden")
    if res.status_code == 404:
        raise ApiError(404, f"{service}: not found.", code="google_not_found")
    raise ApiError(502, f"{service} error: {message}", code="google_error")
