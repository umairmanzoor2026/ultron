"""Gmail: read the inbox and create drafts. There is deliberately no send function."""

from __future__ import annotations

import asyncio
import base64
import re
from email.message import EmailMessage
from typing import Any

from .errors import ApiError
from .google_api import google_request

API = "https://gmail.googleapis.com/gmail/v1/users/me"
_EMAIL = re.compile(r"^[^@\s<>,;]+@[^@\s<>,;]+\.[^@\s<>,;]+$")


async def search(token: str, query: str, limit: int = 8) -> list[dict[str, Any]]:
    listing = await google_request(
        "GET", f"{API}/messages", token, params={"q": query or "in:inbox", "maxResults": min(max(limit, 1), 15)}, service="Gmail"
    )
    ids = [m["id"] for m in listing.get("messages", [])]

    async def one(message_id: str) -> dict[str, Any]:
        msg = await google_request(
            "GET",
            f"{API}/messages/{message_id}",
            token,
            params=[("format", "metadata"), ("metadataHeaders", "From"), ("metadataHeaders", "Subject"), ("metadataHeaders", "Date")],
            service="Gmail",
        )
        headers = {h["name"].lower(): h["value"] for h in msg.get("payload", {}).get("headers", [])}
        return {
            "id": msg.get("id"),
            "from": headers.get("from", ""),
            "subject": headers.get("subject", "(no subject)"),
            "date": headers.get("date", ""),
            "snippet": msg.get("snippet", ""),
            "unread": "UNREAD" in (msg.get("labelIds") or []),
            "link": f"https://mail.google.com/mail/u/0/#all/{msg.get('threadId')}",
        }

    return list(await asyncio.gather(*(one(i) for i in ids)))


def _recipients(value: str) -> str:
    parts = [p.strip() for p in (value or "").split(",") if p.strip()]
    if not parts or any(not _EMAIL.match(p) for p in parts):
        raise ApiError(400, "I need a valid email address for the draft.", code="invalid_email")
    return ", ".join(parts)


def build_raw(to: str, subject: str, body: str) -> str:
    msg = EmailMessage()
    msg["To"] = _recipients(to)
    msg["Subject"] = (subject or "").strip()[:200]
    msg.set_content((body or "").strip()[:20000])
    return base64.urlsafe_b64encode(msg.as_bytes()).decode()


async def create_draft(token: str, to: str, subject: str, body: str) -> dict[str, Any]:
    data = await google_request(
        "POST", f"{API}/drafts", token, json={"message": {"raw": build_raw(to, subject, body)}}, service="Gmail"
    )
    return {"id": data.get("id"), "to": _recipients(to), "subject": subject, "link": "https://mail.google.com/mail/u/0/#drafts"}
