from __future__ import annotations

import json

import httpx
from google.genai import types

from app import prayer

ALADHAN = {
    "code": 200,
    "data": {
        "timings": {"Fajr": "05:18 (PKT)", "Sunrise": "06:44", "Dhuhr": "11:52", "Asr": "15:22", "Maghrib": "16:59", "Isha": "18:25", "Imsak": "05:08"},
        "date": {"hijri": {"day": "21", "month": {"number": 9, "en": "Ramaḍān"}, "year": "1448"}},
        "meta": {"timezone": "Asia/Karachi", "method": {"name": "University of Islamic Sciences, Karachi"}, "school": "HANAFI"},
    },
}


def _mock_aladhan(monkeypatch, seen: list[httpx.Request]) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json=ALADHAN)

    monkeypatch.setattr("app.prayer.http", lambda: httpx.AsyncClient(transport=httpx.MockTransport(handler)))
    prayer._cache.clear()


def test_prayer_endpoint_and_settings(make_client, monkeypatch) -> None:
    seen: list[httpx.Request] = []
    _mock_aladhan(monkeypatch, seen)
    client = make_client()
    assert client.get("/api/prayer").json() == {"configured": False}

    saved = client.put("/api/settings", json={"prayerCity": " Lahore ", "prayerCountry": "Pakistan", "asrSchool": "hanafi", "prayerMethod": "1"}).json()
    assert saved["prayerCity"] == "Lahore" and saved["prayerMethod"] == "1" and saved["watchlist"] == []
    bad = client.put("/api/settings", json={"prayerMethod": "evil", "asrSchool": "nope"}).json()
    assert bad["prayerMethod"] == "auto" and bad["asrSchool"] == "hanafi" and bad["prayerCity"] == "Lahore"

    data = client.get("/api/prayer").json()
    assert data["configured"] is True
    assert data["times"] == {"Fajr": "05:18", "Dhuhr": "11:52", "Asr": "15:22", "Maghrib": "16:59", "Isha": "18:25"}
    assert data["hijri"]["text"] == "21 Ramadan 1448 AH" and data["ramadan"] is True
    assert data["next"]["name"] in ("Fajr", "Dhuhr", "Jumu'ah", "Asr", "Maghrib", "Isha")
    assert seen[0].url.params["city"] == "Lahore" and seen[0].url.params["school"] == "1"
    line = prayer.summary_line(data)
    assert "Sehri ends 05:08" in line and "Iftar at Maghrib 16:59" in line


def test_chat_prayer_tool_saves_city_and_islamic_prompt(make_client, monkeypatch) -> None:
    from tests.test_api import _chunk, _FakeClient, _FakeModels, ndjson

    _mock_aladhan(monkeypatch, [])
    client = make_client(GEMINI_API_KEY="fake")
    models = _FakeModels(
        [
            [_chunk(types.Part(function_call=types.FunctionCall(name="get_prayer_times", args={"city": "Lahore", "country": "Pakistan"})))],
            [_chunk(types.Part(text="Asr is at 3:22, Boss."))],
            [_chunk(types.Part(text="Wa Alaikum Assalam, Boss."))],
        ]
    )
    configs: list = []
    original = models.generate_content_stream

    async def capture(*, model, contents, config):
        configs.append(config)
        return await original(model=model, contents=contents, config=config)

    models.generate_content_stream = capture  # type: ignore[method-assign]
    monkeypatch.setattr("app.gemini.client", lambda: _FakeClient(models))

    events = ndjson(client.post("/api/chat", json={"messages": [{"role": "user", "content": "Lahore mein agli namaz kab hai?"}]}).text)
    prayer_events = [e for e in events if e["type"] == "prayer"]
    assert prayer_events and prayer_events[0]["prayer"]["savedAsHome"] is True
    assert client.get("/api/settings").json()["prayerCity"] == "Lahore"
    assert "Assalam o Alaikum" in configs[0].system_instruction and "haram" in configs[0].system_instruction

    # next chat: saved city's namaz times are in the prompt
    client.post("/api/chat", json={"messages": [{"role": "user", "content": "Assalam o Alaikum"}]})
    assert "Namaz times today — Lahore: Fajr 05:18" in configs[-1].system_instruction
