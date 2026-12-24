# 0281. Simple mode audio engine as its own process

**Date:** 2026-12-22
**Status:** Partially superseded by [0284](0284-hardware-mixer-mode-and-tap-device.md) (the taps have a device of their own), [0287](0287-soundboard-remote-on-the-network.md) (the soundboard page is on the network), and [0288](0288-mac-app-without-advanced-mode.md) (the app has no other mode)

## Context

Simple mode replaces Audio Hijack, Loopback, and Farrago with a built-in mixer so a co-host can run a show with Listening Room.app, a mic, and headphones ([0275](0275-native-broadcast-console-runtime-modes.md)). Advanced mode keeps Loopback ducking in `local-remote` ([0109](0109-local-remote-loopback-sidechain-ducking.md)).

The parent packaged-runtime plan grew `local-remote` into that mixer. A `local-remote` restart would then take a show off air. Chrome's bundle ID also matches the co-host's own Chrome, so a tap on the app name would broadcast other tabs, including the room stream.

Stage 0 compared two clock methods on this Mac. Both ran without dropouts. Every device available shared one clock, so drift is still unmeasured until the Scarlett is connected.

## Decision

1. **Process** — Simple mode's mixer is `apps/audio-engine`, a Rust program the console supervises the same way it supervises `local-remote` and Navidrome. The engine keeps strips, routing, and device state. The app and Bridge send it commands. It listens on `127.0.0.1` only. Every call needs a token, which the console creates for each launch and passes in a private file, because arguments are visible to other programs. The engine saves its devices, strips, and gains, so a restart after a crash does not reopen a muted mic. A crash or restart of `local-remote` or the console must not stop the engine.
2. **Shared DSP** — The sidechain compressor lives in `packages/audio-dsp`. `local-remote` uses that crate for Advanced mode Loopback ducking, with the same defaults and tests as [0109](0109-local-remote-loopback-sidechain-ducking.md). Simple mode uses the same compressor on in-process buses.
3. **Taps** — Capture the processes Bridge started, not an app name. Bridge reports Chrome, library mpv, and TIDAL process IDs on `/api/status`. The engine taps Chrome and mpv by walking those process trees, and taps TIDAL as an app because Bridge may attach to a copy that is already open. Taps use `mutedWhenTapped`, so music reaches the headphones only through the engine. When a helper process returns, the engine updates the tap in place.
4. **Clocks** — The monitor output is the master clock. Stage 1 builds one private aggregate device of that output, the mic input, and the taps, with drift correction on the mic and the taps. If Stage 0 S1 on the Scarlett fails this method, switch to resampling inside the engine. The engine asks the devices for 48 kHz, and follows the device when it cannot run at that rate. If the mic goes away, music continues and that strip shows a fault. It never switches to a different mic than the one chosen. If the monitor output goes away, another output supplies the clock but stays silent, so the mix goes on and nothing plays from speakers beside an open mic. A changed device means the engine reopens its devices, which interrupts the sound for about half a second.
5. **Realtime** — The audio callback never allocates, frees, locks, logs, or does file or network work. Control, device watching, and HTTP run on other threads. Parameters reach the callback through `ArcSwap`, and the writer keeps replaced ones until no callback holds them.
6. **Recording** — The callback copies the post-limiter mix into a 10-second ring buffer, and one recorder thread writes it to disk, so a slow or full disk never touches the mix. The file is 48 kHz 24-bit CAF with an open-ended audio chunk, which plays after a crash without repair. A marker file beside the engine's state lets an engine restarted within two minutes carry on in a new file. Recording stops with 200 MB free.
7. **Advanced mode** — Unchanged. The console starts the engine only in Simple mode. Loopback ducking stays the Advanced path.

This amends [0109](0109-local-remote-loopback-sidechain-ducking.md): Loopback ducking remains for Advanced mode only. This amends [0275](0275-native-broadcast-console-runtime-modes.md): the Simple backend is this engine process, behind the existing `AudioBackend` seam.

Clip playback is in [0282](0282-clips-through-the-audio-engine.md). Broadcasting is in [0283](0283-going-live-from-the-audio-engine.md). The soundboard is a later stage of the Simple mode audio engine plan.

## Consequences

- A `local-remote` restart no longer has to end Simple mode monitoring.
- Two ducking hosts exist: Loopback in Advanced mode, in-process buses in Simple mode. The compressor code is shared.
- The clock method is provisional until S1 runs on the Scarlett.
- Process taps need System Audio Recording permission, attributed to Listening Room when the app starts the engine ([0276](0276-self-signed-console-signing-identity.md)).
- The DJ Mac pack may carry the engine binary. Advanced mode does not start it.

## See also

- [0275](0275-native-broadcast-console-runtime-modes.md)
- [0109](0109-local-remote-loopback-sidechain-ducking.md)
- [0276](0276-self-signed-console-signing-identity.md)
- `.cursor/plans/simple_mode_audio_engine.plan.md`
