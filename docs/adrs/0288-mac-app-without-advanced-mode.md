# 0288. The Mac app mixes every show itself and runs Bridge directly

**Date:** 2026-12-23
**Status:** Accepted

## Context

The Mac app had two runtime modes ([0275](0275-native-broadcast-console-runtime-modes.md)). In Advanced mode Audio Hijack, Loopback, and Farrago made the show, and `local-remote` ducked through Loopback, fired Farrago tiles, and started Bridge. In Simple mode the app's audio engine does all of that except start Bridge ([0281](0281-simple-mode-audio-engine-process.md)).

Simple mode now also covers the DJ Mac, with its hardware mixer ([0284](0284-hardware-mixer-mode-and-tap-device.md)), maximizer ([0285](0285-built-in-maximizer-instead-of-plug-ins.md)), and soundboard ([0286](0286-built-in-soundboard.md)). The operator no longer uses Advanced mode. Keeping it meant two soundboards, two ducking pages, settings that applied to only one mode, and `local-remote` in the app only to start Bridge and pass its calls on.

The two setups also shared Bridge's config file. Simple mode saved the engine's address in it, so a Bridge that `local-remote` started later would send speech and themes to an engine that was not running.

## Decision

1. **One way to run a show** — The mode setting, the `AudioBackend` protocol, the Farrago and Loopback pages and settings, and the Audio Hijack checks are removed. What was Simple mode is how the app works, and it has no name. An app that was in Advanced mode opens with the mixer. The other saved settings are kept.
2. **The app starts Bridge** — It supervises Bridge the way it supervises the engine and Navidrome, and calls Bridge's own API on `127.0.0.1:18766`. The server, secret, room, and players are in Bridge's config file, which it already kept. The app no longer contains, starts, or calls `local-remote`.
3. **The engine's address comes from the environment** — The app sets `BRIDGE_AUDIO_ENGINE_URL` and `BRIDGE_AUDIO_ENGINE_TOKEN_FILE` when it starts Bridge. Bridge never saves them, and ignores an address an earlier version saved. A Bridge that something else starts plays clips on `tts.audioDevice`, as before.
4. **Audio Hijack stays possible without the app** — `apps/local-remote` and its zip ([0084](0084-dj-mac-single-zip-supervised-bridge.md)) are supported on their own: Audio Hijack's scripts start `local-remote`, which starts Bridge. Use one or the other. When `local-remote` already runs Bridge, the app says so, and does not restart it.
5. **macOS 14.2** — The app now needs the version that process taps need.

`scripts/stage-dj-runtime.sh` stages Node and Bridge. The app adds `audio-engine`, and the zip adds `local-remote`.

This supersedes [0275](0275-native-broadcast-console-runtime-modes.md) sections 2 and 3, and the part of section 4 where `local-remote` supervises Bridge. It amends [0282](0282-clips-through-the-audio-engine.md) section 3: the environment chooses the player, not the saved config. Older records say "Simple mode" for what the app does now, and "Advanced mode" for Audio Hijack with `local-remote`.

## Consequences

- One less process, and one less program to build into the app.
- A crash of Bridge is noticed and handled by the app itself, with no orphan left holding the port.
- Changing Bridge's players or room restarts only Bridge.
- The app cannot fall back to Audio Hijack during a show. That means quitting the app and starting the Audio Hijack session.
- Bridge still writes `~/Now Playing.txt`, which Audio Hijack reads. The app does not use it.

## See also

- [0109](0109-local-remote-loopback-sidechain-ducking.md)
- [0030](0030-local-remote-farrago-soundboard.md)
- [0178](0178-media-bridge-tts-say-output.md)
