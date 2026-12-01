from __future__ import annotations

from typing import Any


class ApiError(Exception):
    """An error with a friendly message that is safe to show in the UI."""

    def __init__(self, status: int, message: str, code: str = "error", **extra: Any) -> None:
        super().__init__(message)
        self.status = status
        self.message = message
        self.code = code
        self.extra = extra

    def to_dict(self) -> dict[str, Any]:
        return {"error": self.message, "code": self.code, **self.extra}


def not_configured(what: str, env_vars: str) -> ApiError:
    return ApiError(
        503,
        f"{what} isn't configured yet. Add {env_vars} to .env.local (or Vercel env vars).",
        code="not_configured",
    )


def google_not_connected() -> ApiError:
    return ApiError(
        401,
        "Google isn't connected yet, Boss. Tap “Connect Google” first.",
        code="google_not_connected",
    )


def needs_permission(permission: str, label: str) -> ApiError:
    return ApiError(
        403,
        f"I need permission to {label}. Tap “Grant access” to allow it.",
        code="needs_permission",
        permission=permission,
    )
