"""To-dos and reminders.

Reminders are delivered two ways, so you get them even when the app is closed:
  • the open ULTRON app (spoken + on screen), via /api/tasks/due
  • your Mac, as a notification, through the Ultron Desktop helper
"""

from __future__ import annotations

import json
import secrets
import time
from datetime import datetime, timezone
from typing import Any

from .errors import ApiError
from .store import get_store
from .timeutil import safe_tz

KEY = "tasks"


def _now_ms() -> int:
    return int(time.time() * 1000)


def parse_due(value: str | None, tz: str | None) -> str | None:
    """'2026-12-02T16:00' in Boss's timezone (or ISO with offset) -> UTC ISO."""
    if not value:
        return None
    raw = value.strip().replace(" ", "T")
    try:
        dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
    except ValueError as exc:
        raise ApiError(400, "I couldn't understand that reminder time.", code="invalid_due") from exc
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=safe_tz(tz))
    return dt.astimezone(timezone.utc).isoformat()


def _clean(item: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": str(item["id"]),
        "title": str(item.get("title", ""))[:300],
        "due": item.get("due"),
        "done": bool(item.get("done")),
        "createdAt": int(item.get("createdAt") or _now_ms()),
        "notifiedApp": bool(item.get("notifiedApp")),
        "notifiedDesktop": bool(item.get("notifiedDesktop")),
    }


async def list_tasks(include_done: bool = True) -> list[dict[str, Any]]:
    raw = await get_store().hgetall(KEY)
    items = []
    for value in raw.values():
        try:
            items.append(_clean(json.loads(value)))
        except (ValueError, KeyError):
            continue
    if not include_done:
        items = [t for t in items if not t["done"]]
    return sorted(items, key=lambda t: (t["done"], t["due"] or "9999", -t["createdAt"]))


async def _save(task: dict[str, Any]) -> dict[str, Any]:
    await get_store().hset(KEY, task["id"], json.dumps(task, ensure_ascii=False))
    return task


async def add_task(title: str, due: str | None = None, tz: str | None = None) -> dict[str, Any]:
    title = (title or "").strip()
    if not title:
        raise ApiError(400, "The to-do needs a title.", code="invalid")
    return await _save(_clean({"id": secrets.token_hex(5), "title": title, "due": parse_due(due, tz), "done": False}))


async def update_task(task_id: str, *, title: str | None = None, done: bool | None = None, due: str | None = None, tz: str | None = None, clear_due: bool = False) -> dict[str, Any]:
    raw = (await get_store().hgetall(KEY)).get(task_id)
    if not raw:
        raise ApiError(404, "That to-do doesn't exist anymore.", code="not_found")
    task = _clean(json.loads(raw))
    if title is not None and title.strip():
        task["title"] = title.strip()[:300]
    if done is not None:
        task["done"] = done
    if clear_due:
        task["due"] = None
    elif due:
        task.update({"due": parse_due(due, tz), "notifiedApp": False, "notifiedDesktop": False})
    return await _save(task)


async def delete_task(task_id: str) -> None:
    await get_store().hdel(KEY, task_id)


async def find_task(query: str) -> dict[str, Any] | None:
    q = (query or "").strip().lower()
    open_tasks = await list_tasks(include_done=False)
    for t in open_tasks:
        if t["id"] == q:
            return t
    words = [w for w in q.split() if len(w) > 2]
    best, score = None, 0
    for t in open_tasks:
        title = t["title"].lower()
        s = sum(1 for w in words if w in title) + (3 if q and q in title else 0)
        if s > score:
            best, score = t, s
    return best


async def due_reminders(channel: str) -> list[dict[str, Any]]:
    """Open reminders whose time has come, not yet delivered on this channel."""
    flag = "notifiedApp" if channel == "app" else "notifiedDesktop"
    now = datetime.now(timezone.utc)

    def is_due(t: dict[str, Any]) -> bool:
        try:
            return bool(t["due"]) and datetime.fromisoformat(t["due"]) <= now
        except ValueError:
            return False

    due = [t for t in await list_tasks(include_done=False) if is_due(t) and not t[flag]]
    for t in due:
        t[flag] = True
        await _save(t)
    return due
