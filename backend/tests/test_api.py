from __future__ import annotations

import json
from urllib.parse import parse_qs, urlsplit

import httpx
from google.genai import types

from app.session import SESSION_COOKIE, seal, unseal

GOOGLE_ENV = {
    "GOOGLE_CLIENT_ID": "cid.apps.googleusercontent.com",
    "GOOGLE_CLIENT_SECRET": "csecret",
    "SESSION_SECRET": "test-session-secret-0123456789abcdef",
    "APP_URL": "http://localhost:3000",
}


def ndjson(text: str) -> list[dict]:
    return [json.loads(line) for line in text.splitlines() if line.strip()]


def test_health_status_me(make_client) -> None:
    client = make_client()
    assert client.get("/api/health").json()["ok"] is True
    status = client.get("/api/status").json()
    assert status["gemini"] is False and status["storage"] == "file" and status["authRequired"] is False
    me = client.get("/api/me").json()
    assert me["authenticated"] is False and me["allowed"] is True
    assert client.get("/api/health").headers["cache-control"] == "no-store"


def test_memory_crud_and_settings(make_client) -> None:
    client = make_client()
    created = client.post("/api/memory", json={"category": "goal", "content": "Reach 100k subscribers by June 2027."}).json()["memory"]
    assert created["category"] == "goal"
    listed = client.get("/api/memory").json()
    assert listed["storage"] == "file" and len(listed["memories"]) == 1
    patched = client.patch(f"/api/memory/{created['id']}", json={"content": "Reach 150k subscribers by June 2027."}).json()["memory"]
    assert patched["content"].startswith("Reach 150k")
    assert client.delete(f"/api/memory/{created['id']}").json()["ok"] is True
    assert client.get("/api/memory").json()["memories"] == []
    assert client.patch("/api/memory/nope", json={"content": "x"}).status_code == 404

    saved = client.put("/api/settings", json={"watchlist": ["reliance", "TCS", "tcs", " nifty  50 "]}).json()
    assert saved["watchlist"] == ["RELIANCE", "TCS", "NIFTY 50"]
    assert client.get("/api/settings").json()["watchlist"] == ["RELIANCE", "TCS", "NIFTY 50"]


def test_missing_keys_give_friendly_errors(make_client) -> None:
    client = make_client()
    res = client.post("/api/chat", json={"messages": [{"role": "user", "content": "hi"}]})
    assert res.status_code == 503 and "GEMINI_API_KEY" in res.json()["error"]
    res = client.post("/api/tts", json={"text": "Hello Boss"})
    assert res.status_code == 503 and res.json()["fallback"] is True
    res = client.post("/api/chat", json={"messages": []})
    assert res.status_code == 422
    res = client.get("/api/auth/google", follow_redirects=False)
    assert res.status_code == 302 and res.headers["location"].startswith("/settings?google=not_configured")


def test_access_gate_with_allowlist(make_client) -> None:
    client = make_client(**GOOGLE_ENV, ALLOWED_EMAILS="boss@example.com")
    assert client.get("/api/memory").status_code == 401
    good = seal({"email": "boss@example.com", "access_token": "t", "expires_at": 9999999999}, GOOGLE_ENV["SESSION_SECRET"])
    bad = seal({"email": "intruder@example.com", "access_token": "t", "expires_at": 9999999999}, GOOGLE_ENV["SESSION_SECRET"])
    client.cookies.set(SESSION_COOKIE, good)
    assert client.get("/api/memory").status_code == 200
    assert client.get("/api/me").json()["allowed"] is True
    client.cookies.set(SESSION_COOKIE, bad)
    assert client.get("/api/memory").status_code == 403


def test_deployed_without_allowlist_is_locked(make_client) -> None:
    client = make_client(**GOOGLE_ENV, VERCEL="1", VERCEL_ENV="production")
    token = seal({"email": "boss@example.com", "access_token": "t", "expires_at": 9999999999}, GOOGLE_ENV["SESSION_SECRET"])
    client.cookies.set(SESSION_COOKIE, token)
    res = client.get("/api/memory")
    assert res.status_code == 403 and res.json()["code"] == "allowlist_missing"
    assert client.get("/api/docs").status_code == 404


