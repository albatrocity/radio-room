# Audio engine

The mixer for the Mac app's Simple mode ([ADR 0281](../../docs/adrs/0281-simple-mode-audio-engine-process.md)). It captures the players Bridge started, adds mic strips, ducks the music under them, and plays the result to the headphones. It is not on air yet: recording, clips, and broadcasting are later stages of [the plan](../../.cursor/plans/simple_mode_audio_engine.plan.md).

It needs macOS 14.2 or later.

## Code

| File | Job |
| --- | --- |
| `native/hal.m`, `src/hal.rs` | Core Audio: devices, process taps, the combined device, and its callback |
| `src/host.rs` | Keeps the right devices open as they come and go. Holds the audio callback |
| `src/mixer.rs` | Strips, ducking, limiter, meters. No Core Audio, so tests run without hardware |
| `src/settings.rs` | What the co-host chose, saved to disk and passed to the callback |
| `src/bridge.rs` | Reads player process IDs from Bridge |
| `src/api.rs` | Control API |

The compressor and limiter are in [`packages/audio-dsp`](../../packages/audio-dsp), which `local-remote` also uses.

## Run

```bash
npm test -w audio-engine
```

```bash
npm run build -w audio-engine
```

`audio-engine --token-file PATH [--state-file PATH] [--listen 127.0.0.1:18767] [--bridge URL]`

macOS gives the microphone and system audio permissions to the app that starts the engine. Started from a terminal without the system audio permission, it runs but hears no music: `programmeSilent` becomes true after five seconds, and the log says recording is not allowed.

`--offline --programme FILE --voice FILE --out FILE` mixes raw 48 kHz 32-bit float files without any devices. The programme and output are stereo; the voice is mono.

## Control API

Every call needs `Authorization: Bearer <token>`.

| Call | What it does |
| --- | --- |
| `GET /api/status` | Devices in use, faults, settings, strips, and meters |
| `GET /api/devices` | Devices to choose from |
| `GET /api/meters` | Levels only |
| `PUT /api/config` | `monitor`, `mic` (name or UID, empty for the Mac's default), `programmeGain` |
| `PUT /api/strips/{0-7}` | `input` (from 1, 0 for unused), `gain`, `mute`, `mixIntoAir`, `duckAudio`, `inMonitor` |

A strip with an `input` but `present: false` has lost its mic. `monitorDevice` is null while the chosen monitor is missing.
