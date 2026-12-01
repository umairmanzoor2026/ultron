"""YouTube Data API v3."""

from __future__ import annotations

import json
from typing import Any

from .errors import ApiError
from .google_api import google_request
from .store import get_store
from .timeutil import now_in

API = "https://www.googleapis.com/youtube/v3"
SNAPSHOT_KEY = "yt_snapshots"


def _int(value: Any) -> int | None:
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _thumb(snippet: dict[str, Any]) -> str | None:
    thumbs = snippet.get("thumbnails") or {}
    for size in ("medium", "high", "default"):
        if thumbs.get(size, {}).get("url"):
            return thumbs[size]["url"]
    return None


async def get_channel(token: str) -> dict[str, Any]:
    data = await google_request(
        "GET",
        f"{API}/channels",
        token,
        params={"part": "snippet,statistics,contentDetails", "mine": "true"},
        service="YouTube",
    )
    items = data.get("items") or []
    if not items:
        raise ApiError(404, "No YouTube channel found on this Google account.", code="no_channel")
    ch = items[0]
    stats, snippet = ch.get("statistics", {}), ch.get("snippet", {})
    return {
        "id": ch.get("id"),
        "title": snippet.get("title"),
        "handle": snippet.get("customUrl"),
        "thumbnail": _thumb(snippet),
        "subscribers": None if stats.get("hiddenSubscriberCount") else _int(stats.get("subscriberCount")),
        "views": _int(stats.get("viewCount")),
        "videos": _int(stats.get("videoCount")),
        "uploadsPlaylist": ch.get("contentDetails", {}).get("relatedPlaylists", {}).get("uploads"),
    }


async def get_latest_videos(token: str, uploads_playlist: str | None, limit: int = 10) -> list[dict[str, Any]]:
    if not uploads_playlist:
        return []
    playlist = await google_request(
        "GET",
        f"{API}/playlistItems",
        token,
        params={"part": "contentDetails", "playlistId": uploads_playlist, "maxResults": min(limit, 50)},
        service="YouTube",
    )
    ids = [i["contentDetails"]["videoId"] for i in playlist.get("items", []) if i.get("contentDetails", {}).get("videoId")]
    if not ids:
        return []
    videos = await google_request(
        "GET",
        f"{API}/videos",
        token,
        params={"part": "snippet,statistics,contentDetails", "id": ",".join(ids)},
        service="YouTube",
    )
    by_id = {v["id"]: v for v in videos.get("items", [])}
    out = []
    for vid in ids:
        v = by_id.get(vid)
        if not v:
            continue
        sn, st = v.get("snippet", {}), v.get("statistics", {})
        out.append(
            {
                "id": vid,
                "title": sn.get("title"),
                "publishedAt": sn.get("publishedAt"),
                "thumbnail": _thumb(sn),
                "views": _int(st.get("viewCount")),
                "likes": _int(st.get("likeCount")),
                "comments": _int(st.get("commentCount")),
                "duration": v.get("contentDetails", {}).get("duration"),
                "url": f"https://www.youtube.com/watch?v={vid}",
            }
        )
    return out


def _comment(thread: dict[str, Any]) -> dict[str, Any]:
    top = thread.get("snippet", {}).get("topLevelComment", {})
    sn = top.get("snippet", {})
    return {
        "threadId": thread.get("id"),
        "commentId": top.get("id"),
        "videoId": thread.get("snippet", {}).get("videoId") or sn.get("videoId"),
        "author": sn.get("authorDisplayName"),
        "authorImage": sn.get("authorProfileImageUrl"),
        "text": sn.get("textOriginal") or sn.get("textDisplay") or "",
        "likes": _int(sn.get("likeCount")) or 0,
        "publishedAt": sn.get("publishedAt"),
        "replies": _int(thread.get("snippet", {}).get("totalReplyCount")) or 0,
        "canReply": bool(thread.get("snippet", {}).get("canReply", True)),
    }


async def get_top_comments(token: str, video_id: str, limit: int = 20) -> list[dict[str, Any]]:
    data = await google_request(
        "GET",
        f"{API}/commentThreads",
        token,
        params={
            "part": "snippet",
            "videoId": video_id,
            "order": "relevance",
            "maxResults": min(limit, 100),
            "textFormat": "plainText",
        },
        service="YouTube",
    )
    return [_comment(t) for t in data.get("items", [])]


async def get_recent_comments(token: str, channel_id: str, limit: int = 20) -> list[dict[str, Any]]:
    data = await google_request(
        "GET",
        f"{API}/commentThreads",
        token,
        params={
            "part": "snippet",
            "allThreadsRelatedToChannelId": channel_id,
            "order": "time",
            "maxResults": min(limit, 100),
            "textFormat": "plainText",
        },
        service="YouTube",
    )
    return [_comment(t) for t in data.get("items", [])]


async def post_reply(token: str, parent_id: str, text: str) -> dict[str, Any]:
    text = (text or "").strip()
    if not text:
        raise ApiError(400, "Reply text is empty.", code="invalid")
    data = await google_request(
        "POST",
        f"{API}/comments",
        token,
        params={"part": "snippet"},
        json={"snippet": {"parentId": parent_id, "textOriginal": text[:9000]}},
        service="YouTube",
    )
    return {"id": data.get("id"), "text": data.get("snippet", {}).get("textOriginal", text)}


async def snapshot_and_delta(channel: dict[str, Any], tz: str | None) -> dict[str, Any] | None:
    """Store today's numbers and compare with the most recent earlier day."""
    store = get_store()
    today = now_in(tz).date().isoformat()
    try:
        snapshots = await store.hgetall(SNAPSHOT_KEY)
    except ApiError:
        return None
    previous_day = max((d for d in snapshots if d < today), default=None)
    current = {"subscribers": channel.get("subscribers"), "views": channel.get("views"), "videos": channel.get("videos")}
    try:
        await store.hset(SNAPSHOT_KEY, today, json.dumps(current))
        old_days = sorted(d for d in snapshots if d < today)[:-30]
        if old_days:
            await store.hdel(SNAPSHOT_KEY, *old_days)
    except ApiError:
        pass
    if not previous_day:
        return None
    try:
        prev = json.loads(snapshots[previous_day])
    except ValueError:
        return None

    def diff(key: str) -> int | None:
        a, b = current.get(key), prev.get(key)
        return a - b if isinstance(a, int) and isinstance(b, int) else None

    return {"since": previous_day, "subscribers": diff("subscribers"), "views": diff("views"), "videos": diff("videos")}


async def overview(token: str, tz: str | None, video_limit: int = 10) -> dict[str, Any]:
    channel = await get_channel(token)
    videos = await get_latest_videos(token, channel.get("uploadsPlaylist"), video_limit)
    delta = await snapshot_and_delta(channel, tz)
    return {"channel": channel, "videos": videos, "delta": delta}