def test_oauth_login_url_and_callback(make_client, monkeypatch) -> None:
    client = make_client(**GOOGLE_ENV)
    res = client.get("/api/auth/google", params={"returnTo": "/youtube"}, follow_redirects=False)
    assert res.status_code == 302
    url = urlsplit(res.headers["location"])
    q = parse_qs(url.query)
    assert url.netloc == "accounts.google.com"
    assert q["redirect_uri"] == ["http://localhost:3000/api/auth/callback"]
    scopes = q["scope"][0].split()
    assert "https://www.googleapis.com/auth/youtube.readonly" in scopes
    assert "https://www.googleapis.com/auth/calendar.events.readonly" in scopes
    assert "https://www.googleapis.com/auth/calendar.events" not in scopes
    assert "https://www.googleapis.com/auth/youtube.force-ssl" not in scopes
    assert q["code_challenge_method"] == ["S256"] and q["access_type"] == ["offline"]
    assert "ultron_oauth=" in res.headers["set-cookie"]
    state = q["state"][0]

    up = client.get("/api/auth/google", params={"perm": "calendar_write"}, follow_redirects=False)
    assert "https://www.googleapis.com/auth/calendar.events" in parse_qs(urlsplit(up.headers["location"]).query)["scope"][0].split()

    # wrong state -> expired
    client.cookies.set("ultron_oauth", res.cookies.get("ultron_oauth") or "", path="/api/auth")
    bad = client.get("/api/auth/callback", params={"code": "c", "state": "nope"}, follow_redirects=False)
    assert bad.headers["location"].endswith("google=expired")

    async def fake_exchange(request, code, verifier):
        assert code == "good-code" and verifier
        return {"access_token": "at", "refresh_token": "rt", "expires_in": 3600,
                "scope": "openid email https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/calendar.events.readonly"}

    async def fake_userinfo(token):
        return {"email": "Boss@Example.com", "email_verified": True, "name": "Boss", "picture": "https://x/y.png"}

    monkeypatch.setattr("app.routes.auth.exchange_code", fake_exchange)
    monkeypatch.setattr("app.routes.auth.fetch_userinfo", fake_userinfo)
    # re-run login to get a fresh state cookie, then call back with it
    res = client.get("/api/auth/google", params={"returnTo": "/youtube"}, follow_redirects=False)
    state = parse_qs(urlsplit(res.headers["location"]).query)["state"][0]
    client.cookies.set("ultron_oauth", res.cookies.get("ultron_oauth") or "", path="/api/auth")
    ok = client.get("/api/auth/callback", params={"code": "good-code", "state": state}, follow_redirects=False)
    assert ok.status_code == 302 and ok.headers["location"] == "/youtube?google=connected"
    session = unseal(ok.cookies.get(SESSION_COOKIE) or "", GOOGLE_ENV["SESSION_SECRET"])
    assert session and session["email"] == "boss@example.com" and session["refresh_token"] == "rt"
    client.cookies.set(SESSION_COOKIE, ok.cookies.get(SESSION_COOKIE) or "")
    me = client.get("/api/me").json()
    assert me["authenticated"] and me["permissions"] == {"calendarRead": True, "calendarWrite": False, "youtubeRead": True, "youtubeWrite": False, "gmailRead": False, "gmailCompose": False}
    assert client.post("/api/auth/logout", json={}).json()["ok"] is True


class _FakeModels:
    def __init__(self, scripts: list[list[types.GenerateContentResponse]]) -> None:
        self.scripts = scripts
        self.seen_contents: list = []

    async def generate_content_stream(self, *, model, contents, config):
        self.seen_contents.append(list(contents))
        chunks = self.scripts.pop(0)

        async def gen():
            for chunk in chunks:
                yield chunk

        return gen()


class _FakeClient:
    def __init__(self, models: _FakeModels) -> None:
        self.aio = type("Aio", (), {"models": models})()


def _chunk(*parts: types.Part) -> types.GenerateContentResponse:
    return types.GenerateContentResponse(candidates=[types.Candidate(content=types.Content(role="model", parts=list(parts)))])


