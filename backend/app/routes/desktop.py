"""Endpoints for the Ultron Desktop helper (token-protected) and the app."""

from __future__ import annotations

import secrets
from typing import Any

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field

from .. import desktop, tasks
from ..config import get_settings
from ..errors import ApiError
from ..security import Access, require_access

router = APIRouter()


def require_helper(request: Request) -> None:
    token = get_settings().desktop_token
    if not token:
        raise ApiError(503, "Set DESKTOP_AGENT_TOKEN in .env.local to use Ultron Desktop.", code="desktop_not_configured")
    sent = request.headers.get("authorization", "").removeprefix("Bearer ").strip()
    if not secrets.compare_digest(sent, token):
        raise ApiError(401, "Wrong desktop helper token.", code="desktop_auth")


class ResultIn(BaseModel):
    ok: bool
    message: str | None = Field(default=None, max_length=2000)
    image: str | None = Field(default=None, max_length=6_000_000)


class ApproveIn(BaseModel):
    action: str
    args: dict[str, Any] = {}


@router.get("/api/desktop/next")
async def helper_next(_: None = Depends(require_helper)) -> dict[str, Any]:
    await desktop.mark_seen()
    for reminder in await tasks.due_reminders("desktop"):
        # Due reminders become Mac notifications, even when the app is closed.
        return {"task": {"id": f"rem-{reminder['id']}", "action": "notify", "text": f"Reminder: {reminder['title']}"}}
    return {"task": await desktop.next_task()}


@router.post("/api/desktop/result/{task_id}")
async def helper_result(task_id: str, body: ResultIn, _: None = Depends(require_helper)) -> dict[str, Any]:
    await desktop.mark_seen()
    await desktop.save_result(task_id[:32], body.model_dump(exclude_none=True))
    return {"ok": True}


@router.get("/api/desktop/status")
async def status(access: Access = Depends(require_access)) -> dict[str, Any]:
    return {
        "configured": bool(get_settings().desktop_token),
        "online": await desktop.is_online(),
        "lastSeen": await desktop.last_seen(),
    }


@router.post("/api/desktop/approve")
async def approve(body: ApproveIn, access: Access = Depends(require_access)) -> dict[str, Any]:
    """Boss tapped Approve on a typing/keys card in the app."""
    task = desktop.validate(body.action, body.args)
    result = await desktop.run(task)
    return {"ok": bool(result.get("ok")), "message": result.get("message") or desktop.describe(task)}
