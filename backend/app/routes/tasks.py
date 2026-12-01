"""To-do and reminder endpoints."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field

from .. import tasks
from ..security import Access, require_access

router = APIRouter()


class TaskIn(BaseModel):
    title: str = Field(min_length=1, max_length=300)
    due: str | None = Field(default=None, max_length=40)


class TaskPatch(BaseModel):
    title: str | None = Field(default=None, max_length=300)
    done: bool | None = None
    due: str | None = Field(default=None, max_length=40)
    clearDue: bool = False


def _tz(request: Request) -> str | None:
    return request.headers.get("x-time-zone")


@router.get("/api/tasks")
async def list_all(access: Access = Depends(require_access)) -> dict[str, Any]:
    return {"tasks": await tasks.list_tasks()}


@router.post("/api/tasks")
async def create(body: TaskIn, request: Request, access: Access = Depends(require_access)) -> dict[str, Any]:
    return {"task": await tasks.add_task(body.title, body.due, _tz(request))}


@router.patch("/api/tasks/{task_id}")
async def patch(task_id: str, body: TaskPatch, request: Request, access: Access = Depends(require_access)) -> dict[str, Any]:
    return {
        "task": await tasks.update_task(
            task_id, title=body.title, done=body.done, due=body.due, tz=_tz(request), clear_due=body.clearDue
        )
    }


@router.delete("/api/tasks/{task_id}")
async def remove(task_id: str, access: Access = Depends(require_access)) -> dict[str, Any]:
    await tasks.delete_task(task_id)
    return {"ok": True}


@router.get("/api/tasks/due")
async def due(access: Access = Depends(require_access)) -> dict[str, Any]:
    """Reminders that are due now (each is returned to the app only once)."""
    return {"reminders": await tasks.due_reminders("app")}
