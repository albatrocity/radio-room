# 0287. Soundboard remote on the network in Simple mode

**Date:** 2026-12-23
**Status:** Accepted

## Context

`local-remote` has a web page that plays Farrago tiles ([0030](0030-local-remote-farrago-soundboard.md)). It has no login, and reaches other devices once its listen address is changed. The built-in soundboard ([0286](0286-built-in-soundboard.md)) had nothing like it, because the audio engine listens on this Mac only and every call needs a token ([0281](0281-simple-mode-audio-engine-process.md)).

## Decision

1. **A second port, for this only.** The engine serves the page and a WebSocket on `0.0.0.0:9877`. They can play and stop tiles, and nothing else. The control API stays on `127.0.0.1` with its token.
2. **Off until turned on** in the app, which shows the address and a QR code. The choice is kept. Nothing listens on the port while it is off, and turning it off disconnects everyone.
3. **No login,** as with `local-remote`. Anyone on the network who opens the page can play tiles.
4. **Websites cannot use it.** A browser on the network lets any site connect to any address, so the engine accepts only its own page, opened by IP address or a local name.
5. **Everything goes through the WebSocket.** The engine then knows when a device has gone, and stops a tile that it was still holding.

## Consequences

- On a network with strangers, leave it off.
- The page is plain HTTP, so others on the network can see tile names.
- A device that loses its connection while holding a tile stops it within about 4 seconds, or at once if it closes the page.
- If macOS's firewall is on, it can ask whether to allow connections to `audio-engine`.
- Advanced mode is unchanged.

This amends [0281](0281-simple-mode-audio-engine-process.md), which had the engine listen on `127.0.0.1` only.

## See also

- [0286](0286-built-in-soundboard.md)