def test_chat_stream_runs_tool_loop(make_client, monkeypatch) -> None:
    client = make_client(GEMINI_API_KEY="fake")
    models = _FakeModels(
        [
            [_chunk(types.Part(function_call=types.FunctionCall(id="c1", name="open_app_feature", args={"feature": "morning_brief"})))],
            [_chunk(types.Part(text="Opening your brief, ")), _chunk(types.Part(text="Boss."))],
        ]
    )
    monkeypatch.setattr("app.gemini.client", lambda: _FakeClient(models))
    res = client.post(
        "/api/chat",
        json={"messages": [{"role": "assistant", "content": "ignored lead"}, {"role": "user", "content": "morning brief do"}], "timeZone": "Asia/Kolkata", "inputMode": "voice"},
    )
    assert res.status_code == 200 and res.headers["content-type"].startswith("application/x-ndjson")
    events = ndjson(res.text)
    types_seen = [e["type"] for e in events]
    assert types_seen == ["tool", "navigate", "tool", "text", "text", "done"]
    assert events[1]["to"] == "/brief?go=1"
    assert "".join(e["delta"] for e in events if e["type"] == "text") == "Opening your brief, Boss."
    # second model call received the function response
    second = models.seen_contents[1]
    assert second[0].role == "user" and second[-1].parts[0].function_response.name == "open_app_feature"


def test_chat_tool_without_google_asks_to_connect(make_client, monkeypatch) -> None:
    client = make_client(GEMINI_API_KEY="fake", **GOOGLE_ENV)
    models = _FakeModels(
        [
            [_chunk(types.Part(function_call=types.FunctionCall(name="get_calendar_events", args={})))],
            [_chunk(types.Part(text="Connect Google first, Boss."))],
        ]
    )
    monkeypatch.setattr("app.gemini.client", lambda: _FakeClient(models))
    events = ndjson(client.post("/api/chat", json={"messages": [{"role": "user", "content": "aaj ka schedule?"}]}).text)
    assert any(e["type"] == "connect_google" for e in events)
    assert events[-1]["type"] == "done"


def test_memory_extract_applies_changes(make_client, monkeypatch) -> None:
    client = make_client()
    existing = client.post("/api/memory", json={"category": "task", "content": "Boss must send the media kit by 3 Dec 2026."}).json()["memory"]

    async def fake_json(prompt, schema, **kwargs):
        assert existing["id"] in prompt
        return {"add": [{"category": "identity", "content": "Boss's name is Umair."}], "update": [], "remove": [existing["id"]]}

    monkeypatch.setattr("app.gemini.generate_json", fake_json)
    out = client.post("/api/memory/extract", json={"user": "Mera naam Umair hai, aur media kit bhej di.", "assistant": "Noted, Boss."}).json()
    assert [m["content"] for m in out["added"]] == ["Boss's name is Umair."]
    assert out["removed"][0]["id"] == existing["id"]
    contents = [m["content"] for m in client.get("/api/memory").json()["memories"]]
    assert contents == ["Boss's name is Umair."]


def test_tts_streams_pcm(make_client, monkeypatch) -> None:
    client = make_client(ELEVENLABS_API_KEY="k", ELEVENLABS_VOICE_ID="voice123")
    seen = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["url"] = str(request.url)
        seen["key"] = request.headers.get("xi-api-key")
        seen["body"] = json.loads(request.content)
        return httpx.Response(200, content=b"\x01\x00" * 2400)

    monkeypatch.setattr("app.routes.tts.http", lambda: httpx.AsyncClient(transport=httpx.MockTransport(handler)))
    res = client.post("/api/tts", json={"text": "Systems online, Boss.", "previousText": "Hello."})
    assert res.status_code == 200
    assert res.headers["content-type"] == "audio/pcm" and res.headers["x-sample-rate"] == "24000"
    assert len(res.content) == 4800
    assert "voice123/stream" in seen["url"] and "output_format=pcm_24000" in seen["url"]
    assert seen["key"] == "k" and seen["body"]["model_id"] == "eleven_flash_v2_5" and seen["body"]["previous_text"] == "Hello."

    def no_permission(request: httpx.Request) -> httpx.Response:
        return httpx.Response(401, json={"detail": {"status": "missing_permissions", "message": "missing the permission text_to_speech"}})

    monkeypatch.setattr("app.routes.tts.http", lambda: httpx.AsyncClient(transport=httpx.MockTransport(no_permission)))
    res = client.post("/api/tts", json={"text": "Hello"})
    assert res.json()["code"] == "tts_permission" and "Text to Speech" in res.json()["error"]

    def library_voice(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            402,
            json={"detail": {"status": "payment_required", "code": "paid_plan_required", "message": "Free users cannot use library voices via the API."}},
        )

    monkeypatch.setattr("app.routes.tts.http", lambda: httpx.AsyncClient(transport=httpx.MockTransport(library_voice)))
    res = client.post("/api/tts", json={"text": "Hello"})
    assert res.status_code == 402 and res.json()["code"] == "tts_plan" and res.json()["fallback"] is True

    def failing(request: httpx.Request) -> httpx.Response:
        return httpx.Response(401, json={"detail": {"status": "invalid_api_key"}})

    monkeypatch.setattr("app.routes.tts.http", lambda: httpx.AsyncClient(transport=httpx.MockTransport(failing)))
    res = client.post("/api/tts", json={"text": "Hello"})
    assert res.status_code == 502 and res.json()["fallback"] is True


