"""Function-calling tools available to Ultron in chat."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from fastapi import Request
from google.genai import types

from . import calendar_api, desktop, gemini, gmail_api, memory, prayer, tasks, user_settings, youtube_api
from .errors import ApiError
from .google_auth import PERMISSIONS, google_token
from .prompts import DISCLAIMER
from .timeutil import parse_date

FEATURES = {
    "morning_brief": "/brief?go=1",
    "meeting_mode": "/meeting",
    "memory": "/memory",
    "youtube": "/youtube",
    "settings": "/settings",
    "home": "/",
}

TOOL_LABELS = {
    "get_calendar_events": "Checking your calendar",
    "create_calendar_event": "Creating the event",
    "get_youtube_overview": "Pulling channel stats",
    "search_web": "Searching the web",
    "search_memory": "Searching memory",
    "open_app_feature": "Opening",
    "get_prayer_times": "Checking namaz times",
    "computer_action": "Working on your Mac",
    "manage_tasks": "Updating your to-dos",
    "gmail_search": "Checking your Gmail",
    "gmail_draft": "Writing a Gmail draft",
}

DECLARATIONS = [
    types.FunctionDeclaration(
        name="get_calendar_events",
        description="Read Boss's Google Calendar events for a day or a range of days.",
        parameters_json_schema={
            "type": "object",
            "properties": {
                "date": {"type": "string", "description": "Start date YYYY-MM-DD. Defaults to today."},
                "days": {"type": "integer", "description": "Number of days to include, 1-14. Default 1."},
            },
        },
    ),
    types.FunctionDeclaration(
        name="create_calendar_event",
        description="Create an event on Boss's primary Google Calendar when Boss asks to schedule something.",
        parameters_json_schema={
            "type": "object",
            "properties": {
                "title": {"type": "string", "description": "Short event title, e.g. 'Meeting' or 'Call with Rahul'."},
                "date": {"type": "string", "description": "Event date YYYY-MM-DD (resolve 'kal', 'tomorrow' etc.)."},
                "time": {"type": "string", "description": "Start time HH:MM in 24-hour format. Omit for all-day events."},
                "duration_minutes": {"type": "integer", "description": "Length in minutes. Default 60."},
                "all_day": {"type": "boolean", "description": "True for an all-day event."},
                "description": {"type": "string"},
                "location": {"type": "string"},
            },
            "required": ["title", "date"],
        },
    ),
    types.FunctionDeclaration(
        name="get_youtube_overview",
        description="Get Boss's YouTube channel stats (subscribers, views) and the latest videos with their numbers.",
        parameters_json_schema={"type": "object", "properties": {}},
    ),
    types.FunctionDeclaration(
        name="search_web",
        description="Search the web with Google for current information: news, prices, facts, weather, sports, etc.",
        parameters_json_schema={
            "type": "object",
            "properties": {"query": {"type": "string", "description": "What to search for."}},
            "required": ["query"],
        },
    ),
    types.FunctionDeclaration(
        name="search_memory",
        description="Search everything Ultron remembers about Boss (people, goals, tasks, preferences, meetings).",
        parameters_json_schema={
            "type": "object",
            "properties": {"query": {"type": "string", "description": "Keywords, or '*' for everything."}},
            "required": ["query"],
        },
    ),
    types.FunctionDeclaration(
        name="get_prayer_times",
        description=(
            "Get today's namaz (salah) times, the next prayer and the Hijri date. Uses Boss's saved city; "
            "pass city/country when Boss names one (the first city Boss gives is saved as home)."
        ),
        parameters_json_schema={
            "type": "object",
            "properties": {
                "city": {"type": "string", "description": "City name, e.g. Lahore. Omit to use Boss's saved city."},
                "country": {"type": "string", "description": "Country, e.g. Pakistan."},
            },
        },
    ),
    types.FunctionDeclaration(
        name="computer_action",
        description=(
            "Do something on Boss's Mac through the Ultron Desktop helper: open an app or a link, take a screenshot to "
            "see the screen, set the volume, play/pause music, show a notification, or type text / press keys in the "
            "front app (typing and keys need Boss's approval on screen). Use screenshot when Boss asks what's on the screen."
        ),
        parameters_json_schema={
            "type": "object",
            "properties": {
                "action": {
                    "type": "string",
                    "enum": ["open_app", "open_url", "screenshot", "set_volume", "media", "notify", "type_text", "press_keys"],
                },
                "app": {"type": "string", "description": "App name for open_app, e.g. Safari, Notes, WhatsApp."},
                "url": {"type": "string", "description": "http(s) link for open_url."},
                "text": {"type": "string", "description": "Text for type_text or notify."},
                "keys": {"type": "string", "description": "Shortcut for press_keys, e.g. cmd+s, cmd+shift+4, enter."},
                "level": {"type": "integer", "description": "Volume 0-100 for set_volume."},
                "command": {"type": "string", "enum": ["play_pause", "next", "previous"]},
                "question": {"type": "string", "description": "For screenshot: what Boss wants to know about the screen."},
            },
            "required": ["action"],
        },
    ),
    types.FunctionDeclaration(
        name="manage_tasks",
        description="Boss's to-do list and reminders: add a to-do (optionally with a reminder time), list open to-dos, or mark one done.",
        parameters_json_schema={
            "type": "object",
            "properties": {
                "operation": {"type": "string", "enum": ["add", "list", "complete"]},
                "title": {"type": "string", "description": "For add: the to-do. For complete: words from its title."},
                "due": {"type": "string", "description": "Reminder time YYYY-MM-DDTHH:MM in Boss's local time (optional)."},
            },
            "required": ["operation"],
        },
    ),
    types.FunctionDeclaration(
        name="gmail_search",
        description="Read Boss's Gmail: find emails with Gmail search syntax (e.g. 'is:unread newer_than:1d', 'from:ali invoice').",
        parameters_json_schema={
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "Gmail search query. Default: unread in the last 2 days."},
                "limit": {"type": "integer", "description": "Max emails, 1-15. Default 8."},
            },
        },
    ),
    types.FunctionDeclaration(
        name="gmail_draft",
        description="Create a Gmail DRAFT for Boss to review and send. Ultron can never send email itself.",
        parameters_json_schema={
            "type": "object",
            "properties": {
                "to": {"type": "string", "description": "Recipient email address(es), comma separated."},
                "subject": {"type": "string"},
                "body": {"type": "string", "description": "Plain-text email body written for Boss."},
            },
            "required": ["to", "subject", "body"],
        },
    ),
    types.FunctionDeclaration(
        name="open_app_feature",
        description="Open a screen of the Ultron app for Boss, e.g. when asked for the morning brief or meeting mode.",
        parameters_json_schema={
            "type": "object",
            "properties": {"feature": {"type": "string", "enum": list(FEATURES)}},
            "required": ["feature"],
        },
    ),
]

TOOLS = [types.Tool(function_declarations=DECLARATIONS)]


@dataclass
class ToolContext:
    request: Request
    tz: str
    events: list[dict[str, Any]] = field(default_factory=list)


def _google_problem(exc: ApiError, ctx: ToolContext, pending: dict[str, Any] | None = None) -> dict[str, Any]:
    if exc.code in ("google_not_connected", "google_reauth"):
        ctx.events.append({"type": "connect_google", "message": exc.message})
        return {"error": "Google is not connected. Ask Boss to tap 'Connect Google' on screen."}
    if exc.code == "needs_permission":
        permission = exc.extra.get("permission", "")
        ctx.events.append(
            {
                "type": "permission",
                "permission": permission,
                "label": PERMISSIONS.get(permission, {}).get("label", "continue"),
                "pending": pending,
            }
        )
        return {"error": f"Permission missing. Ask Boss to tap 'Grant access' to allow Ultron to {PERMISSIONS.get(permission, {}).get('label', 'continue')}."}
    return {"error": exc.message}


async def run_tool(name: str, args: dict[str, Any], ctx: ToolContext) -> dict[str, Any]:
    try:
        if name == "get_calendar_events":
            token = await google_token(ctx.request, "calendar_read", persist=False)
            start = parse_date(args.get("date"), ctx.tz)
            days = min(max(int(args.get("days") or 1), 1), 14)
            events = await calendar_api.list_events(token, tz=ctx.tz, start=start, days=days)
            ctx.events.append({"type": "calendar_events", "date": start.isoformat(), "days": days, "events": events})
            return {"date": start.isoformat(), "days": days, "events": events}

        if name == "create_calendar_event":
            pending = {"kind": "create_event", "args": {**args, "timeZone": ctx.tz}}
            try:
                token = await google_token(ctx.request, "calendar_write", persist=False)
            except ApiError as exc:
                return _google_problem(exc, ctx, pending)
            event = await calendar_api.create_event(
                token,
                title=args.get("title", ""),
                date_str=args.get("date", ""),
                time_str=args.get("time"),
                duration_minutes=int(args.get("duration_minutes") or 60),
                tz=ctx.tz,
                all_day=bool(args.get("all_day")),
                description=args.get("description"),
                location=args.get("location"),
            )
            ctx.events.append({"type": "calendar_created", "event": event})
            return {"created": True, "event": event}

        if name == "get_youtube_overview":
            token = await google_token(ctx.request, "youtube_read", persist=False)
            data = await youtube_api.overview(token, ctx.tz, video_limit=5)
            ctx.events.append({"type": "youtube", "channel": data["channel"], "videos": data["videos"][:3], "delta": data["delta"]})
            channel = {k: v for k, v in data["channel"].items() if k != "uploadsPlaylist"}
            return {"channel": channel, "latest_videos": data["videos"], "change_since_last_check": data["delta"]}

        if name == "search_web":
            query = str(args.get("query", "")).strip()[:300]
            if not query:
                return {"error": "empty query"}
            result = await gemini.grounded_answer(
                f"{query}\n\nAnswer factually in under 120 words with the most recent information.",
                system=f"You research facts for a voice assistant. For markets, general info only and end with '{DISCLAIMER}'.",
            )
            if result["sources"]:
                ctx.events.append({"type": "sources", "sources": result["sources"]})
            return {"answer": result["text"], "source_titles": [s["title"] for s in result["sources"]]}

        if name == "search_memory":
            query = str(args.get("query", "")).strip()
            memories = await memory.list_memories()
            if query and query != "*":
                memories = memory.select_relevant(memories, query, limit=20)
            return {"memories": [{"category": m["category"], "content": m["content"]} for m in memories[:60]]}

        if name == "get_prayer_times":
            saved = await user_settings.get_user_settings()
            city = str(args.get("city") or "").strip()
            country = str(args.get("country") or "").strip()
            data = await prayer.prayer_today(saved, city=city or None, country=country or None)
            if city and not saved.get("prayerCity"):
                await user_settings.update_user_settings({"prayerCity": city, "prayerCountry": country})
                data["savedAsHome"] = True
            ctx.events.append({"type": "prayer", "prayer": data})
            return data

        if name == "computer_action":
            task = desktop.validate(str(args.get("action") or ""), args)
            if task["action"] in desktop.APPROVAL_ACTIONS:
                if not await desktop.is_online():
                    return {"error": "Ultron Desktop isn't running. Ask Boss to run: npm run desktop"}
                ctx.events.append({"type": "desktop_approval", "task": task, "summary": desktop.describe(task)})
                return {"needs_approval": True, "message": "Waiting for Boss to tap Approve on screen. Tell Boss in one line."}
            result = await desktop.run(task, timeout=20 if task["action"] == "screenshot" else 12)
            if task["action"] == "screenshot" and result.get("ok"):
                return {"screen": await desktop.describe_screenshot(result, task.get("question", ""))}
            return {"ok": result.get("ok", False), "done": desktop.describe(task), "message": result.get("message")}

        if name == "manage_tasks":
            op = str(args.get("operation") or "list")
            if op == "add":
                task = await tasks.add_task(str(args.get("title") or ""), args.get("due"), ctx.tz)
                return {"added": task["title"], "reminder_utc": task["due"]}
            if op == "complete":
                task = await tasks.find_task(str(args.get("title") or ""))
                if not task:
                    return {"error": "No matching open to-do."}
                await tasks.update_task(task["id"], done=True)
                return {"completed": task["title"]}
            return {"open_tasks": [{"title": t["title"], "due_utc": t["due"]} for t in await tasks.list_tasks(include_done=False)][:30]}

        if name == "gmail_search":
            token = await google_token(ctx.request, "gmail_read", persist=False)
            emails = await gmail_api.search(token, str(args.get("query") or "is:unread newer_than:2d"), int(args.get("limit") or 8))
            ctx.events.append({"type": "emails", "emails": emails})
            return {"emails": [{k: e[k] for k in ("from", "subject", "date", "snippet", "unread")} for e in emails]}

        if name == "gmail_draft":
            token = await google_token(ctx.request, "gmail_compose", persist=False)
            draft = await gmail_api.create_draft(token, str(args.get("to") or ""), str(args.get("subject") or ""), str(args.get("body") or ""))
            ctx.events.append({"type": "gmail_draft", "draft": draft})
            return {"draft_saved": True, "to": draft["to"], "subject": draft["subject"], "note": "Saved in Gmail Drafts; Boss reviews and sends it."}

        if name == "open_app_feature":
            feature = str(args.get("feature", ""))
            path = FEATURES.get(feature)
            if not path:
                return {"error": "unknown feature"}
            ctx.events.append({"type": "navigate", "to": path, "feature": feature})
            return {"opened": feature}

        return {"error": f"Unknown tool {name}"}
    except ApiError as exc:
        if exc.code.startswith("google") or exc.code == "needs_permission":
            return _google_problem(exc, ctx)
        return {"error": exc.message}
    except Exception as exc:  # never break the conversation because a tool failed
        return {"error": f"Tool failed: {type(exc).__name__}"}
