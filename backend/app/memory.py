"""Long-term memory: storage, relevance ranking and automatic extraction."""

from __future__ import annotations

import json
import re
import secrets
import time
from typing import Any

from . import gemini
from .errors import ApiError
from .prompts import MEMORY_CATEGORIES, MEMORY_EXTRACT_SCHEMA, MEMORY_EXTRACT_SYSTEM
from .store import get_store

KEY = "memories"
MAX_CONTENT = 600
CATEGORY_ORDER = {c: i for i, c in enumerate(MEMORY_CATEGORIES)}

STOPWORDS = set(
    """a an the and or but if of to in on at for with from by as is are was were be been being am do does did
    have has had i me my we our you your he she it they them this that these those what which who whom how
    when where why can could should would will shall may might must not no yes so than then there here just
    about into over also very too please tell know want need get got let lets ultron boss okay ok hey hi
    hai hain ho tha thi the ka ki ke ko se me mein mai main mera meri mere tum tera teri aap apna apni kya
    kyu kyun kaise kab kahan kaun koi kuch bhi aur ya par pe na nahi nahin haan ji toh to bhai yaar karo kar
    karna karde kardo raha rahi rahe hoga hogi diya liya wala wali wale ab abhi bas sab""".split()
)

SYNONYMS = {
    "mom": "mother", "mummy": "mother", "mum": "mother", "ammi": "mother", "maa": "mother", "mama": "mother",
    "dad": "father", "papa": "father", "abbu": "father", "pita": "father",
    "bhaiya": "brother", "bro": "brother", "behen": "sister", "behan": "sister", "didi": "sister",
    "biwi": "wife", "patni": "wife", "pati": "husband", "dost": "friend", "yaar": "friend",
    "janamdin": "birthday", "bday": "birthday", "kaam": "work", "naukri": "job", "paisa": "money",
    "shaadi": "wedding", "ghar": "home", "khana": "food", "gym": "fitness", "workout": "fitness",
    "vids": "video", "videos": "video", "yt": "youtube", "channel": "youtube", "stocks": "stock",
    "shares": "stock", "share": "stock", "meetings": "meeting", "tasks": "task", "todo": "task",
}

TASKY = {"task", "todo", "remind", "reminder", "pending", "deadline", "due", "plan", "karna", "work"}


def _now() -> int:
    return int(time.time() * 1000)


def _tokens(text: str) -> set[str]:
    words = re.findall(r"[\w']+", (text or "").lower())
    out: set[str] = set()
    for w in words:
        w = w.strip("'")
        if len(w) < 2 or w in STOPWORDS:
            continue
        w = SYNONYMS.get(w, w)
        if len(w) > 4 and w.endswith("s") and not w.endswith("ss"):
            w = w[:-1]
        out.add(w)
    return out


def _clean(mem: dict[str, Any]) -> dict[str, Any]:
    category = mem.get("category") if mem.get("category") in CATEGORY_ORDER else "other"
    return {
        "id": str(mem.get("id")),
        "category": category,
        "content": str(mem.get("content", ""))[:MAX_CONTENT],
        "source": mem.get("source", "chat"),
        "createdAt": int(mem.get("createdAt") or _now()),
        "updatedAt": int(mem.get("updatedAt") or mem.get("createdAt") or _now()),
    }


