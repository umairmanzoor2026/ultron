"""Memory CRUD + automatic extraction."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from .. import memory
from ..config import get_settings
from ..security import Access, require_access
from ..timeutil import now_in

router = APIRouter()


class MemoryIn(BaseModel):
    category: str = "other"
    content: str = Field(min_length=1, max_length=600)


class MemoryPatch(BaseModel):
    category: str | None = None
    content: str | None = Field(default=None, max_length=600)


class ExtractIn(BaseModel):
    user: str = Field(max_length=8000)
    assistant: str = Field(default="", max_length=8000)
    timeZone: str | None = None


@router.get("/api/memory")
async def list_memory(access: Access = Depends(require_access)) -> dict[str, Any]:
    return {"memories": await memory.list_memories(), "storage": get_settings().storage_kind}


@router.post("/api/memory")
async def create_memory(body: MemoryIn, access: Access = Depends(require_access)) -> dict[str, Any]:
    return {"memory": await memory.add_memory(body.category, body.content, source="manual")}


@router.patch("/api/memory/{mem_id}")
async def patch_memory(mem_id: str, body: MemoryPatch, access: Access = Depends(require_access)) -> dict[str, Any]:
    return {"memory": await memory.update_memory(mem_id, content=body.content, category=body.category)}


@router.delete("/api/memory/{mem_id}")
async def remove_memory(mem_id: str, access: Access = Depends(require_access)) -> dict[str, Any]:
    await memory.delete_memory(mem_id)
    return {"ok": True}


@router.post("/api/memory/extract")
async def extract(body: ExtractIn, access: Access = Depends(require_access)) -> dict[str, Any]:
    today = now_in(body.timeZone).strftime("%A, %d %B %Y")
    return await memory.extract_and_apply(body.user, body.assistant, today)
