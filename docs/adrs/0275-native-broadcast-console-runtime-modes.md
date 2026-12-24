# 0275. Native broadcast console with Advanced and Simple runtime modes

**Date:** 2026-12-21
**Status:** Partially superseded by [0278](0278-optional-console-room-web-view.md) (room web view is optional), [0280](0280-bundled-audio-only-mpv-and-ffmpeg.md) (mpv is bundled), [0281](0281-simple-mode-audio-engine-process.md) (Simple mode engine process), and [0288](0288-mac-app-without-advanced-mode.md) (no runtime modes; the app runs Bridge itself)

## Context

The DJ Mac currently runs Listening Room through a zip, a localhost page at `:9876`, a manual Media Bridge link click, and an Audio Hijack session that starts `local-remote` ([0084](0084-dj-mac-single-zip-supervised-bridge.md), [0079](0079-bridge-daemon-local-control-ui.md), [0025](0025-local-remote-rust-daemon.md)). That works for the current operator and is too much setup for a co-host.

Two audiences share one product:

- Advanced mode keeps Audio Hijack, Loopback, and Farrago as the audio graph.
- Simple mode later replaces that graph with a built-in engine.

Both modes still talk to the hosted Listening Room API. The operator surface should be a native Mac app, not another localhost page.

## Decision

1. **App** — Add `apps/dj-console`, a native macOS SwiftUI app (AppKit only where SwiftUI is thin: `WKWebView`, meters). No Electron, UIKit, or Mac Catalyst. The `:9876` and `:18766` pages remain debug escape hatches.

2. **Runtime mode** — A profile stores `advanced` or `simple`. The mode decides only who owns the audio graph. Wizard, room create, Bridge link, Navidrome, console, and room web view are shared. Phase 1 implements Advanced only. Simple is a later backend, not a second app.

3. **`AudioBackend` seam** — The console talks to an `AudioBackend` protocol. Phase 1 ships `ExternalAudioBackend`: Audio Hijack, Loopback Ducking, Farrago OSC, and local-remote Loopback ducking stay as they are. The backend writes any Bridge config that differs by mode. The rest of the app never talks to Audio Hijack or a future engine directly.

4. **Supervision** — The app starts `local-remote` when `:9876` is down, using the copy inside the app unless another path is set, and `local-remote` continues to supervise Bridge ([0084](0084-dj-mac-single-zip-supervised-bridge.md)). The app also starts Navidrome when the local library is a source, and creates its first account. The app restarts a service it started if that service crashes, at most three times in five minutes. It never restarts one that was asked to stop or that something else started. A Bridge left behind by a crashed `local-remote` is stopped first, because it would hold the port. Quitting the console asks first, then stops the `local-remote`, Bridge, and Navidrome it started, so nothing is left playing without a window to control it. Services started another way keep running. If the console crashes, its services stay up and the next launch adopts them, so a crash does not take playback off air. Audio Hijack must stop launching `local-remote`; the app is the entrypoint.

5. **Room create and link** — Platform-admin Better Auth login, then `POST /rooms` with `type: radio`, `playbackControllerId: bridge`, and the default Shoutcast listen/meta URLs. After create, the app points `local-remote` and Bridge at the room, restarts Bridge if that changed anything, then Socket.IO `LOGIN`s as the signed-in admin and emits `LINK_MEDIA_BRIDGE`. No manual Link click.

6. **Room web view** — The existing web room loads in a `WKWebView` beside the console. The app copies the Better Auth cookies into that web view and writes the Listening Room `clientSession` keys so the operator is the room admin ([0058](0058-client-session-localstorage.md), [0071](0071-admin-platform-identity-for-room-creation.md)).

7. **Partially supersedes**
   - [0084](0084-dj-mac-single-zip-supervised-bridge.md): the native app is the operator entrypoint and distribution surface. It carries `local-remote`, Node, Bridge, and Navidrome in `Contents/Resources/dj-runtime`. Chrome and TIDAL stay separate installs. mpv and ffmpeg are bundled too since [0280](0280-bundled-audio-only-mpv-and-ffmpeg.md). The zip remains a fallback pack for `local-remote` + Bridge.
   - [0079](0079-bridge-daemon-local-control-ui.md): the native console is the operator UI. `:18766` stays a child escape hatch.

## Consequences

- Advanced mode can ship without replacing Audio Hijack.
- Simple mode can land later behind the same `AudioBackend` seam.
- Two audio paths will exist after Simple mode ships; the seam must stay narrow.
- The Audio Hijack session needs a one-time edit so it no longer starts `local-remote`.
- Navidrome is GPL-3.0. The app runs it as a separate, unmodified program and ships a notice with its license and source.
- Playback stays in Bridge Chrome until the phase 2 playback-host ADR.

## See also

- [0276](0276-self-signed-console-signing-identity.md)
- [0204](0204-device-trust-boundary.md)
- [0109](0109-local-remote-loopback-sidechain-ducking.md)
- [0030](0030-local-remote-farrago-soundboard.md)
