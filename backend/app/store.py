"""Tiny key-value storage layer.

- Upstash Redis (REST) when KV_REST_API_URL/KV_REST_API_TOKEN (or the
  UPSTASH_REDIS_REST_* names) are set — this is what Vercel's Upstash
  integration injects, and it syncs memory across your phone and laptop.
- Otherwise a local JSON file at `.data/ultron-db.json` (development).
- On Vercel without Redis it falls back to /tmp, which is NOT persistent —
  /api/status reports this so the UI can warn you.
"""

from __future__ import annotations

import asyncio
import json
import os
import tempfile
from pathlib import Path
from typing import Any, Protocol

from .config import REPO_ROOT, get_settings
from .errors import ApiError
from .http import http

PREFIX = "ultron:"


class Store(Protocol):
    async def get(self, key: str) -> str | None: ...
    async def set(self, key: str, value: str) -> None: ...
    async def hgetall(self, key: str) -> dict[str, str]: ...
    async def hset(self, key: str, field: str, value: str) -> None: ...
    async def hdel(self, key: str, *fields: str) -> None: ...
    async def lpush_trim(self, key: str, value: str, max_len: int) -> None: ...
    async def lrange(self, key: str, start: int, stop: int) -> list[str]: ...
    async def lset_all(self, key: str, values: list[str]) -> None: ...
    async def rpush(self, key: str, value: str) -> None: ...
    async def lpop(self, key: str) -> str | None: ...


class RedisRestStore:
    def __init__(self, url: str, token: str) -> None:
        self.url = url
        self.headers = {"Authorization": f"Bearer {token}"}

    async def _cmd(self, *args: Any) -> Any:
        try:
            res = await http().post(self.url, json=[str(a) for a in args], headers=self.headers)
        except Exception as exc:  # network failure
            raise ApiError(502, "Memory storage (Redis) is unreachable.", code="storage_error") from exc
        try:
            data = res.json()
        except ValueError:
            data = {}
        if res.status_code >= 400 or "error" in data:
            raise ApiError(
                502, f"Memory storage error: {data.get('error', res.status_code)}", code="storage_error"
            )
        return data.get("result")

    async def _pipeline(self, commands: list[list[Any]]) -> list[Any]:
        try:
            res = await http().post(
                f"{self.url}/pipeline",
                json=[[str(a) for a in cmd] for cmd in commands],
                headers=self.headers,
            )
        except Exception as exc:
            raise ApiError(502, "Memory storage (Redis) is unreachable.", code="storage_error") from exc
        if res.status_code >= 400:
            raise ApiError(502, f"Memory storage error: {res.status_code}", code="storage_error")
        return [item.get("result") for item in res.json()]

    async def get(self, key: str) -> str | None:
        return await self._cmd("GET", PREFIX + key)

    async def set(self, key: str, value: str) -> None:
        await self._cmd("SET", PREFIX + key, value)

    async def hgetall(self, key: str) -> dict[str, str]:
        result = await self._cmd("HGETALL", PREFIX + key) or []
        if isinstance(result, dict):
            return result
        return {result[i]: result[i + 1] for i in range(0, len(result) - 1, 2)}

    async def hset(self, key: str, field: str, value: str) -> None:
        await self._cmd("HSET", PREFIX + key, field, value)

    async def hdel(self, key: str, *fields: str) -> None:
        if fields:
            await self._cmd("HDEL", PREFIX + key, *fields)

    async def lpush_trim(self, key: str, value: str, max_len: int) -> None:
        await self._pipeline(
            [["LPUSH", PREFIX + key, value], ["LTRIM", PREFIX + key, 0, max_len - 1]]
        )

    async def lrange(self, key: str, start: int, stop: int) -> list[str]:
        return await self._cmd("LRANGE", PREFIX + key, start, stop) or []

    async def rpush(self, key: str, value: str) -> None:
        await self._cmd("RPUSH", PREFIX + key, value)

    async def lpop(self, key: str) -> str | None:
        return await self._cmd("LPOP", PREFIX + key)

    async def lset_all(self, key: str, values: list[str]) -> None:
        commands: list[list[Any]] = [["DEL", PREFIX + key]]
        if values:
            commands.append(["RPUSH", PREFIX + key, *values])
        await self._pipeline(commands)


