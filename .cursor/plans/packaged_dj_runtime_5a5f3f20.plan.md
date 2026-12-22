---
name: Packaged DJ runtime
overview: A native Mac app for running Listening Room broadcasts, with two runtime modes. Advanced mode packages the whole Listening Room runtime (room create, Bridge, Navidrome, native console) and leaves audio to Audio Hijack, Loopback, and Farrago. Simple mode adds a built-in audio engine (mix, duck, limit, encode, record) so co-hosts can run a show, or a remote session, with no Rogue Amoeba apps. Advanced ships first. Local spikes proved process-tap capture, mix/duck/limit/encode, and WKWebView playback; gap spikes cover the rest. Ship self-signed, not notarized.
todos:
  - id: preserve-spikes
    content: Move the /tmp spike sources into spikes/packaged-dj-runtime/
    status: completed
  - id: confirm-dj-mac-os
    content: Confirm DJ Mac model, macOS version (14.2+ for taps), and audio interface path
    status: pending
  - id: spike-capture-encode
    content: Spike process-tap capture, mix/duck/limit, and local encode on this Mac
    status: completed
  - id: spike-wkwebview-playback
    content: Spike WKWebView hosting of Bridge YouTube and Spotify SDK pages on this Mac
    status: completed
  - id: adrs-advanced
    content: Write ADRs for the app shell with runtime modes, the AudioBackend seam, signing identity, and local-remote supervision
    status: completed
  - id: phase-1-advanced-mode
    content: "Phase 1: Advanced mode (wizard, Bridge, Navidrome, native console) with Audio Hijack, Loopback, and Farrago as the audio backend"
    status: in_progress
  - id: gap-spikes-playback
    content: "Gap spikes G1, G2, G5, G9: WKWebView control channel, GPU process isolation, YouTube sign-in, in-app OAuth"
    status: pending
  - id: phase-2-playback-host
    content: "Phase 2: PlaybackHost abstraction plus WKWebView playback helper app, Chrome as fallback (both modes)"
    status: pending
  - id: pick-reference-rig
    content: "Reference rig picked: this M2 Max MacBook Pro, Focusrite Scarlett 4i4 4th Gen, wired headphones, Wi-Fi"
    status: completed
  - id: confirm-reference-rig
    content: "Confirm the rig: macOS 15.7.9, Scarlett 4i4 4th Gen (assumed)"
    status: completed
  - id: gap-spikes-engine
    content: "Gap spikes G3, G4, G6, G7, G8, G10, G11: drift soak, TCC persistence, engine file playback, Shoutcast protocol, universal builds, recording, monitor latency"
    status: pending
  - id: decide-simple-mode
    content: Go or no-go on Simple mode after the engine gap spikes on the reference rig
    status: pending
  - id: phase-3-simple-mode
    content: "Phase 3: Simple mode built-in engine (mix, duck, limit, encode, Shoutcast, recording, monitoring, soundboard)"
    status: pending
  - id: cohost-rehearsal
    content: Full show rehearsal in Simple mode on the reference rig, then a remote session
    status: pending
  - id: phase-4-optional-dj-mac-simple
    content: "Phase 4 (optional): try Simple mode with the desk profile on the DJ Mac, shadow-broadcasting beside Advanced mode"
    status: pending
isProject: false
---

# Packaged DJ broadcast runtime

A native Mac app for running Listening Room broadcasts. The app is a client of the **hosted Listening Room API**. It does not package a local station.

## Who this is for

Two audiences, served by different phases:

- **Me, on the DJ Mac.** I already run Audio Hijack, Loopback, Farrago, and an external hardware mix. I want an app that creates the room, runs and links Bridge, serves the library, and gives me a native console. Replacing Audio Hijack is *convenience* for me, not a need.
- **Co-hosts, and remote sessions.** The real motivation. A co-host should be able to run a show on their own Mac when I am not available, and we should be able to broadcast from a simpler setup away from the studio. That setup is a laptop (likely Apple Silicon), one or two USB mics or a small interface, and headphones. These operators cannot be asked to build an Audio Hijack + Loopback + Farrago graph. For them, replacing that graph is the product.

That maps onto two runtime modes in one app:

- **Advanced mode** is for me: the app runs everything Listening Room owns, and Audio Hijack, Loopback, and Farrago keep doing what they do well.
- **Simple mode** is for co-hosts and remote sessions: the app also owns the audio graph.

## Runtime modes

The mode decides one thing: **who owns the audio graph.** Everything else is shared and identical in both modes: the wizard, room create and Bridge link, Navidrome, the playback host, the native console, the room web view, profiles, and Keychain credentials.

