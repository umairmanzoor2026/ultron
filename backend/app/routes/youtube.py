"""YouTube: stats, comments, AI ideas, AI reply drafts, and approved posting."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, Field

from .. import gemini, youtube_api
from ..errors import ApiError
from ..google_auth import google_token
from ..prompts import REPLY_DRAFT_SYSTEM, YOUTUBE_IDEAS_SCHEMA, YOUTUBE_IDEAS_SYSTEM
from ..security import Access, require_access

router = APIRouter()


class IdeasIn(BaseModel):
    topic: str | None = Field(default=None, max_length=300)
    count: int = Field(default=5, ge=1, le=8)


class DraftIn(BaseModel):
    comment: str = Field(min_length=1, max_length=5000)
    author: str | None = Field(default=None, max_length=200)
    videoTitle: str | None = Field(default=None, max_length=300)
    instructions: str | None = Field(default=None, max_length=300)


class ReplyIn(BaseModel):
    parentId: str = Field(min_length=3, max_length=200)
    text: str = Field(min_length=1, max_length=9000)


def _tz(request: Request) -> str | None:
    return request.headers.get("x-time-zone")


@router.get("/api/youtube/overview")
async def overview(request: Request, access: Access = Depends(require_access)) -> dict[str, Any]:
    token = await google_token(request, "youtube_read")
    data = await youtube_api.overview(token, _tz(request), video_limit=12)
    data["channel"].pop("uploadsPlaylist", None)
    return data


@router.get("/api/youtube/comments")
async def comments(
    request: Request,
    videoId: str = Query(min_length=3, max_length=64),
    access: Access = Depends(require_access),
) -> dict[str, Any]:
    token = await google_token(request, "youtube_read")
    try:
        items = await youtube_api.get_top_comments(token, videoId, limit=25)
    except ApiError as exc:
        if exc.code == "google_forbidden":
            return {"comments": [], "note": "Comments are disabled or unavailable for this video."}
        raise
    return {"comments": items}


@router.get("/api/youtube/recent-comments")
async def recent_comments(request: Request, access: Access = Depends(require_access)) -> dict[str, Any]:
    token = await google_token(request, "youtube_read")
    channel = await youtube_api.get_channel(token)
    return {"comments": await youtube_api.get_recent_comments(token, channel["id"], limit=25)}


@router.post("/api/youtube/ideas")
async def ideas(body: IdeasIn, request: Request, access: Access = Depends(require_access)) -> dict[str, Any]:
    token = await google_token(request, "youtube_read")
    channel = await youtube_api.get_channel(token)
    videos = await youtube_api.get_latest_videos(token, channel.get("uploadsPlaylist"), limit=15)
    lines = [f"- {v['title']} | {v.get('views') or 0} views | {v.get('likes') or 0} likes | published {str(v.get('publishedAt'))[:10]}" for v in videos]
    prompt = (
        f"Channel: {channel.get('title')} ({channel.get('subscribers') or 'hidden'} subscribers, {channel.get('videos')} videos).\n"
        f"Recent uploads (newest first):\n" + ("\n".join(lines) or "- (no uploads yet)") + "\n\n"
        + (f"Boss wants ideas about: {body.topic}\n" if body.topic else "")
        + f"Suggest {body.count} video ideas. Each with a main title, 2 alternative titles, an opening hook, why it fits this channel, and the format."
    )
    data = await gemini.generate_json(prompt, YOUTUBE_IDEAS_SCHEMA, system=YOUTUBE_IDEAS_SYSTEM, temperature=0.9)
    return {"ideas": (data or {}).get("ideas", [])[: body.count]}


@router.post("/api/youtube/reply-draft")
async def reply_draft(body: DraftIn, access: Access = Depends(require_access)) -> dict[str, Any]:
    prompt = (
        (f"Video: {body.videoTitle}\n" if body.videoTitle else "")
        + f"Comment by {body.author or 'a viewer'}:\n\"\"\"{body.comment}\"\"\"\n"
        + (f"Boss's instructions for the reply: {body.instructions}\n" if body.instructions else "")
        + "Draft the reply."
    )
    draft = await gemini.generate_text(prompt, system=REPLY_DRAFT_SYSTEM, temperature=0.8, max_output_tokens=300)
    return {"draft": draft.strip().strip('"')}


@router.post("/api/youtube/reply")
async def post_reply(body: ReplyIn, request: Request, access: Access = Depends(require_access)) -> dict[str, Any]:
    """Posts a reply. Only ever called when Boss taps "Approve & post"."""
    token = await google_token(request, "youtube_write")
    return {"ok": True, "reply": await youtube_api.post_reply(token, body.parentId, body.text)}