class FileStore:
    def __init__(self, path: Path) -> None:
        self.path = path
        self._lock = asyncio.Lock()

    def _read(self) -> dict[str, Any]:
        try:
            with self.path.open("r", encoding="utf-8") as fh:
                data = json.load(fh)
        except (FileNotFoundError, json.JSONDecodeError):
            data = {}
        data.setdefault("strings", {})
        data.setdefault("hashes", {})
        data.setdefault("lists", {})
        return data

    def _write(self, data: dict[str, Any]) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp = tempfile.mkstemp(dir=self.path.parent, prefix=".tmp-", suffix=".json")
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(data, fh, ensure_ascii=False, indent=1)
        os.replace(tmp, self.path)

    async def get(self, key: str) -> str | None:
        async with self._lock:
            return self._read()["strings"].get(key)

    async def set(self, key: str, value: str) -> None:
        async with self._lock:
            data = self._read()
            data["strings"][key] = value
            self._write(data)

    async def hgetall(self, key: str) -> dict[str, str]:
        async with self._lock:
            return dict(self._read()["hashes"].get(key, {}))

    async def hset(self, key: str, field: str, value: str) -> None:
        async with self._lock:
            data = self._read()
            data["hashes"].setdefault(key, {})[field] = value
            self._write(data)

    async def hdel(self, key: str, *fields: str) -> None:
        async with self._lock:
            data = self._read()
            bucket = data["hashes"].get(key, {})
            for f in fields:
                bucket.pop(f, None)
            self._write(data)

    async def lpush_trim(self, key: str, value: str, max_len: int) -> None:
        async with self._lock:
            data = self._read()
            items = [value, *data["lists"].get(key, [])][:max_len]
            data["lists"][key] = items
            self._write(data)

    async def lrange(self, key: str, start: int, stop: int) -> list[str]:
        async with self._lock:
            items = self._read()["lists"].get(key, [])
            end = None if stop == -1 else stop + 1
            return items[start:end]

    async def lset_all(self, key: str, values: list[str]) -> None:
        async with self._lock:
            data = self._read()
            data["lists"][key] = list(values)
            self._write(data)

    async def rpush(self, key: str, value: str) -> None:
        async with self._lock:
            data = self._read()
            data["lists"].setdefault(key, []).append(value)
            self._write(data)

    async def lpop(self, key: str) -> str | None:
        async with self._lock:
            data = self._read()
            items = data["lists"].get(key, [])
            if not items:
                return None
            value = items.pop(0)
            self._write(data)
            return value


_store: Store | None = None
_store_sig: tuple[str, str, str] | None = None


def get_store() -> Store:
    global _store, _store_sig
    settings = get_settings()
    sig = (settings.storage_kind, settings.redis_url, settings.redis_token)
    if _store is not None and _store_sig == sig:
        return _store
    if settings.storage_kind == "redis":
        _store = RedisRestStore(settings.redis_url, settings.redis_token)
    elif settings.storage_kind == "ephemeral":
        _store = FileStore(Path(tempfile.gettempdir()) / "ultron-db.json")
    else:
        _store = FileStore(Path(os.environ.get("ULTRON_DATA_FILE") or REPO_ROOT / ".data" / "ultron-db.json"))
    _store_sig = sig
    return _store


async def get_json(key: str, default: Any) -> Any:
    raw = await get_store().get(key)
    if not raw:
        return default
    try:
        return json.loads(raw)
    except (TypeError, ValueError):
        return default


async def set_json(key: str, value: Any) -> None:
    await get_store().set(key, json.dumps(value, ensure_ascii=False))
