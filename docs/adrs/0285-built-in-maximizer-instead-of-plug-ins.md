# 0285. Built-in maximizer instead of plug-in hosting

**Date:** 2026-12-23
**Status:** Accepted

## Context

The mix from a hardware mixer comes back quieter than people expect from a stream. In Audio Hijack, Ozone 9 Maximizer raised it, with a threshold of -3.3 dB and a ceiling of -0.6 dB. Simple mode's engine ([0281](0281-simple-mode-audio-engine-process.md)) only had a limiter for rare peaks. Used all the time, it added about 1% distortion to bass.

Hosting plug-ins would allow Ozone itself, but a plug-in can crash or stall the program it runs in. That needs another process, a scanner, windows, and saved plug-in state. Every co-host would also need a licence.

## Decision

1. **Maximize is built in.** It has the threshold and ceiling of a maximizer plug-in, so numbers carry over: the mix is raised until the threshold lands on the ceiling, and anything above is limited. It is off by default, which leaves a -1 dB peak limiter.
2. **One limiter does both.** It looks about 5 ms ahead. It recovers in 50 ms from one peak, and more slowly under a run of them, so the gain does not follow each wave of a bass note.
3. **Air only.** It changes the broadcast and recordings. Headphones and the feed to a hardware mixer are taken before it.
4. **Loudness is shown** as short-term LUFS (ITU-R BS.1770), measured after the limiter.
5. **If a show ever needs a plug-in:** Audio Units only, in a separate process on the air path, with this limiter always last.

## Consequences

- No licence or install for co-hosts, and nothing third-party can stop a show.
- It matches Ozone's level, not its sound.
- Air and recordings are about 4 ms later than before.
- Peaks between samples are not measured, so a player or the MP3 encoder can go slightly over the ceiling.

## See also

- [0284](0284-hardware-mixer-mode-and-tap-device.md)
- `.cursor/plans/simple_mode_audio_engine.plan.md`
