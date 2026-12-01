#!/usr/bin/env python3
"""Ultron Desktop — lets Ultron act on your Mac.

Run from the repo root:   npm run desktop
(or: python3 desktop/ultron_desktop.py --url https://your-app.vercel.app)

It polls ULTRON for tasks and runs ONLY this fixed list of actions:
  open_app, open_url, screenshot, set_volume, media, notify,
  type_text and press_keys (these two are approved by you in the app first).
There is no way for it to run arbitrary shell commands. Stop it any time
with Ctrl+C.

macOS permissions (System Settings → Privacy & Security):
  • Screen Recording  → your Terminal app   (for screenshots)
  • Accessibility     → your Terminal app   (for typing / key presses)
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
POLL_SECONDS = 1.0

KEY_CODES = {
    "enter": 36, "return": 36, "tab": 48, "space": 49, "delete": 51, "backspace": 51, "escape": 53, "esc": 53,
    "left": 123, "right": 124, "down": 125, "up": 126, "home": 115, "end": 119, "pageup": 116, "pagedown": 121,
    "f1": 122, "f2": 120, "f3": 99, "f4": 118, "f5": 96, "f6": 97, "f7": 98, "f8": 100,
}
MODIFIERS = {
    "cmd": "command down", "command": "command down", "shift": "shift down", "option": "option down",
    "alt": "option down", "ctrl": "control down", "control": "control down",
}


def load_env() -> dict[str, str]:
    env: dict[str, str] = {}
    for name in (".env.local", ".env"):
        path = ROOT / name
        if path.is_file():
            for line in path.read_text().splitlines():
                if "=" in line and not line.lstrip().startswith("#"):
                    key, value = line.split("=", 1)
                    env.setdefault(key.strip(), value.strip().strip('"').strip("'"))
    return env


def osascript(script: str) -> tuple[bool, str]:
    proc = subprocess.run(["osascript", "-e", script], capture_output=True, text=True, timeout=15)
    if proc.returncode != 0:
        err = proc.stderr.strip()
        if "1002" in err or "not allowed" in err.lower() or "assistive" in err.lower():
            return False, "macOS blocked it: allow your Terminal app in System Settings → Privacy & Security → Accessibility."
        return False, err[:300] or "AppleScript failed."
    return True, proc.stdout.strip()


def applescript_string(text: str) -> str:
    return '"' + text.replace("\\", "\\\\").replace('"', '\\"') + '"'


def press_keys(combo: str) -> tuple[bool, str]:
    for part in [c.strip() for c in combo.split(",") if c.strip()]:
        pieces = [p.strip() for p in part.split("+") if p.strip()]
        mods = [MODIFIERS[p] for p in pieces[:-1] if p in MODIFIERS]
        key = pieces[-1] if pieces else ""
        using = f" using {{{', '.join(mods)}}}" if mods else ""
        if key in KEY_CODES:
            command = f"key code {KEY_CODES[key]}{using}"
        elif len(key) == 1:
            command = f"keystroke {applescript_string(key)}{using}"
        else:
            return False, f"Unknown key “{key}”."
        ok, msg = osascript(f'tell application "System Events" to {command}')
        if not ok:
            return ok, msg
        time.sleep(0.15)
    return True, f"Pressed {combo}"


def screenshot() -> tuple[bool, str, str | None]:
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "screen.jpg"
        proc = subprocess.run(["screencapture", "-x", "-t", "jpg", str(path)], capture_output=True, timeout=20)
        if proc.returncode != 0 or not path.exists() or path.stat().st_size == 0:
            return False, "Screenshot failed: allow your Terminal app in System Settings → Privacy & Security → Screen Recording.", None
        subprocess.run(["sips", "-Z", "1600", "-s", "formatOptions", "70", str(path)], capture_output=True, timeout=20)
        return True, "Screenshot taken", base64.b64encode(path.read_bytes()).decode()


def media(command: str) -> tuple[bool, str]:
    verb = {"play_pause": "playpause", "next": "next track", "previous": "previous track"}[command]
    for app in ("Spotify", "Music"):
        ok, running = osascript(f'application "{app}" is running')
        if ok and running == "true":
            return osascript(f'tell application "{app}" to {verb}')[0], f"{app}: {verb}"
    return False, "Neither Spotify nor Music is open."


def run_task(task: dict) -> dict:
    action = task.get("action")
    image = None
    if action == "open_app":
        app = task["app"]
        if not re.match(r"^[\w .&'+-]{1,60}$", app):
            return {"ok": False, "message": "Bad app name."}
        proc = subprocess.run(["open", "-a", app], capture_output=True, text=True, timeout=15)
        ok, msg = proc.returncode == 0, (f"Opened {app}" if proc.returncode == 0 else f"Couldn't find the app “{app}”.")
    elif action == "open_url":
        url = task["url"]
        if not re.match(r"^https?://", url):
            return {"ok": False, "message": "Only http(s) links."}
        proc = subprocess.run(["open", url], capture_output=True, timeout=15)
        ok, msg = proc.returncode == 0, f"Opened {url}"
    elif action == "screenshot":
        ok, msg, image = screenshot()
    elif action == "set_volume":
        ok, msg = osascript(f"set volume output volume {int(task['level'])}")
        msg = f"Volume set to {int(task['level'])}%" if ok else msg
    elif action == "notify":
        ok, msg = osascript(f'display notification {applescript_string(task["text"])} with title "ULTRON" sound name "Glass"')
        msg = "Notification shown" if ok else msg
    elif action == "media":
        ok, msg = media(task["command"])
    elif action == "type_text":
        subprocess.run(["pbcopy"], input=task["text"].encode(), timeout=10)
        ok, msg = osascript('tell application "System Events" to keystroke "v" using {command down}')
        msg = "Typed the text" if ok else msg
    elif action == "press_keys":
        ok, msg = press_keys(task["keys"])
    else:
        return {"ok": False, "message": f"Unknown action {action}"}
    result = {"ok": ok, "message": msg}
    if image:
        result["image"] = image
    return result


def request(url: str, token: str, body: dict | None = None) -> dict:
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method="POST" if body is not None else "GET")
    req.add_header("Authorization", f"Bearer {token}")
    if data:
        req.add_header("Content-Type", "application/json")
    with urllib.request.urlopen(req, timeout=30) as res:
        return json.loads(res.read() or b"{}")


def main() -> None:
    if sys.platform != "darwin":
        sys.exit("Ultron Desktop currently supports macOS only.")
    sys.stdout.reconfigure(line_buffering=True)  # show each action immediately
    env = load_env()
    parser = argparse.ArgumentParser(description="Ultron Desktop helper")
    parser.add_argument("--url", default=os.environ.get("ULTRON_URL") or env.get("APP_URL") or "http://localhost:3000")
    args = parser.parse_args()
    token = os.environ.get("DESKTOP_AGENT_TOKEN") or env.get("DESKTOP_AGENT_TOKEN", "")
    if not token:
        sys.exit("DESKTOP_AGENT_TOKEN is missing in .env.local")
    base = args.url.rstrip("/")
    print(f"⚡ Ultron Desktop connected to {base} — waiting for tasks (Ctrl+C to stop)")
    errors = 0
    while True:
        try:
            task = request(f"{base}/api/desktop/next", token).get("task")
            errors = 0
            if task:
                print(f"→ {task.get('action')}: {task.get('app') or task.get('url') or task.get('keys') or task.get('text', '')[:60]}")
                try:
                    result = run_task(task)
                except Exception as exc:  # keep the helper alive
                    result = {"ok": False, "message": f"Failed: {exc}"}
                print(f"  {'✓' if result['ok'] else '✗'} {result['message']}")
                request(f"{base}/api/desktop/result/{task['id']}", token, result)
                continue
        except urllib.error.HTTPError as exc:
            errors += 1
            if exc.code == 401:
                sys.exit("Token rejected: DESKTOP_AGENT_TOKEN must match the server's .env.local / Vercel value.")
            print(f"  server error {exc.code}, retrying…")
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            errors += 1
            if errors in (1, 10) or errors % 60 == 0:
                print(f"  can't reach {base} — is ULTRON running? retrying…")
        except KeyboardInterrupt:
            print("\nUltron Desktop stopped.")
            return
        time.sleep(POLL_SECONDS if errors == 0 else min(10, 1 + errors))


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("\nUltron Desktop stopped.")
