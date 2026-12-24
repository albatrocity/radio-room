#!/usr/bin/env python3
"""Spotify Web API helper for the WKWebView spike. Never prints the token."""
import json
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

TOKEN = Path("/tmp/lr-wkwebview-spike/token").read_text().strip()
OUT = Path("/tmp/lr-wkwebview-spike/out")
DEVICE_NAME = "LR WKWebView Spike"


def api(method, path, body=None, query=None):
    url = "https://api.spotify.com/v1" + path
    if query:
        url += "?" + urllib.parse.urlencode(query)
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(
        url,
        data=data,
        method=method,
        headers={
            "Authorization": f"Bearer {TOKEN}",
            "Content-Type": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            raw = resp.read()
            parsed = None
            if raw:
                try:
                    parsed = json.loads(raw)
                except Exception:
                    parsed = raw.decode("utf-8", "replace")[:300]
            return resp.status, parsed
    except urllib.error.HTTPError as e:
        raw = e.read()
        try:
            parsed = json.loads(raw) if raw else None
        except Exception:
            parsed = raw.decode("utf-8", "replace")[:300]
        return e.code, parsed


def devices():
    status, data = api("GET", "/me/player/devices")
    return status, (data or {}).get("devices") or []


def pick_device(ready_id=None):
    status, items = devices()
    named = [d for d in items if d.get("name") == DEVICE_NAME and d.get("id")]
    if ready_id:
        for d in named:
            if d.get("id") == ready_id:
                return status, d, items
    for d in named:
        if d.get("is_active"):
            return status, d, items
    return status, (named[0] if named else None), items


def recent_uri():
    status, data = api("GET", "/me/player/recently-played", query={"limit": 1})
    if status == 200 and data and data.get("items"):
        track = data["items"][0].get("track") or {}
        return track.get("uri"), track.get("name"), track.get("duration_ms")
    status, data = api("GET", "/me/tracks", query={"limit": 1})
    if status == 200 and data and data.get("items"):
        track = (data["items"][0].get("track") or {})
        return track.get("uri"), track.get("name"), track.get("duration_ms")
    # Short, widely available fallback.
    return "spotify:track:0VjIjW4GlUZAMYd2vXMi3b", "Blinding Lights", 200000


def main():
    cmd = sys.argv[1]
    if cmd == "devices":
        status, items = devices()
        slim = [
            {
                "id": d.get("id"),
                "name": d.get("name"),
                "is_active": d.get("is_active"),
                "type": d.get("type"),
            }
            for d in items
        ]
        print(json.dumps({"status": status, "devices": slim}))
        return
    if cmd == "wait-device":
        ready_id = sys.argv[2] if len(sys.argv) > 2 else None
        deadline = time.time() + 25
        last = None
        while time.time() < deadline:
            status, device, items = pick_device(ready_id)
            last = {
                "status": status,
                "device": None
                if not device
                else {
                    "id": device.get("id"),
                    "name": device.get("name"),
                    "is_active": device.get("is_active"),
                },
                "names": [d.get("name") for d in items],
            }
            if device:
                print(json.dumps(last))
                return
            time.sleep(0.6)
        print(json.dumps(last or {"error": "timeout"}))
        sys.exit(2)
    if cmd == "play":
        device_id = sys.argv[2]
        uri, name, duration = recent_uri()
        st1, _ = api("PUT", "/me/player", body={"device_ids": [device_id], "play": False})
        time.sleep(0.4)
        st2, body = api(
            "PUT",
            "/me/player/play",
            query={"device_id": device_id},
            body={"uris": [uri], "position_ms": 15000},
        )
        result = {
            "transfer_status": st1,
            "play_status": st2,
            "play_body": body,
            "uri": uri,
            "name": name,
            "duration_ms": duration,
            "device_id": device_id,
        }
        (OUT / "spotify-play.json").write_text(json.dumps(result, indent=2))
        print(json.dumps(result))
        if st2 not in (200, 204):
            sys.exit(3)
        return
    if cmd == "pause":
        device_id = sys.argv[2]
        status, body = api("PUT", "/me/player/pause", query={"device_id": device_id})
        print(json.dumps({"status": status, "body": body}))
        return
    if cmd == "resume":
        device_id = sys.argv[2]
        status, body = api("PUT", "/me/player/play", query={"device_id": device_id})
        print(json.dumps({"status": status, "body": body}))
        return
    if cmd == "state":
        status, data = api("GET", "/me/player")
        if not data:
            print(json.dumps({"status": status, "empty": True}))
            return
        item = data.get("item") or {}
        device = data.get("device") or {}
        print(
            json.dumps(
                {
                    "status": status,
                    "is_playing": data.get("is_playing"),
                    "progress_ms": data.get("progress_ms"),
                    "device_id": device.get("id"),
                    "device_name": device.get("name"),
                    "track": item.get("name"),
                    "uri": item.get("uri"),
                }
            )
        )
        return
    raise SystemExit(f"unknown command {cmd}")


if __name__ == "__main__":
    main()
