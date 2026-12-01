from __future__ import annotations

import base64
import email

import pytest
from google.genai import types

from app import gmail_api, tasks
from app.errors import ApiError
from app.session import SESSION_COOKIE, seal

SECRET = "test-session-secret-0123456789abcdef"
GOOGLE = {"GOOGLE_CLIENT_ID": "cid", "GOOGLE_CLIENT_SECRET": "cs", "SESSION_SECRET": SECRET, "GEMINI_API_KEY": "fake"}


def test_gmail_draft_raw_and_validation() -> None:
    raw = gmail_api.build_raw("ali@example.com, sara@example.org", "Sponsor deck", "Assalam o Alaikum Ali,\nDeck attached.")
    msg = email.message_from_bytes(base64.urlsafe_b64decode(raw))
    assert msg["To"] == "ali@example.com, sara@example.org" and msg["Subject"] == "Sponsor deck"
    assert "Deck attached." in msg.get_payload()
    for bad in ["", "not-an-email", "a@b.com; rm -rf", "x@y"]:
        with pytest.raises(ApiError):
            gmail_api.build_raw(bad, "s", "b")
    assert not hasattr(gmail_api, "send"), "Ultron must never be able to send email"


def test_chat_gmail_search_and_draft(make_client, monkeypatch) -> None:
    from tests.test_api import _chunk, _FakeClient, _FakeModels, ndjson

    client = make_client(**GOOGLE)
    scopes = ["https://www.googleapis.com/auth/gmail.readonly", "https://www.googleapis.com/auth/gmail.compose"]
    client.cookies.set(SESSION_COOKIE, seal({"email": "boss@example.com", "access_token": "t", "expires_at": 9999999999, "scopes": scopes}, SECRET))
    calls: list[tuple[str, str]] = []

    async def fake_google(method, url, token, *, params=None, json=None, service="Google"):
        calls.append((method, url))
        if url.endswith("/messages"):
            return {"messages": [{"id": "m1"}]}
        if "/messages/" in url:
            return {"id": "m1", "threadId": "t1", "snippet": "Payment due", "labelIds": ["UNREAD"],
                    "payload": {"headers": [{"name": "From", "value": "Bank <b@bank.com>"}, {"name": "Subject", "value": "Invoice"}]}}
        if url.endswith("/drafts"):
            assert "raw" in json["message"]
            return {"id": "d1"}
        raise AssertionError(url)

    monkeypatch.setattr("app.gmail_api.google_request", fake_google)
    models = _FakeModels([
        [_chunk(types.Part(function_call=types.FunctionCall(name="gmail_search", args={"query": "is:unread"})))],
        [_chunk(types.Part(text="One unread invoice, Boss."))],
        [_chunk(types.Part(function_call=types.FunctionCall(name="gmail_draft", args={"to": "ali@example.com", "subject": "Hi", "body": "Salaam"})))],
        [_chunk(types.Part(text="Draft saved in Gmail Drafts."))],
    ])
    monkeypatch.setattr("app.gemini.client", lambda: _FakeClient(models))
    ev = ndjson(client.post("/api/chat", json={"messages": [{"role": "user", "content": "unread emails?"}]}).text)
    emails = [e for e in ev if e["type"] == "emails"]
    assert emails and emails[0]["emails"][0]["subject"] == "Invoice" and emails[0]["emails"][0]["unread"] is True
    ev = ndjson(client.post("/api/chat", json={"messages": [{"role": "user", "content": "draft to ali"}]}).text)
    assert any(e["type"] == "gmail_draft" for e in ev)
    assert ("POST", "https://gmail.googleapis.com/gmail/v1/users/me/drafts") in calls
    assert not any("send" in url for _, url in calls)


def test_gmail_without_permission_asks_to_grant(make_client, monkeypatch) -> None:
    from tests.test_api import _chunk, _FakeClient, _FakeModels, ndjson

    client = make_client(**GOOGLE)
    client.cookies.set(SESSION_COOKIE, seal({"email": "boss@example.com", "access_token": "t", "expires_at": 9999999999, "scopes": []}, SECRET))
    models = _FakeModels([
        [_chunk(types.Part(function_call=types.FunctionCall(name="gmail_search", args={})))],
        [_chunk(types.Part(text="Grant Gmail access, Boss."))],
    ])
    monkeypatch.setattr("app.gemini.client", lambda: _FakeClient(models))
    ev = ndjson(client.post("/api/chat", json={"messages": [{"role": "user", "content": "emails?"}]}).text)
    perm = [e for e in ev if e["type"] == "permission"]
    assert perm and perm[0]["permission"] == "gmail_read"


def test_tasks_api_and_reminders(make_client) -> None:
    client = make_client()
    t = client.post("/api/tasks", json={"title": "Send media kit", "due": "2020-01-01T09:00"}, headers={"X-Time-Zone": "Asia/Karachi"}).json()["task"]
    assert t["due"] == "2020-01-01T04:00:00+00:00"
    client.post("/api/tasks", json={"title": "Buy dates for iftar"})
    assert [x["title"] for x in client.get("/api/tasks").json()["tasks"]] == ["Send media kit", "Buy dates for iftar"]
    due = client.get("/api/tasks/due").json()["reminders"]
    assert [r["title"] for r in due] == ["Send media kit"]
    assert client.get("/api/tasks/due").json()["reminders"] == []  # delivered once to the app
    # the Mac helper still gets it once, as a notification
    import asyncio
    assert [r["title"] for r in asyncio.run(tasks.due_reminders("desktop"))] == ["Send media kit"]
    done = client.patch(f"/api/tasks/{t['id']}", json={"done": True}).json()["task"]
    assert done["done"] is True
    assert client.delete(f"/api/tasks/{t['id']}").json()["ok"] is True
    assert client.post("/api/tasks", json={"title": "x", "due": "not a date"}).status_code == 400


def test_chat_manage_tasks_tool(make_client, monkeypatch) -> None:
    from tests.test_api import _chunk, _FakeClient, _FakeModels

    client = make_client(GEMINI_API_KEY="fake")
    models = _FakeModels([
        [_chunk(types.Part(function_call=types.FunctionCall(name="manage_tasks", args={"operation": "add", "title": "Call Ammi", "due": "2030-05-01T18:00"})))],
        [_chunk(types.Part(text="Reminder set, Boss."))],
        [_chunk(types.Part(function_call=types.FunctionCall(name="manage_tasks", args={"operation": "complete", "title": "ammi call"})))],
        [_chunk(types.Part(text="Marked done."))],
    ])
    monkeypatch.setattr("app.gemini.client", lambda: _FakeClient(models))
    client.post("/api/chat", json={"messages": [{"role": "user", "content": "remind me"}], "timeZone": "Asia/Karachi"})
    items = client.get("/api/tasks").json()["tasks"]
    assert items[0]["title"] == "Call Ammi" and items[0]["due"] == "2030-05-01T13:00:00+00:00"
    client.post("/api/chat", json={"messages": [{"role": "user", "content": "done"}], "timeZone": "Asia/Karachi"})
    assert client.get("/api/tasks").json()["tasks"][0]["done"] is True
