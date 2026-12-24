# 0294. The final mix can go to a virtual device

**Date:** 2026-12-24
**Status:** Accepted

## Context

The co-host wanted the show's sound in a screen recording made with macOS's own recorder, which records only from a microphone. What goes on air never reached an audio device. Capturing the audio engine's own output gives the headphone mix, or in hardware mixer mode what goes out to the hardware mixer.

A local HTTP stream of the mix was considered. It suits ffmpeg and OBS, but not a program that can only choose a microphone.

## Decision

1. **A copy of what goes on air** is played into a virtual device that the co-host chooses, such as BlackHole or Loopback. It is the same audio as the recording and the broadcast, after the maximizer, and runs whether or not either is on. Off by default.
2. **A device and callback of its own.** A private combined device joins the headphones, as the clock, with the virtual device. A ring buffer carries the mix to it. This is how the process tap works ([0284](0284-hardware-mixer-mode-and-tap-device.md)), so nothing drifts and the engine does not resample.
3. **It cannot disturb the show.** It opens, closes, fails, and retries without reopening the mixer's devices, so it can be changed on air.
4. **Only devices with two inputs and two outputs** can be chosen. Speakers would play the open mics. The device used for listening, the mic, or the hardware mixer is refused, because the mix would be heard twice or feed back into itself.
5. **The app does not install a virtual device.** That needs an administrator and a driver that has to be kept up to date.

## Consequences

- Any program that may use the microphone can record the mix from that device, including open mics.
- The co-host has to have a virtual device.
- An interface with spare channels is offered too. The mix then plays from its first two outputs.
- The copy is about 40 ms late, estimated from the buffers.

## See also

- [0281](0281-simple-mode-audio-engine-process.md), [0283](0283-going-live-from-the-audio-engine.md)
