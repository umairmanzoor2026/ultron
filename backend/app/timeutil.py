from __future__ import annotations

from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

DEFAULT_TZ = "UTC"


def safe_tz(name: str | None) -> ZoneInfo:
    try:
        return ZoneInfo(name or DEFAULT_TZ)
    except (ZoneInfoNotFoundError, ValueError, TypeError):
        return ZoneInfo(DEFAULT_TZ)


def tz_name(name: str | None) -> str:
    return safe_tz(name).key


def now_in(tz: str | None) -> datetime:
    return datetime.now(safe_tz(tz))


def parse_date(value: str | None, tz: str | None) -> date:
    if value:
        try:
            return date.fromisoformat(value.strip()[:10])
        except ValueError:
            pass
    return now_in(tz).date()


def day_range(start: date, days: int, tz: str | None) -> tuple[str, str]:
    """RFC3339 [start-of-day, start-of-day + days) in the given zone."""
    zone = safe_tz(tz)
    begin = datetime.combine(start, time.min, tzinfo=zone)
    end = datetime.combine(start + timedelta(days=max(1, days)), time.min, tzinfo=zone)
    return begin.isoformat(), end.isoformat()


def parse_hhmm(value: str | None) -> time | None:
    if not value:
        return None
    raw = value.strip().lower().replace(".", ":")
    for fmt in ("%H:%M", "%H:%M:%S", "%I:%M %p", "%I %p", "%I:%M%p", "%I%p", "%H"):
        try:
            return datetime.strptime(raw, fmt).time()
        except ValueError:
            continue
    return None


def utc_offset_label(dt: datetime) -> str:
    offset = dt.utcoffset() or timedelta(0)
    total = int(offset.total_seconds() // 60)
    sign = "+" if total >= 0 else "-"
    total = abs(total)
    return f"UTC{sign}{total // 60:02d}:{total % 60:02d}"


def describe_now(tz: str | None) -> str:
    now = now_in(tz)
    return f"{now.strftime('%A, %d %B %Y, %H:%M')} ({tz_name(tz)}, {utc_offset_label(now)})"
