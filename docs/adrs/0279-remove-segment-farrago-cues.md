# 0279. local-remote no longer fires Farrago tiles from segments

**Date:** 2026-12-21
**Status:** Accepted

## Context

`local-remote` watched `/device` for `segment` events and sent the OSC path that `features.osc.segmentMap` gave for that segment ([0209](0209-segment-cue-delivery.md), [0204](0204-device-trust-boundary.md)). It was used almost only for segment theme songs. Themes are now uploaded in the Scheduler and played by Media Bridge ([0242](0242-segment-theme-audio.md)). Keeping both meant a map to maintain on each Mac, a second socket to monitor, and a theme that could play twice.

## Decision

1. Remove the segment socket, `segmentMap`, `defaultArgs`, the segment picker, and the segment status fields from `local-remote`. Remove the mapping and its checks from the DJ console.
2. Older config files still load. The removed keys are ignored, and are dropped the next time the config is saved.
3. The Farrago soundboard ([0030](0030-local-remote-farrago-soundboard.md)) stays, fired by hand. OSC settings stay because the soundboard uses them.
4. The API keeps sending `segment` events on `/device` and keeps `GET /api/device/active-segment`. Installed DJ Mac packs still use them, and later console phases plan to read cues for recording markers ([0275](0275-native-broadcast-console-runtime-modes.md)).

## Consequences

- A theme is set in one place and works on any Mac running Bridge.
- A segment whose theme existed only as a Farrago tile is silent until its audio is uploaded in the Scheduler.
- `local-remote` no longer opens a socket to the API. It only posts Now Playing.
- **Supersedes** the Mac half of [0209](0209-segment-cue-delivery.md) (decision 3 and the replay rule in 4) and decision 3 of [0242](0242-segment-theme-audio.md).
- Once no installed pack listens for `segment`, the API delivery can be removed too.

## See also

- [0242](0242-segment-theme-audio.md)
- [0209](0209-segment-cue-delivery.md)
- [0030](0030-local-remote-farrago-soundboard.md)
