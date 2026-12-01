"""Namaz (salah) times and the Hijri date, from the free Aladhan API.

https://aladhan.com/prayer-times-api — no API key needed. Results are cached
per city/method/day so chat stays fast.
"""

from __future__ import annotations

import unicodedata
from datetime import date, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from .errors import ApiError
from .http import http

API = "https://api.aladhan.com/v1/timingsByCity/{day}"
PRAYERS = ["Fajr", "Dhuhr", "Asr", "Maghrib", "Isha"]

METHODS: dict[str, str] = {
    "auto": "Automatic (nearest authority)",
    "1": "University of Islamic Sciences, Karachi",
    "2": "ISNA (North America)",
    "3": "Muslim World League",
    "4": "Umm al-Qura, Makkah",
    "5": "Egyptian General Authority",
    "8": "Gulf Region",
    "15": "Moonsighting Committee Worldwide",
    "16": "Dubai",
}

_cache: dict[tuple[str, ...], dict[str, Any]] = {}


def _plain(text: str | None) -> str:
    """'Jumādá al-ākhirah' -> 'Jumada al-akhirah' (easier for the voice to read)."""
    decomposed = unicodedata.normalize("NFKD", text or "")
    return "".join(c for c in decomposed if not unicodedata.combining(c)).replace("ʿ", "'").replace("ʾ", "'")


def _hhmm(value: str) -> str:
    """Aladhan returns '05:18 (PKT)' sometimes; keep just HH:MM."""
    return (value or "").strip().split(" ")[0][:5]


async def prayer_day(city: str, country: str, method: str, school: str, day: date) -> dict[str, Any]:
    city, country = city.strip(), country.strip()
    if not city:
        raise ApiError(400, "Set your city for namaz times (Settings → Faith & prayer).", code="prayer_city_missing")
    key = (city.lower(), country.lower(), method, school, day.isoformat())
    if key in _cache:
        return _cache[key]

    params: dict[str, Any] = {"city": city, "country": country or city, "school": 1 if school == "hanafi" else 0}
    if method and method != "auto":
        params["method"] = method
    try:
        res = await http().get(API.format(day=day.strftime("%d-%m-%Y")), params=params, timeout=15)
        payload = res.json()
    except Exception as exc:
        raise ApiError(502, "Couldn't reach the prayer-times service.", code="prayer_unreachable") from exc
    if res.status_code != 200 or payload.get("code") != 200 or not isinstance(payload.get("data"), dict):
        raise ApiError(400, f"Couldn't find namaz times for “{city}”. Check the city and country spelling.", code="prayer_not_found")

    data = payload["data"]
    timings = data.get("timings", {})
    hijri = data.get("date", {}).get("hijri", {})
    meta = data.get("meta", {})
    month = hijri.get("month", {}) or {}
    result = {
        "date": day.isoformat(),
        "city": city,
        "country": country,
        "timezone": meta.get("timezone") or "UTC",
        "method": (meta.get("method") or {}).get("name") or METHODS.get(method, method),
        "school": "Hanafi" if school == "hanafi" else "Standard (Shafi'i, Maliki, Hanbali)",
        "times": {p: _hhmm(timings.get(p, "")) for p in PRAYERS},
        "sunrise": _hhmm(timings.get("Sunrise", "")),
        "imsak": _hhmm(timings.get("Imsak", "")),
        "hijri": {
            "day": hijri.get("day"),
            "month": _plain(month.get("en")),
            "monthNumber": month.get("number"),
            "year": hijri.get("year"),
            "text": f"{hijri.get('day')} {_plain(month.get('en'))} {hijri.get('year')} AH",
        },
        "ramadan": month.get("number") == 9,
    }
    if len(_cache) > 64:
        _cache.clear()
    _cache[key] = result
    return result


def _zone(name: str) -> ZoneInfo:
    try:
        return ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError):
        return ZoneInfo("UTC")


async def prayer_today(settings: dict[str, Any], *, city: str | None = None, country: str | None = None) -> dict[str, Any]:
    """Today's times in the city's own timezone, plus the next prayer."""
    if city:
        country = country or ""
    else:
        city = settings.get("prayerCity") or ""
        country = settings.get("prayerCountry") or ""
    method = settings.get("prayerMethod") or "auto"
    school = settings.get("asrSchool") or "hanafi"

    probe = await prayer_day(city, country, method, school, datetime.now(_zone("UTC")).date())
    zone = _zone(probe["timezone"])
    now = datetime.now(zone)
    today = probe if probe["date"] == now.date().isoformat() else await prayer_day(city, country, method, school, now.date())
    friday = now.weekday() == 4

    upcoming = None
    for name in PRAYERS:
        hh, mm = (int(x) for x in today["times"][name].split(":"))
        at = now.replace(hour=hh, minute=mm, second=0, microsecond=0)
        if at > now:
            upcoming = (name, at)
            break
    if upcoming is None:
        tomorrow = await prayer_day(city, country, method, school, now.date() + timedelta(days=1))
        hh, mm = (int(x) for x in tomorrow["times"]["Fajr"].split(":"))
        upcoming = ("Fajr", (now + timedelta(days=1)).replace(hour=hh, minute=mm, second=0, microsecond=0))

    name, at = upcoming
    label = "Jumu'ah" if friday and name == "Dhuhr" else name
    return {
        **today,
        "isFriday": friday,
        "now": now.strftime("%H:%M"),
        "next": {"name": label, "time": at.strftime("%H:%M"), "inMinutes": int((at - now).total_seconds() // 60)},
    }


def summary_line(p: dict[str, Any]) -> str:
    def label(name: str) -> str:
        return "Jumu'ah" if name == "Dhuhr" and p.get("isFriday") else name

    times = ", ".join(f"{label(n)} {t}" for n, t in p["times"].items())
    line = (
        f"{p['city']}: {times} (local time). Hijri date: {p['hijri']['text']}. "
        f"Next: {p['next']['name']} at {p['next']['time']} (in {p['next']['inMinutes']} min)."
    )
    if p.get("ramadan"):
        line += f" It is Ramadan: Sehri ends {p['imsak']} (Fajr {p['times']['Fajr']}), Iftar at Maghrib {p['times']['Maghrib']}."
    return line