class _OverloadedThenOk(_FakeModels):
    """Primary model raises 503; backup model streams normally."""

    def __init__(self, scripts, overloaded: str) -> None:
        super().__init__(scripts)
        self.overloaded = overloaded
        self.models_tried: list[str] = []

    async def generate_content_stream(self, *, model, contents, config):
        self.models_tried.append(model)
        if model == self.overloaded:
            from google.genai import errors

            raise errors.ServerError(503, {"error": {"code": 503, "message": "high demand", "status": "UNAVAILABLE"}})
        return await super().generate_content_stream(model=model, contents=contents, config=config)


def test_chat_falls_back_when_primary_overloaded(make_client, monkeypatch) -> None:
    from app import gemini

    client = make_client(GEMINI_API_KEY="fake", GEMINI_MODEL="main-model", GEMINI_FALLBACK_MODELS="backup-model")
    models = _OverloadedThenOk([[_chunk(types.Part(text="Backup brain online, Boss."))]], overloaded="main-model")
    monkeypatch.setattr("app.gemini.client", lambda: _FakeClient(models))
    events = ndjson(client.post("/api/chat", json={"messages": [{"role": "user", "content": "hi"}]}).text)
    assert [e["type"] for e in events] == ["text", "done"]
    assert models.models_tried == ["main-model", "backup-model"]
    # the overloaded model is skipped for a while
    assert gemini.candidate_models() == ["backup-model", "main-model"]


def test_with_fallback_non_streaming(make_client, monkeypatch) -> None:
    import asyncio

    from google.genai import errors

    from app import gemini

    make_client(GEMINI_API_KEY="fake", GEMINI_MODEL="a", GEMINI_FALLBACK_MODELS="b,c")
    tried: list[str] = []

    async def call(model: str) -> str:
        tried.append(model)
        if model == "a":
            raise errors.ServerError(504, {"error": {"code": 504, "message": "deadline"}})
        if model == "b":
            await asyncio.sleep(5)  # too slow
        return f"answer from {model}"

    assert asyncio.run(gemini.with_fallback(call, timeout=0.2)) == "answer from c"
    assert tried == ["a", "b", "c"]

    async def bad_request(model: str) -> str:
        raise errors.ClientError(400, {"error": {"code": 400, "message": "invalid argument"}})

    try:
        asyncio.run(gemini.with_fallback(bad_request, timeout=1))
    except Exception as exc:  # non-transient errors are not retried
        assert getattr(exc, "code", "") == "gemini_error"
    else:
        raise AssertionError("expected an error")


def test_chat_attaches_screen_image(make_client, monkeypatch) -> None:
    import base64

    client = make_client(GEMINI_API_KEY="fake")
    models = _FakeModels([[_chunk(types.Part(text="That's a Python error, Boss."))]])
    monkeypatch.setattr("app.gemini.client", lambda: _FakeClient(models))
    jpeg = base64.b64encode(b"\xff\xd8\xff\xe0fake-jpeg").decode()
    res = client.post(
        "/api/chat",
        json={"messages": [{"role": "user", "content": "ye error kya hai?"}], "image": {"mimeType": "image/jpeg", "data": jpeg, "source": "screen"}},
    )
    assert ndjson(res.text)[-1]["type"] == "done"
    parts = models.seen_contents[0][-1].parts
    assert "Boss's screen" in parts[0].text and parts[1].inline_data.mime_type == "image/jpeg" and parts[2].text == "ye error kya hai?"
    bad = client.post("/api/chat", json={"messages": [{"role": "user", "content": "x"}], "image": {"data": "%%%"}})
    assert bad.status_code == 400 and bad.json()["code"] == "invalid_image"