def sort_memories(memories: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return sorted(memories, key=lambda m: (CATEGORY_ORDER.get(m["category"], 99), -m["updatedAt"]))


async def list_memories() -> list[dict[str, Any]]:
    raw = await get_store().hgetall(KEY)
    items: list[dict[str, Any]] = []
    for value in raw.values():
        try:
            items.append(_clean(json.loads(value)))
        except (TypeError, ValueError):
            continue
    return sort_memories(items)


def _validate(category: str | None, content: str | None) -> tuple[str, str]:
    content = (content or "").strip()
    if not content:
        raise ApiError(400, "Memory text can't be empty.", code="invalid")
    if category not in CATEGORY_ORDER:
        category = "other"
    return category, content[:MAX_CONTENT]


async def add_memory(category: str | None, content: str, source: str = "manual") -> dict[str, Any]:
    category, content = _validate(category, content)
    now = _now()
    mem = {
        "id": secrets.token_hex(5),
        "category": category,
        "content": content,
        "source": source,
        "createdAt": now,
        "updatedAt": now,
    }
    await get_store().hset(KEY, mem["id"], json.dumps(mem, ensure_ascii=False))
    return mem


async def update_memory(mem_id: str, *, content: str | None = None, category: str | None = None) -> dict[str, Any]:
    raw = await get_store().hgetall(KEY)
    if mem_id not in raw:
        raise ApiError(404, "That memory doesn't exist anymore.", code="not_found")
    mem = _clean(json.loads(raw[mem_id]))
    new_category, new_content = _validate(category or mem["category"], content if content is not None else mem["content"])
    mem.update({"category": new_category, "content": new_content, "updatedAt": _now()})
    await get_store().hset(KEY, mem_id, json.dumps(mem, ensure_ascii=False))
    return mem


async def delete_memory(mem_id: str) -> None:
    await get_store().hdel(KEY, mem_id)


def select_relevant(memories: list[dict[str, Any]], query: str, limit: int = 30) -> list[dict[str, Any]]:
    """Pick the memories worth sending with this request (fast keyword ranking)."""
    if len(memories) <= limit:
        return memories
    q = _tokens(query)
    tasky = bool(q & TASKY)
    newest = max(m["updatedAt"] for m in memories) or 1
    oldest = min(m["updatedAt"] for m in memories)
    span = max(newest - oldest, 1)

    def score(m: dict[str, Any]) -> float:
        tokens = _tokens(m["content"])
        overlap = len(q & tokens)
        # partial matches: "meet" ~ "meeting"
        partial = sum(1 for a in q for b in tokens if a != b and len(a) >= 4 and (a in b or b in a))
        s = overlap * 3 + partial * 1.5
        if m["category"] == "identity":
            s += 2.5
        elif m["category"] == "preference":
            s += 0.8
        elif m["category"] == "task" and tasky:
            s += 2
        s += (m["updatedAt"] - oldest) / span  # recency, 0..1
        return s

    ranked = sorted(memories, key=score, reverse=True)[:limit]
    return sort_memories(ranked)


def _format_existing(memories: list[dict[str, Any]]) -> str:
    if not memories:
        return "(none yet)"
    return "\n".join(f"{m['id']} | {m['category']} | {m['content']}" for m in memories[:200])


async def extract_and_apply(user_text: str, assistant_text: str, today: str) -> dict[str, Any]:
    """Ask Gemini what to remember from the last exchange and apply it."""
    user_text = (user_text or "").strip()[:4000]
    if len(user_text) < 3:
        return {"added": [], "updated": [], "removed": []}
    memories = await list_memories()
    prompt = (
        f"Today's date: {today}\n\n"
        f"EXISTING MEMORIES (id | category | content):\n{_format_existing(memories)}\n\n"
        f"LATEST EXCHANGE\nBoss: {user_text}\nUltron: {(assistant_text or '').strip()[:2000]}"
    )
    result = await gemini.generate_json(prompt, MEMORY_EXTRACT_SCHEMA, system=MEMORY_EXTRACT_SYSTEM, temperature=0.1)
    if not isinstance(result, dict):
        return {"added": [], "updated": [], "removed": []}

    existing = {m["id"]: m for m in memories}
    existing_text = {m["content"].strip().lower() for m in memories}
    added, updated, removed = [], [], []

    for item in (result.get("add") or [])[:8]:
        content = str(item.get("content", "")).strip()
        if not content or content.lower() in existing_text:
            continue
        mem = await add_memory(item.get("category"), content, source="chat")
        existing_text.add(content.lower())
        added.append(mem)

    for item in (result.get("update") or [])[:8]:
        mem_id = str(item.get("id", ""))
        content = str(item.get("content", "")).strip()
        if mem_id in existing and content and content != existing[mem_id]["content"]:
            updated.append(await update_memory(mem_id, content=content, category=item.get("category")))

    for mem_id in (result.get("remove") or [])[:8]:
        mem_id = str(mem_id)
        if mem_id in existing:
            await delete_memory(mem_id)
            removed.append({"id": mem_id, "content": existing[mem_id]["content"]})

    return {"added": added, "updated": updated, "removed": removed}
