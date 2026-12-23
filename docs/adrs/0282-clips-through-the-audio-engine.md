# 0282. Speech, voicemail, and themes play through the audio engine in Simple mode

**Date:** 2026-12-22
**Status:** Partially superseded by [0288](0288-mac-app-without-advanced-mode.md) (the environment chooses the player, not the saved config)

## Context

Bridge plays speech ([0178](0178-media-bridge-tts-say-output.md)), voicemail ([0212](0212-show-voicemail.md)), and segment themes ([0242](0242-segment-theme-audio.md)) with mpv on an output device that Audio Hijack picks up. Simple mode has no such device ([0281](0281-simple-mode-audio-engine-process.md)), so those clips missed the mix, the ducking, and the recording.

The server polls `getPlayback` to know when a theme is over and the room's music can come back. A wrong answer leaves a room silent.

## Decision

1. **Engine players** — The audio engine has three clip players: `speech`, `ducked` (voicemail and themes), and `dry`. Each has its own strip, and the first two duck the music. mpv decodes a clip to memory, and the audio callback reads it from there.
2. **One contract, two players** — Bridge's `ClipPlayer` interface is implemented by its own mpv players and by the engine. `clipPlayers.contract.test.ts` runs the same checks on both with real audio. It is opt-in, because it needs a Mac and a silent output device.
3. **Choosing a player** — `audioEngine: { url, tokenFile }` in the Bridge config selects the engine. The Mac app sets it in Simple mode, removes it in Advanced mode, and checks it on every poll. Bridge reads it on every call, so a change needs no restart. `tts.audioDevice` is kept for Advanced mode.
4. **Failing closed** — While the engine cannot play, `speak` and `playUrl` return an error and `getPlayback` answers `observed: false`, both of which end a theme's hold on the music. A clip that stops moving for five seconds is dropped for the same reason.
5. **Unchanged** — The RPC protocol, the server, and the web app. Advanced mode plays clips as before.

## Consequences

- Clips are in the recording, and later in the broadcast, with a level of their own.
- A clip uses about 23 MB of memory a minute while loaded, and plays for ten minutes at most.
- On headphones that cannot run at 48 kHz, clips are resampled simply, with some loss of treble quality.
- Bridge sends the engine's token only to 127.0.0.1.

This amends [0178](0178-media-bridge-tts-say-output.md), [0212](0212-show-voicemail.md), and [0242](0242-segment-theme-audio.md) for Simple mode.

## See also

- [0281](0281-simple-mode-audio-engine-process.md)
- [0280](0280-bundled-audio-only-mpv-and-ffmpeg.md)
- `.cursor/plans/simple_mode_audio_engine.plan.md`
