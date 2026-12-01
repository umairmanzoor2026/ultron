"""Small per-user settings (stock watchlist, namaz location and method)."""

from __future__ import annotations

import re
from typing import Any

from .store import get_json, set_json

KEY = "settings"
DEFAULTS: dict[str, Any] = {
    "watchlist": [],
    "prayerCity": "",
    "prayerCountry": "",
    "prayerMethod": "auto",
    "asrSchool": "hanafi",
}
ASR_SCHOOLS = {"hanafi", "standard"}


def clean_watchlist(items: Any) -> list[str]:
    out: list[str] = []
    for item in items or []:
        symbol = re.sub(r"\s+", " ", str(item)).strip().upper()[:32]
        if symbol and symbol not in out:
            out.append(symbol)
    return out[:25]


def _clean_place(value: Any) -> str:
    return re.sub(r"\s+", " ", str(value or "")).strip()[:60]


def _clean(data: dict[str, Any]) -> dict[str, Any]:
    out = {**DEFAULTS, **{k: v for k, v in data.items() if k in DEFAULTS}}
    out["watchlist"] = clean_watchlist(out.get("watchlist"))
    out["prayerCity"] = _clean_place(out.get("prayerCity"))
    out["prayerCountry"] = _clean_place(out.get("prayerCountry"))
    method = str(out.get("prayerMethod") or "auto")
    out["prayerMethod"] = method if method == "auto" or (method.isdigit() and len(method) <= 2) else "auto"
    out["asrSchool"] = out.get("asrSchool") if out.get("asrSchool") in ASR_SCHOOLS else "hanafi"
    return out


async def get_user_settings() -> dict[str, Any]:
    data = await get_json(KEY, {})
    return _clean(data if isinstance(data, dict) else {})


async def update_user_settings(patch: dict[str, Any]) -> dict[str, Any]:
    current = await get_user_settings()
    current.update({k: v for k, v in patch.items() if k in DEFAULTS and v is not None})
    cleaned = _clean(current)
    await set_json(KEY, cleaned)
    return cleaned
