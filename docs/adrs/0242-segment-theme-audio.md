# 0242. Segment theme audio

**Date:** 2026-12-02
**Status:** Partially superseded by [0279](0279-remove-segment-farrago-cues.md) (decision 3: the Farrago segment map is gone) and [0282](0282-clips-through-the-audio-engine.md) (Simple mode plays it in the audio engine)

## Context

Segment theme songs today fire only through `local-remote`'s per-Mac `features.osc.segmentMap` pointing at Farrago tiles ([0025](0025-local-remote-rust-daemon.md), [0030](0030-local-remote-farrago-soundboard.md), [0204](0204-device-trust-boundary.md), [0209](0209-segment-cue-delivery.md)). That keeps theme configuration out of the Scheduler and gives the server no visibility into whether Farrago played anything.

[ADR 0212](0212-show-voicemail.md) added the generic bridge `playUrl` RPC, which plays an `https://` audio file on the DJ Mac's ducked sidechain (`tts.audioDevice`) without pausing programme playback. Because the DJ Mac pack supervises `local-remote` and `bridge-daemon` together ([0084](0084-dj-mac-single-zip-supervised-bridge.md)), requiring the bridge for segment themes does not drop an operating mode shows actually use.

## Decision

1. **Segment column & public CDN storage** — Add nullable `theme_audio_url` (`themeAudioUrl`) to the `segment` table, mirroring `image_url` ([0195](0195-segment-image-streaming-cover.md)). Platform admins upload or remove a segment's theme audio in the Scheduler via `POST /api/scheduling/segments/:id/theme-audio` and `DELETE /api/scheduling/segments/:id/theme-audio`. Accepted audio files (MP3, WAV, OGG, M4A, capped at 10 MB) are content-addressed in the public asset bucket under `media/segments/audio/v1/{sha256}.{ext}` with immutable cache headers and served from the asset CDN. No presigned GET is needed.

2. **Activation playback with programme hold** — When `activateRoomSegment` activates a segment with a `themeAudioUrl`, `playSegmentThemeAudio` (fire-and-forget) pauses the room playback controller if it is playing (writing `userPause` so the advance job does not idle-start — [0211](0211-user-pause-and-play-start-hold.md)), then calls `playUrlOnBridge` with `{ url: segment.themeAudioUrl, mode: "replace", duck: true }` on the same `tts.audioDevice` sidechain as voicemail. It polls URL `getPlayback` until the sting finishes (or a 5-minute cap), then resumes programme and clears `userPause` only if this activation still owns the theme hold and the admin has not already resumed. If programme was already paused, it is left alone. Playback is best-effort: RPC errors or a disconnected bridge are logged and do not fail segment activation; a failed `playUrl` after pause still resumes. There is no admin-browser fallback and no replay on `/device` reconnect snapshots.

3. **Farrago OSC map unchanged** — `SEGMENT_ACTIVATED` and `/device` `segment` cues are unchanged. Having a `themeAudioUrl` does not suppress `local-remote`'s `segmentMap`; operators remove the Farrago tile mapping when moving a segment to a theme URL.

## Consequences

- Theme songs are authored and previewed in the Scheduler alongside segment metadata, with no per-Mac `config.json` edits.
- Theme stings share the single ducked `mpv` sidechain with voicemail and TTS; `mode: "replace"` cuts off whichever of those is currently playing on that bus. Programme audio is paused for the sting so the bed is not heard underneath (unlike voicemail, which ducks only).
- A segment that still has both a `themeAudioUrl` and a `local-remote` `segmentMap` entry will play both until the operator removes the tile mapping.
- Requires a DJ Mac pack that supports `playUrl` and a configured `tts.audioDevice`.

## See also

- [0030](0030-local-remote-farrago-soundboard.md), [0084](0084-dj-mac-single-zip-supervised-bridge.md), [0195](0195-segment-image-streaming-cover.md), [0204](0204-device-trust-boundary.md), [0209](0209-segment-cue-delivery.md), [0211](0211-user-pause-and-play-start-hold.md), [0212](0212-show-voicemail.md)
