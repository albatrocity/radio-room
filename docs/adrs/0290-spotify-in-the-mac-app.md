# 0290. The Mac app plays Spotify in its own web view

**Date:** 2026-12-24
**Status:** Accepted

## Context

Bridge plays Spotify with the Web Playback SDK in a Chrome that it launches ([0078](0078-spotify-web-playback-sdk-device.md)). The DJ Mac then needs Chrome, a second browser is open during a show, and Chrome has to run with site isolation turned off so Bridge can correct Spotify's CORS headers. The Mac app already contains everything else that a show needs.

A spike played real Spotify in a `WKWebView` for 42 minutes, with sleep, crash, and lease checks (stage 4e of `.cursor/plans/simple_mode_audio_engine.plan.md`). WebKit did not need the CORS correction.

## Decision

1. **A player app inside the app** — `Contents/Helpers/Listening Room Spotify.app` holds one invisible web view, with its own bundle ID. The room view's sound comes from another process, so it cannot reach the mix.
2. **Bridge drives it over a pipe** — One JSON object per line on stdin and stdout: open a page, run a function, and let the page call Bridge. It opens only Bridge's own page on `127.0.0.1`, and quits when the pipe closes. `SpotifyDeviceHost` and `spotify.html` are the same for both players. Control stays on the Web API.
3. **The mixer captures the process that WebKit plays from** — It is not a child of the player, so the player reports its ID and Bridge passes it on as `playerProcesses.spotify`.
4. **The environment chooses the player** — The app sets `BRIDGE_SPOTIFY_PLAYER`. Bridge never saves it, as with the engine's address ([0288](0288-mac-app-without-advanced-mode.md)). A Bridge that `local-remote` starts plays in Chrome, as before.
5. **Chrome is the fallback** — Bridge changes to Chrome for the rest of the session when the player cannot start, stops three times, or Spotify says that the web view cannot play. **Settings → Advanced → Play Spotify in Chrome** chooses it by hand.
6. **YouTube stays in Chrome** — Chrome opens when the YouTube source is on. It opens with the session, because launching it for the first video could take longer than the server waits.

This amends [0077](0077-bridge-composite-playback-controller.md) and [0078](0078-spotify-web-playback-sdk-device.md), where Spotify's player is always in Chrome.

## Consequences

- A show without YouTube needs no Chrome.
- The player uses two private WebKit calls: one for the ID of the sound process, and one that keeps page timers at full speed in an invisible window. A macOS update could remove them. The player then refuses to start, and Chrome takes over.
- Changing to Chrome during a show stops the music until the next track or a resume.

## See also

- [0132](0132-spotify-sdk-playback-error-lease-renewal.md), [0161](0161-spotify-device-readiness-on-demand.md)
- [0281](0281-simple-mode-audio-engine-process.md)
