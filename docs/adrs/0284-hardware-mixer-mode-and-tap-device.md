# 0284. Simple mode can use a hardware mixer, and the process tap has its own device

**Date:** 2026-12-23
**Status:** Accepted

## Context

On the DJ Mac, ducked music goes out to a hardware mixer, which adds the mics. Its mix comes back into the same interface and goes on air. The mics also reach the Mac separately, only to duck the music. The Simple mode engine ([0281](0281-simple-mode-audio-engine-process.md)) could only put its own mix on air.

The delay from a mic to the headphones also mattered. Measured with a click through a loopback device, a combined device with a process tap in it takes 48 ms at 128 samples. Without the tap it takes 5.3 ms. macOS adds 1,024 samples to the input and the output of any combined device that has a tap, whatever the buffer size.

## Decision

1. **Tap device** — The process tap is on a private combined device of its own, beside the one with the output and the mic. Its callback passes the music to the mixer through a ring buffer. Both devices follow the output's clock, so the music is not resampled. Only the music is late, by an estimated 65 ms. This replaces the single combined device in 0281, item 4.
2. **Hardware mixer** — An option in Simple mode, off by default. Music and clips go out on a chosen pair of outputs, before the limiter. A chosen pair of inputs is the only thing that reaches the limiter, the broadcast, and the recording.
3. **Mics** only duck the music. They never go out, whatever their switches say.
4. **One interface** carries the outputs, the return, and the mics, so there is one clock. It is saved apart from the headphones and mic, so turning the option off brings those back.
5. **Never something else** — Without the interface or the return, listeners get silence and the co-host gets a warning. The engine does not put its own mix on air instead, or use another device.
6. **Sample rate** — With a hardware mixer the engine follows the interface's rate and does not change it, because that clock may drive other gear.
7. **Buffer** — 32, 64, 128 (default), or 256 samples. The status reports the size in use, the delay macOS reports, and how often audio was skipped.
8. **Fixed on air** — The hardware mixer settings and the buffer cannot change while on air or recording. A mic cannot use an input that carries the return.

## Consequences

- A mic is heard about 43 ms sooner in every Simple mode setup.
- Music starts, stops, and seeks about 65 ms after the player does.
- A second callback runs. If either stops, the engine reopens both devices.
- macOS makes tapped music quieter when the Mac plays through more than two channels, by half the channel count. The app warns and does not correct it. An interface with 32 outputs should not be the Mac's sound output.
- The reported delay does not include the hardware mixer.
- Not yet tested on the DJ Mac's interface.

## See also

- [0281](0281-simple-mode-audio-engine-process.md)
- [0283](0283-going-live-from-the-audio-engine.md)
- `.cursor/plans/simple_mode_audio_engine.plan.md`
