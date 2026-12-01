from __future__ import annotations

import asyncio

import pytest
from google.genai import types

from app import desktop
from app.errors import ApiError

TOKEN = "test-desktop-token"


def test_validate_blocks_bad_input() -> None:
    assert desktop.validate("open_app", {"app": "Safari"}) == {"action": "open_app", "app": "Safari"}
    assert desktop.validate("set_volume", {"level": 250})["level"] == 100
    for action, args in [
        ("open_app", {"app": "Safari; rm -rf ~"}),
        ("open_url", {"url": "file:///etc/passwd"}),
        ("open_url", {"url": "javascript:alert(1)"}),
        ("run_shell", {"cmd": "ls"}),
        ("press_keys", {"keys": "cmd+q; do shell script"}),
        ("type_text", {"text": ""}),
    ]:
        with pytest.raises(ApiError):
            desktop.validate(action, args)


def test_helper_auth_and_queue_roundtrip(make_client) -> None:
    client = make_client(DESKTOP_AGENT_TOKEN=TOKEN)
    assert client.get("/api/desktop/next").status_code == 401
    assert client.get("/api/desktop/next", headers={"Authorization": "Bearer wrong"}).status_code == 401
    auth = {"Authorization": f"Bearer {TOKEN}"}
    assert client.get("/api/desktop/next", headers=auth).json() == {"task": None}
    assert client.get("/api/desktop/status").json()["online"] is True

    task_id = asyncio.run(desktop.enqueue({"action": "notify", "text": "hi"}))
    task = client.get("/api/desktop/next", headers=auth).json()["task"]
    assert task["id"] == task_id and task["action"] == "notify"
    assert client.post(f"/api/desktop/result/{task_id}", headers=auth, json={"ok": True, "message": "Notification shown"}).json()["ok"]
    assert asyncio.run(desktop.wait_result(task_id, 1)) == {"ok": True, "message": "Notification shown"}


def test_not_configured_and_offline(make_client) -> None:
    client = make_client()
    assert client.get("/api/desktop/next").json()["code"] == "desktop_not_configured"
    res = client.post("/api/desktop/approve", json={"action": "notify", "args": {"text": "x"}})
    assert res.status_code == 503 and res.json()["code"] == "desktop_offline"


def test_chat_typing_needs_approval_and_safe_action_runs(make_client, monkeypatch) -> None:
    from tests.test_api import _chunk, _FakeClient, _FakeModels, ndjson

    client = make_client(GEMINI_API_KEY="fake", DESKTOP_AGENT_TOKEN=TOKEN)
    client.get("/api/desktop/next", headers={"Authorization": f"Bearer {TOKEN}"})  # helper is online

    async def fake_wait(task_id: str, timeout: float):
        return {"ok": True, "message": "Opened Safari"}

    monkeypatch.setattr("app.desktop.wait_result", fake_wait)
    models = _FakeModels(
        [
            [_chunk(types.Part(function_call=types.FunctionCall(name="computer_action", args={"action": "type_text", "text": "Assalam o Alaikum"})))],
            [_chunk(types.Part(text="Tap Approve, Boss."))],
            [_chunk(types.Part(function_call=types.FunctionCall(name="computer_action", args={"action": "open_app", "app": "Safari"})))],
            [_chunk(types.Part(text="Safari is open."))],
        ]
    )
    monkeypatch.setattr("app.gemini.client", lambda: _FakeClient(models))
    events = ndjson(client.post("/api/chat", json={"messages": [{"role": "user", "content": "type salaam"}]}).text)
    approval = [e for e in events if e["type"] == "desktop_approval"]
    assert approval and approval[0]["summary"] == "Type: “Assalam o Alaikum”"
    # nothing was queued for typing without approval
    assert asyncio.run(desktop.next_task()) is None

    events = ndjson(client.post("/api/chat", json={"messages": [{"role": "user", "content": "Safari kholo"}]}).text)
    assert "".join(e.get("delta", "") for e in events) == "Safari is open."
    tool_result = models.seen_contents[-1][-1].parts[0].function_response.response["result"]
    assert tool_result["ok"] is True and tool_result["done"] == "Open Safari"