| Concern | Advanced mode | Simple mode |
| --- | --- | --- |
| Capture, mix, encode, Shoutcast | Audio Hijack session | Built-in engine |
| Ducking | local-remote Loopback sidechain ([ADR 0109](docs/adrs/0109-local-remote-loopback-sidechain-ducking.md)) | Engine sidechain from strips with **Duck audio?** on |
| TTS and `playUrl` (voicemail, theme audio) | mpv to the configured Loopback/BlackHole device, as today | Engine plays the file on a strip (G6) |
| Soundboard | Farrago over OSC ([ADR 0030](docs/adrs/0030-local-remote-farrago-soundboard.md)) | Engine soundboard; Farrago OSC optional |
| Now Playing to Shoutcast | `Now Playing.txt` read by Audio Hijack | Engine pushes `updinfo` in-process |
| Recording | Audio Hijack | Engine (see [Recording](#recording)) |
| Monitoring | External: desk, interface, or AH | Configurable (see [Monitoring and air source](#monitoring-and-air-source)) |
| Requires | Audio Hijack, Loopback, Farrago installed and configured | macOS 14.2+, mic and System Audio Recording permission |

Implement the seam as an `AudioBackend` in the app with two implementations, `external` (Advanced) and `builtIn` (Simple). The rest of the app talks to the backend, never to Audio Hijack or the engine directly. Bridge config that differs by mode (TTS output device, ducked/dry routing) is written by the backend, not set by hand.

Advanced mode is **a supported mode, not a transitional one.** I can stay on it indefinitely. That has a cost: two audio paths to keep working. Keep the seam narrow so most changes land once.

The wizard picks the mode: "Do you run Audio Hijack, Loopback, and Farrago for this show?" Yes means Advanced, and the app checks those apps and the Loopback Ducking device exist and shows their health. No means Simple. The mode is saved per profile and can be switched between shows, not during one.

## Decisions already made

- Hosted Listening Room only. Do not package a standalone local station (API, Redis, Postgres, web).
- **Two runtime modes, Advanced first.** Advanced uses Audio Hijack, Loopback, and Farrago for audio; Simple uses a built-in engine. Advanced stays supported after Simple ships.
- Native Mac first. Windows is a later second native backend. Do not use Electron as the broadcast/playback runtime.
- Operator UI is a clean native Mac interface: SwiftUI, with AppKit where SwiftUI is thin. No UIKit, no Mac Catalyst.
- Stay on the Spotify Web Playback SDK, not Spotify.app.
- Mixer supports a variable list of voice inputs, each with a **Duck audio?** toggle. New mic strips default ducking on.
- **Monitoring is configurable** in Simple mode (see [Monitoring and air source](#monitoring-and-air-source)). Software monitoring is the target if latency is low enough; otherwise voice monitoring through hardware plus programme through software.
- **Shows are recorded in both modes**: by Audio Hijack in Advanced, by the engine in Simple.
- **Co-hosts have platform-admin accounts**, so they create their own rooms through the same wizard.
- The app can host a web view of the room so broadcast controls and room controls sit side by side. The room view is optional and defaults off, so a dedicated DJ Mac does not join as a phantom admin ([ADR 0278](docs/adrs/0278-optional-console-room-web-view.md)).
- Hoist Bridge Chrome into a native WKWebView playback host if it works the same. Keep Chrome as fallback.
- Do not notarize. No paid Apple Developer Program membership. Sign with a free self-signed certificate (see [Signing](#signing)), not ad-hoc per build.

## Phases

### Phase 1: Advanced mode (for the DJ Mac)

Native SwiftUI app that packages the Listening Room runtime and replaces the `:9876` localhost page as the operator surface. The audio backend is `external`:

- Wizard: platform-admin login, create a Bridge radio room (forces `playbackControllerId: bridge`, default listen/meta URLs), pick sources, optional show, Spotify/TIDAL connect, library folder.
- Supervises local-remote (which supervises Bridge), and Navidrome. Auto-links Bridge after create.
- Native console: room status, Bridge health, sources, Now Playing, standby, segment cues, ducking engine status (today's local-remote Loopback ducking, unchanged).
- Optional room `WKWebView` beside the console. Off by default so the DJ Mac does not join the listener list.
- Health for the external backend: Audio Hijack running, Loopback Ducking device present, Farrago reachable over OSC, TTS output device set.
- Playback still runs in Bridge Chrome. Audio Hijack still captures, mixes, encodes, and records.
- Build the `AudioBackend` seam now, with only `external` implemented, so Simple mode slots in later without reshaping the app.

Coexistence: today Audio Hijack starts local-remote. In Advanced mode the app starts it instead, so the AH session must stop launching it. Document the one-time AH session edit. Quitting the app asks, then stops local-remote, Bridge, and Navidrome. If the app crashes, they keep running and the next launch picks them up.

Nice-to-have: Go Live / Stop in the console starts and stops the Audio Hijack session through its scripting support (G12), so I never switch apps to go on air.

Exit: I run real shows in Advanced mode with no `:9876` tab and no manual Link click.

### Phase 2: playback host (both modes)

- Introduce a `PlaybackHost` interface in bridge-daemon with two implementations: today's Chrome/CDP host and a WKWebView host (G1).
- WKWebView playback runs in a **separate helper app** with its own bundle ID, not in the console process (G2).
- Chrome stays available as a per-service fallback, most likely for YouTube if Premium sign-in fails in WKWebView (G5).
- In Advanced mode, Audio Hijack captures the helper app instead of Chrome. That is an AH source change, nothing more. In Simple mode the engine taps the helper.

Phase 2 is independent of phase 3 except for the tap target (helper bundle ID vs Chrome helper). They can be built in parallel after phase 1.

Exit: a full show where no operator ever sees a Chrome window, with Spotify idle/resume and YouTube working.

### Phase 3: Simple mode (for co-hosts and remote sessions)

Detailed plan: [Simple mode audio engine](simple_mode_audio_engine.plan.md). It wins where the two differ.

Implement the `builtIn` audio backend, replacing Audio Hijack, Loopback, and Farrago for a simple setup:

- Programme capture by process tap (playback helper, TIDAL) and engine-owned file playback (local library, TTS, `playUrl`, soundboard) (G6).
- Variable voice strips with **Duck audio?**, summed sidechain, existing compressor.
- Brickwall limiter, meters, encode, Shoutcast source connect with metadata (G7).
- Show recording (see [Recording](#recording)).
- Monitoring: software monitoring if the reference rig hits the latency bar (G11), otherwise hardware voice monitoring plus software programme.
- Soundboard replaces Farrago; tiles fire from segment cues. Farrago OSC stays an advanced option.
- Silence detection, encoder reconnect, stream health.

Exit: a co-host runs a full rehearsal on the reference rig, then a remote session, with no Rogue Amoeba apps installed.

### Phase 4 (optional): Simple mode on the DJ Mac

Only if and when it becomes more convenient for me. Advanced mode stays available regardless.

- Run Simple mode with the **desk profile** on the DJ Mac (programme out to the desk, air return in, sidechain from desk direct outs).
- **Shadow broadcast:** run Simple mode recording only, or encoding to a test mount, beside Advanced mode during real shows. Compare recordings, levels, metadata, dropouts.
- Switch my default profile only after several clean shadow shows.

## Recommendation

**Yes, the Simple / Advanced split is the right shape.** It is the phased plan with the phases made visible to operators, and it removes the pressure to ever retire Audio Hijack on the DJ Mac.

**Build Advanced mode now.** It is low risk, reuses everything, and helps me on every show. Build the `AudioBackend` seam in phase 1 even though only one backend exists. **Start the gap spikes in parallel.** Commit to Simple mode only after the engine gap spikes pass on the co-host reference rig.

## Spike results (done)

Spikes ran on this M2 Max / macOS 15.7.9 Mac as a software stand-in, not on the Intel DJ Mac. Shoutcast stayed off air. Spike sources live in [`spikes/packaged-dj-runtime/`](spikes/packaged-dj-runtime/README.md); their build scripts stage the apps in `/tmp`.

### Capture, mix, duck, encode

Source: [`spikes/packaged-dj-runtime/broadcast/`](spikes/packaged-dj-runtime/broadcast/BroadcastSpike.swift). Process taps on macOS 14.2+ (`CATapDescription` / `AudioHardwareCreateProcessTap`). Tap Chrome by bundle ID (`com.google.Chrome.helper`); helper PIDs churn.

| Check | Result |
| --- | --- |
| mpv tap | Peak -13.4 dBFS |
| Chrome helper tap | Peak -15.4 dBFS |
| Mic capture | Worked |
| Duck audio? off vs on | Programme RMS -25.2 dB vs -47.2 dB; GR 0.4 vs 22.2 dB; `DUCK_TOGGLE_PASS` |
| Local 128 kbps MP3 encode | Mix mean -16.8 dB, max -8.6 dB |
| Limiter | Live mixes under 0.89 ceiling so limiter idle; offline 8x boost limited to -1.0 dBFS |
| TIDAL tap | Processes tappable (`com.tidal.desktop.player` / helpers); silent because nothing was playing |

Not proven: Intel DJ Mac, Neve / Show Output path, multi-mic interface, live Shoutcast source connect, ICY metadata on air, anything longer than a few minutes.

### WKWebView playback

Source: [`spikes/packaged-dj-runtime/wkwebview-playback/`](spikes/packaged-dj-runtime/wkwebview-playback/WkPlaybackSpike.swift). Loaded Bridge `youtube.html` and `spotify.html` in native WKWebView. No Google Chrome process.

| Check | Result |
| --- | --- |
| YouTube ready / play / pause | Pass. Public embed `jNQXAC9IVRw` |
| YouTube audible tap of `com.apple.WebKit.GPU` | Peak -1.3 dBFS, RMS -19.4 dB |
| Spotify SDK `ready` | About 1 second, no Chrome CDP CORS patch |
| Spotify Connect device | Listed as `LR WKWebView Spike` |
| Spotify play / pause / resume | Pass, including 20s pause then resume |
| Spotify audible tap | Peak 0.0 dBFS, RMS -15.2 dB |
| `__spotifyRecreatePlayer()` | Ready again in about 1 second; replay peak -0.8 dBFS |
| Ready id vs listed Connect id | Same quirk Bridge already handles: after recreate, play the listed id/name |

Still open: YouTube Premium sign-in, token refresh through the live `/device` socket, the 5-minute idle lease from [ADR 0161](docs/adrs/0161-spotify-device-readiness-on-demand.md), and a sticky first play that needed a follow-up resume. The spike drove pages from the spike app directly; it did not prove the daemon can drive them (G1). It loaded only playback pages, so it did not see the shared GPU process problem (G2).

## Simple mode reference rig

The co-host setup that Simple mode is tested and tuned on:

| Part | Reference | Why it matters |
| --- | --- | --- |
| Mac | This MacBook Pro: M2 Max, 32 GB RAM. The co-host Mac is similar (M2, 16 GB) | CPU headroom for playback helper, Node, Navidrome, and the engine (G8); comfortably above the bar |
| macOS | 15.7.9 | Must be 14.2+ for process taps |
| Interface | Focusrite Scarlett 4i4 4th Gen (assumed) | Two mic inputs, so two mic strips, plus line inputs 3-4. Inputs 5-6 are its loopback and must not be used as strips. Direct monitoring is set in the Focusrite Control 2 mixer, so the hybrid monitoring fallback is available |
| Headphones | Wired, from the Scarlett's headphone out | Software monitoring is viable; Bluetooth would rule it out |
| Network | Wi-Fi | Encoder reconnect and stream health are tested on Wi-Fi, not Ethernet (G7) |

Consequences for the spikes:

- G3 (drift) is simpler than the DJ Mac case: one interface clock plus process taps. Run the soak with the Scarlett as both input and monitor output.
- G11 (monitor latency) runs on the Scarlett at 64 and 128 frames. A Scarlett at low buffer sizes is likely to clear the ~10 ms bar, so software monitoring is the expected default. Hybrid uses the Scarlett's Direct Monitor plus programme-only software monitor.
- In hybrid, Direct Monitor must be **off** whenever software monitoring includes voices, or the co-host hears their voice twice (dry, then delayed). The wizard should tell them which way to set it for the chosen monitor mode.
- Run G7's reconnect test over Wi-Fi with a forced drop (turn Wi-Fi off for 10 s mid-stream).

## Gap spikes (to do)

Each spike has a pass bar. A failed spike changes the plan as noted; it does not silently get worked around.

| # | Spike | Phase | Pass bar | If it fails |
| --- | --- | --- | --- | --- |
| G1 | **Daemon ↔ WKWebView control channel.** bridge-daemon drives YouTube and Spotify through `puppeteer-core` (`chrome.ts`, `drivers/youtube.ts`, `spotifyDevice.ts`; ~14 `evaluate`/`goto` sites plus a CDP session). Prototype a local WebSocket RPC from the helper app (`WKScriptMessageHandler` + `evaluateJavaScript`) behind a `PlaybackHost` interface. | 2 | Existing YouTube/Spotify driver tests pass against both hosts; `prepareSpotify`, `ENDED`, seek, volume work | Stay on Chrome for that service |
| G2 | **GPU process isolation.** One app's web views share one `com.apple.WebKit.GPU` process, so tapping it would also capture the room web view (radio stream, SFX, previews) and loop delayed air back onto air. Put playback web views in a helper app with its own bundle ID. | 2 | Tap of the helper captures programme only; room web view audio is absent from the tap with the radio stream playing | Force the room web view's media muted, and treat that as the minimum regardless |
| G3 | **Clock drift soak.** Mix taps, interface inputs, monitor output, and the encoder for 3+ hours. Compare aggregate device with drift correction vs engine-side resampling. | 3 | No underruns or audible drift over 3 h on this Mac with the Scarlett | Pick the other clocking approach; do not ship without a passing soak |
| G4 | **Permission persistence.** TCC (mic, System Audio Recording) and Keychain ACLs bind to code identity; ad-hoc signatures change every build. Sign two successive builds with a self-signed certificate and confirm grants survive. Also check whether Sequoia's periodic "Screen & System Audio Recording" re-consent applies to audio-only taps. | 1 (cert), 3 (taps) | Grants survive an update; no re-consent prompt mid-session | Document a pre-show permission check, and have the engine detect silent taps and alert |
| G5 | **YouTube Premium sign-in in WKWebView.** Google blocks sign-in in many embedded web views. Expect failure. | 2 | Signed-in Premium, ad-free embed playback in the helper | YouTube stays on Chrome (tapped as Chrome helper), or import a session from a real browser |
| G6 | **Engine-owned file playback.** TTS spawns a new mpv per utterance; `playUrl` runs separate ducked and dry mpv players routed by Loopback device (`drivers/urlPlayback.ts`). Per-PID taps on short-lived processes can clip the start. Have the daemon send a path/URL plus strip id to the engine, which decodes and plays it. | 3 | First 50 ms of a TTS clip is intact; ducked vs dry routing is chosen by strip, not by device | Fall back to long-lived mpv players tapped by PID |
| G7 | **Shoutcast protocol.** Confirm rcast.net's DNAS version, source port, auth form, and `updinfo` shape (v2 needs `sid`). Connect, push metadata, drop and reconnect. | 3 | Live source connect with metadata; reconnect inside a few seconds without listeners losing the stream | Use ffmpeg's icecast/shout output or libshout, whichever the host accepts |
| G8 | **Universal builds and Intel budget.** Node is pinned darwin-x64 today ([ADR 0084](docs/adrs/0084-dj-mac-single-zip-supervised-bridge.md)). Build universal Node, local-remote, Navidrome, mpv, ffmpeg; check dylib loading under self-signing. Measure CPU on the Intel DJ Mac with helper web views, Node, Navidrome, and the engine. | 1 (arm64 pack), 3 (budget) | Pack runs on both architectures; Intel DJ Mac stays under ~50% CPU during a show | Drop components from the Intel build (e.g. keep AH there) |
| G9 | **In-app OAuth.** OAuth is server-side ([ADR 0012](docs/adrs/0012-server-side-oauth-no-client-tokens.md)) and binds tokens to a Listening Room session. Run Spotify/TIDAL connect inside the app's web view session so cookies match. | 1 | Connect completes without the operator touching a system browser | Link-code handshake between system browser and app |
| G10 | **Recording crash safety.** Kill the engine mid-recording. | 3 | Recording is playable up to the last few seconds; disk-full warning fires before it stops | Chunked files with a manifest |
| G11 | **Monitor latency on the reference rig.** Measure mic-to-ear latency (input + output buffer + device and safety-offset latency, plus limiter lookahead when post-limiter) at 64 and 128 frames, with a loopback cable to confirm the estimate. Also the desk-profile return path on the DJ Mac. | 3, 4 | Software monitoring at or under ~10 ms mic-to-ear without underruns over a 3 h soak (shares G3) | Default to hybrid: hardware voice monitoring plus software programme |
| G12 | **Audio Hijack scripting.** Can the app start/stop an AH session and read whether it is running, through AH's scripting or Shortcuts support? | 1 | Go Live in the console starts the AH session and the console shows its state | Advanced mode shows AH as running/not running only; operator starts it in AH |

Hardware spikes on the actual DJ Mac (gate optional phase 4, inform phase 3):

1. Confirm macOS version and that taps capture the playback helper, mpv, and TIDAL with audible programme and no dropouts.
2. Confirm external-sum routing on the Neve / Show Output path.
3. Source-connect to the current Shoutcast server with Now Playing metadata (shares G7).
4. A full show rehearsal: underruns, device changes, permission prompts, encoder reconnect.

If the DJ Mac fails on OS version, tap reliability, or encoder auth, the DJ Mac stays in Advanced mode. That does **not** cancel Simple mode: the co-host reference rig is the target, and it is likely newer than the DJ Mac.

## What exists today

```mermaid
flowchart LR
  subgraph playback [Bridge daemon]
    Chrome[Chrome YouTube and Spotify SDK]
    Tidal[TIDAL.app]
    mpv[mpv local library]
    TTS[say plus mpv TTS]
  end
  subgraph rogue [Still operator-built]
    AH[Audio Hijack capture mix encode record]
    Loop[Loopback Ducking]
    Farrago[Farrago]
  end
  subgraph ours [Already ours]
    LR[local-remote ducking OSC UI]
    NP[Now Playing.txt and device POST]
  end
  Chrome --> AH
  Tidal --> AH
  mpv --> AH
  TTS --> AH
  Farrago --> AH
  AH --> Loop
  Loop --> LR
  LR --> AH
  NP --> AH
  AH --> SC[Shoutcast]
  AH --> Rec[Show recording]
```

Bridge daemon owns playback, library RPC, TTS, `playUrl`, and Now Playing writes. It does **not** capture, mix, encode, record, or create virtual devices ([`apps/bridge-daemon`](apps/bridge-daemon), [ADR 0077](docs/adrs/0077-bridge-composite-playback-controller.md), [ADR 0178](docs/adrs/0178-media-bridge-tts-say-output.md)).

local-remote (Rust) already replaced Ableton ducking, Farrago's browser board, segment OSC, Now Playing watch, and Bridge supervision ([ADR 0109](docs/adrs/0109-local-remote-loopback-sidechain-ducking.md), [ADR 0030](docs/adrs/0030-local-remote-farrago-soundboard.md), [ADR 0204](docs/adrs/0204-device-trust-boundary.md)). Its ducking DSP (`daemon/src/ducking/`) already runs real-time on `cpal` + `rtrb`. Audio Hijack starts the process today.

Room create is platform-admin only ([ADR 0071](docs/adrs/0071-admin-platform-identity-for-room-creation.md)). Radio defaults are listener URLs `https://stream1.rcast.net/66341` and metadata `http://live.rcast.net:8678` ([`createRoomFormMachine.ts`](apps/web/src/components/Lobby/createRoomFormMachine.ts)). Those are **not** encoder source passwords. Encoder host/password/mount live only in Audio Hijack today.

Current DJ Mac distribution is an un-notarized Intel zip. After AirDrop the operator runs `xattr -dr com.apple.quarantine` ([ADR 0084](docs/adrs/0084-dj-mac-single-zip-supervised-bridge.md)).

## Feature-by-feature feasibility

**Create a room (radio, Bridge, default Shoutcast listen URLs, creator is admin).** Phase 1. Feasible. The API already does this. The app needs a platform-admin login, `POST /rooms` with `type: radio`, `playbackControllerId: bridge`, the default listen/meta URLs, then the existing Socket.IO admin session. New radio rooms currently default to Spotify playback, so the wizard must force Bridge. Co-hosts have platform-admin accounts, so they use the same create path.

**Run Bridge and connect to the room.** Phase 1. Feasible. Reuse the packed daemon, `/device` socket, and link handshake. Auto-link after create instead of a Link click in the web admin.

**Ask which playback sources to support.** Phase 1. Feasible. Maps to daemon `services` (`youtube`, `local`, `tidal`, `spotify`) and room `metadataSourceIds` ([ADR 0087](docs/adrs/0087-room-bridge-media-source-policy.md)). TIDAL.app stays an external install. Chrome cannot be bundled; it is a detected external install used only as fallback.

**Offer to attach a show.** Phase 1. Feasible. Same optional `showId` as today's create form. Ready shows come from the scheduling API.

**Connect Spotify / TIDAL.** Phase 1. Feasible inside the app's web view session (G9). Spotify Bridge playback also needs Premium and the `streaming` scope ([ADR 0078](docs/adrs/0078-spotify-web-playback-sdk-device.md)).

**Package and serve Navidrome; pick a library folder; point Bridge at it.** Phase 1. Feasible. Ship the official Navidrome binary, write a config with `MusicFolder`, start it on localhost, create a local user, and write Bridge `navidrome.*` plus `musicFolder`. GPL-3.0 requires offering corresponding source if you distribute the binary. First scan of a large library is slow; the UI must show scan progress.

**Write / read Now Playing.** Write is done: Bridge writes `Title:` / `Artist:` / `Album:` and `POST /api/device/now-playing`. In Simple mode the encoder reads the same metadata in-process and pushes Shoutcast `updinfo`. In Advanced mode Audio Hijack keeps reading the text file.

**Run the ducking engine.** Simple mode. The compressor already lives in local-remote. In the engine it ducks the in-process programme bus from a summed sidechain, without Loopback channels. Only strips whose **Duck audio?** is on feed that sidechain.

**TTS, `playUrl`, local library.** Simple mode. Played by the engine from a path or URL the daemon sends (G6). This removes the TTS Loopback/BlackHole hop and the device-based ducked/dry split. Shipping a virtual HAL driver is the wrong default (BlackHole is GPL-restricted, Loopback is commercial). Keep a virtual-device escape hatch only for a source that cannot be tapped.

**Soundboard, replace Farrago.** Simple mode. Engine plays local files; keep the existing `/soundboard` grid; fire tiles from segment cues. Each tile is a strip with its own **Duck audio?**. Farrago OSC stays an advanced option.

**Broadcast to Shoutcast.** Simple mode. Encode MP3 (AAC optional) and speak the DNAS source protocol the host expects (G7). Encoder credentials go in the Keychain, separate from listener URLs. Shoutcast accepts one source at a time, so handoff between my DJ Mac and a co-host is a disconnect then connect; the app should show who is on air and refuse to steal the source without confirmation.

**Voice strips with Duck audio?.** Simple mode. Variable list. Each strip picks a Core Audio input (interface channel, USB mic, other capture device), has gain, a peak meter, and three routing toggles:

- **Mix into air**: on by default. Off makes the strip key-only, for external-sum setups where the desk already mixes that mic.
- **Duck audio?**: on by default for mics. Sends the strip to the sidechain.
- **In monitor**: on by default. Off when hardware direct monitoring already covers that mic.

TTS, voicemail, theme audio, and soundboard use the same strip model. Persist strips and toggles per profile (see below).

**Limit output and show peaks.** Simple mode. Peak/RMS meters on each bus plus a brickwall limiter on the air bus. Proven in the local spike.

**Host the room beside broadcast controls.** Phase 1. A `WKWebView` of the existing web room. Its media must not reach any tap (G2).

**Hoist Bridge Chrome into native UI.** Phase 2. WKWebView helper app, controlled by the daemon over G1's channel.

## Monitoring and air source

Simple mode only; in Advanced mode monitoring stays wherever it is today. Two independent settings, saved per **profile** so my DJ Mac and a co-host laptop each keep their own:

**Air source** (what goes to the limiter, encoder, and recorder):

- **Internal mix** (default). The engine sums programme, voice strips, and sources.
- **External return** (the desk profile). Programme (and optionally TTS/soundboard) goes out a chosen hardware output pair to an external desk. The desk sums it with mics and returns the mix on a chosen input. That input becomes the air source. Mic direct outs come in as key-only strips (Mix into air off, Duck audio? on) so ducking still works. This is how my setup would run in Simple mode.

**Monitor source** (what goes to the chosen headphone/monitor output):

- **Air, post-limiter.** Hear exactly what listeners hear, minus encoder latency. Simplest mental model.
- **Air, pre-limiter.** Skips limiter lookahead, so a few ms lower latency.
- **Hybrid: programme and sources only.** Voice strips excluded from the software monitor; voices are heard through the mic's or interface's own zero-latency headphone output. Lowest voice latency.
- **None.** The desk profile monitors from the desk.

Plus a buffer-size control (64 / 128 / 256 / 512 frames) with the estimated mic-to-ear latency shown in ms, computed from the devices' reported latency, buffer, and safety offset.

**Default rule (from G11):** software monitoring is the target. If the estimated mic-to-ear latency at a buffer that does not underrun is at or under ~10 ms, default to software (post-limiter, or pre-limiter if that is what gets under the bar). If not, default to hybrid, which needs a mic or interface with a headphone output; the wizard asks whether there is one and warns if there is not.

The wizard asks "Do you have a mixing desk?" and picks a starting profile: no desk means internal mix + the default rule above; desk means external return + no monitor. Everything stays editable after.

## Recording

Audio Hijack records shows today and keeps doing so in Advanced mode. In Simple mode the engine must record too.

- **What:** the air bus, post-limiter, the same signal as the encoder input. Optional: isolated per-strip stems for editing.
- **Format:** lossless (WAV or CAF, 48 kHz) by default, with an option to also save the encoded MP3 exactly as aired.
- **When:** starts with Go Live by default; a separate Record control allows recording without broadcasting (rehearsals, pre-records).
- **Independent of the encoder.** A Shoutcast drop never stops the recording.
- **Crash-safe:** periodic header flush or chunked files (G10). Free-space check before start and a warning while recording.
- **Naming and location:** a chosen folder; files named by show title (from `showId`) and start time.
- **Markers (nice-to-have):** a sidecar cue sheet of track changes from Now Playing and segment cues from `/device`, for chaptering and episode notes.

## Process model and engine host

- **SwiftUI app**: wizard, console, room web view. Can crash without taking audio off air. Quitting stops the services it started.
- **Playback helper app** (phase 2): WKWebView YouTube and Spotify hosts, own bundle ID, tapped as a unit.
- **bridge-daemon** (Node): unchanged role, gains `PlaybackHost`.
- **Engine** (Simple mode only): separate process from the UI, for crash isolation. Recommendation: grow local-remote (Rust) into the engine, reusing `ducking/dsp.rs` and its real-time `cpal` + `rtrb` path, with process taps through `objc2` / Core Audio bindings. The Swift app talks to it over local-remote's existing HTTP/WebSocket API. Alternative: a Swift Core Audio engine with the DSP ported. Decide in the phase 3 ADR after G3 and G6.
- **Navidrome**: supervised child.

The app supervises all of these, restarts crashed children, and shows their health.

## Bridge and DJ Mac capabilities the app must carry

Existing behavior a packaged app still has to carry, or explicitly drop:

- YouTube playback, including Premium sign-in to avoid ads
- TIDAL CDP playback
- Spotify Web Playback SDK device, token lease, and `prepareSpotify`
- Local library search, browse, covers, playlist grants, public URL tags
- Track previews (`ffmpeg` clips, [ADR 0103](docs/adrs/0103-physical-media-track-previews.md))
- `playUrl` for show voicemail and segment theme audio ([ADR 0212](docs/adrs/0212-show-voicemail.md), [ADR 0242](docs/adrs/0242-segment-theme-audio.md))
- TTS voice list and Burner Phone `speak`
- Transport: play, pause, stop, seek, volume, `ENDED` auto-advance
- Device trust: `DEVICE_INGRESS_SECRET`, link code, per-room device token
- Standby, room list, capabilities, Bridge health
- Segment cues from `/device` (they no longer fire Farrago tiles: ADR 0279)
- Supervision, crash restart
- YouTube static host on `:18765`
- **Show recording** (today Audio Hijack)

New for a co-host product:

- Platform admin login and `DEVICE_INGRESS_SECRET` provisioning
- Encoder source credentials in Keychain, separate from listener URLs
- Mic permission, System Audio Recording permission, device hot-plug, and a pre-show check that all are granted and taps are not silent
- Configurable monitor and air source per profile
- Encoder reconnect, silence detection, stream health, on-air ownership
- Apple Silicon plus Intel builds
- Self-signed install with one documented first-run Gatekeeper step
- An update path that does not reset permissions (G4) — Sparkle works without notarization (EdDSA-signed appcast)

## Hard constraints

- Process taps need macOS 14.2+. Co-host Macs must meet that; confirm the DJ Mac does.
- A denied System Audio Recording grant can return success and silence. The engine treats sustained digital silence on a tap as a fault and alerts.
- TIDAL is a closed app; it is tapped. YouTube/Spotify are tapped as the playback helper (phase 2) or Chrome helper (fallback).
- Broadcast reliability beats feature count. Underruns, device changes, and permission loss are show-ending.
- Do not put Spotify playback inside Electron ([ADR 0077](docs/adrs/0077-bridge-composite-playback-controller.md)). WKWebView is a different host and passed the local spike.

## Native Mac UI

UIKit is the iPhone/iPad toolkit, and Mac Catalyst is the wrong host for a new DJ console. Build a native macOS target:

- SwiftUI for the wizard, mixer strips, settings, profiles, and most operator chrome
- Standard system controls: `Toggle` for **Duck audio?** / Mix into air / In monitor, `Picker` for devices and monitor source, `Slider` for gain, `Button` for Go Live / Record / Stop, `Form` and `NavigationSplitView` for setup vs show
- AppKit / `NSViewRepresentable` only where needed: `WKWebView`, custom peak meters, window behavior SwiftUI does not cover
- System materials, SF Symbols, current macOS control look
- Keyboard shortcuts and menu bar commands for Go Live, Record, and soundboard tiles

Keep web views for the Listening Room UI and the playback hosts. Do not rebuild the room in SwiftUI. The `:9876` localhost page stays available for debugging but is no longer the operator surface.

## Signing

No paid Apple Developer Program membership, no Developer ID, no notarization, no Mac App Store.

Sign the app, helper, and nested binaries with a **free self-signed code-signing certificate** (created once in Keychain Access, kept with the build machine). Unlike ad-hoc signing, this gives every build the same designated requirement, so mic, System Audio Recording, and Keychain grants survive updates (G4). Ad-hoc signing would re-prompt or silently drop grants on each new build, which is exactly the silent-tap failure above.

A copied or AirDropped app is still quarantined. First launch needs the same class of Gatekeeper override today's zip uses: `xattr -dr com.apple.quarantine`, or System Settings → Privacy & Security → Open Anyway. Document that once in the install notes, written for a co-host, not for me.

Usage strings for mic (`NSMicrophoneUsageDescription`) and system-audio capture (`NSAudioCaptureUsageDescription`) belong in `Info.plist`. Those prompts are independent of notarization.

## ADRs to write

Per CLAUDE.md, before implementing each phase:

- **Phase 1:** native app shell with Simple / Advanced runtime modes and the `AudioBackend` seam (SwiftUI, supervises local-remote, Navidrome bundle); self-signed signing identity. Partially supersedes [0084](docs/adrs/0084-dj-mac-single-zip-supervised-bridge.md) (distribution, Audio Hijack as entrypoint) and [0079](docs/adrs/0079-bridge-daemon-local-control-ui.md) (operator UI).
- **Phase 2:** `PlaybackHost` abstraction and WKWebView helper app. Amends [0078](docs/adrs/0078-spotify-web-playback-sdk-device.md) (where the SDK runs) and [0077](docs/adrs/0077-bridge-composite-playback-controller.md).
- **Phase 3:** Simple mode engine host and process taps; strip model with Duck audio? / Mix into air / In monitor; monitor and air source profiles; recording; engine-owned TTS/`playUrl` playback. Amends [0109](docs/adrs/0109-local-remote-loopback-sidechain-ducking.md) (Loopback ducking stays for Advanced mode only), amends [0178](docs/adrs/0178-media-bridge-tts-say-output.md) (TTS output device), [0212](docs/adrs/0212-show-voicemail.md) / [0242](docs/adrs/0242-segment-theme-audio.md) (ducked/dry routing), and [0030](docs/adrs/0030-local-remote-farrago-soundboard.md) (Farrago required only in Advanced mode).

## Open questions

- None for the reference rig.

Settled:

- Reference rig: this M2 Max MacBook Pro, Focusrite Scarlett 4i4 4th Gen, wired headphones, Wi-Fi (see [Simple mode reference rig](#simple-mode-reference-rig)).
- Co-hosts have platform-admin accounts.
- Monitoring: software if latency is very low, else hardware voice plus software programme (default rule above).
- Hosts in **different** places (network voice between hosts) is out of scope.

## Out of scope

- Live / RTMP rooms and MediaMTX
- Jukebox rooms
- Replacing the listener web app
- Windows / Linux DJ machines
- Multi-location remote co-hosting (network audio between hosts)
- A general-purpose Audio Hijack session editor
- Mac App Store distribution
- Developer ID signing and notarization
- UIKit / Mac Catalyst operator UI
- Rebuilding the Listening Room web app in SwiftUI
