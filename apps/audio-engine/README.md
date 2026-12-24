# Audio engine

The mixer for the Mac app ([ADR 0281](../../docs/adrs/0281-simple-mode-audio-engine-process.md)). It captures the players Bridge started, adds mic strips, ducks the music under them, and plays the result to the headphones. It also plays the speech, voicemail, and segment themes that Bridge sends ([ADR 0282](../../docs/adrs/0282-clips-through-the-audio-engine.md)), records the mix, and broadcasts it ([ADR 0283](../../docs/adrs/0283-going-live-from-the-audio-engine.md)). What is left to build is in [the plan](../../.cursor/plans/simple_mode_audio_engine.plan.md).

It needs macOS 14.2 or later.

## Code

| File | Job |
| --- | --- |
| `native/hal.m`, `src/hal.rs` | Core Audio: devices, process taps, the combined device, and its callback |
| `src/host.rs` | Keeps the right devices open as they come and go. Holds the audio callback |
| `src/mixer.rs` | Strips, ducking, limiter, meters. No Core Audio, so tests run without hardware |
| `src/music.rs` | Carries the players' sound from the tap's device to the mixer |
| `src/clips.rs` | Decodes clips with mpv and plays them. Queue, pause, seek, and end of clip |
| `src/remote.rs`, `ui/soundboard.html` | The soundboard page for other devices on the network |
| `src/board.rs` | The soundboard: its tiles, which stay in memory, and what is playing ([ADR 0286](../../docs/adrs/0286-built-in-soundboard.md)) |
| `src/live.rs` | Hands values to the audio callback without locks |
| `src/recorder.rs` | Writes the limited mix to disk, on its own thread |
| `src/air.rs` | Carries the limited mix out of the audio callback, to the recorder and the broadcast |
| `src/send.rs` | Plays the limited mix into a virtual device, for programs that record from a microphone |
| `src/broadcast.rs` | Encodes with ffmpeg, holds the connection, reconnects, and reports trouble |
| `src/station.rs` | The Shoutcast login, titles, and stats page |
| `src/settings.rs` | What the co-host chose, saved to disk and passed to the callback |
| `src/bridge.rs` | Reads player process IDs and the current track from Bridge |
| `src/api.rs` | Control API |

The compressor and limiter are in [`packages/audio-dsp`](../../packages/audio-dsp), which `local-remote` also uses.

## Run

```bash
npm test -w audio-engine
```

```bash
npm run build -w audio-engine
```

`audio-engine --token-file PATH [--state-file PATH] [--listen 127.0.0.1:18767] [--remote-listen 0.0.0.0:9877] [--bridge URL] [--mpv PATH] [--ffmpeg PATH]`

Without `--mpv` or `--ffmpeg` it uses the copy beside it, then Homebrew's.

macOS gives the microphone and system audio permissions to the app that starts the engine. Started from a terminal without the system audio permission, it runs but hears no music: `programmeSilent` becomes true after five seconds, and the log says recording is not allowed.

`--offline --programme FILE --voice FILE --out FILE` mixes raw 48 kHz 32-bit float files without any devices. The programme and output are stereo; the voice is mono.

## Control API

Every call needs `Authorization: Bearer <token>`.

| Call | What it does |
| --- | --- |
| `GET /api/status` | Devices in use, faults, settings, strips, and meters |
| `GET /api/devices` | Devices to choose from |
| `GET /api/meters` | Levels only |
| `PUT /api/config` | `monitor`, `mic` (name or UID, empty for the Mac's default), `programmeGain`, `bufferFrames` (32, 64, 128, 256), `desk`, `deskInterface`, `deskOutput`, `deskReturn`, `send`. 409 with the reason if refused |
| `PUT /api/ducking` | `enabled`, `thresholdDb`, `maxReductionDb`, `releaseMs`, `attackMs`, `ratio`, `kneeDb`, `lowCutHz`. `reset: true` goes back to the defaults first. Works on air |
| `PUT /api/loudness` | `maximize`, `thresholdDb`, `ceilingDb`. Changes air and recordings only. Works on air |
| `PUT /api/strips/{0-7}` | `input` (from 1, 0 for unused), `gain`, `mute`, `mixIntoAir`, `duckAudio`, `inMonitor` |
| `PUT /api/strips/{speech,ducked,dry,soundboard}` | The same for a clip player or the whole soundboard, without `input`. `duckAudio` does nothing for the soundboard, because each tile has its own |
| `GET /api/clips/{player}` | `state`, `progressMs`, `durationMs`, `observed`, `problem`, and `ready` |
| `GET /api/soundboard` | `folder`, `sets` (`id` and `name`), and `tiles`, in order of set and `cell`, with `playing`, `positionSeconds`, and `problem` |
| `POST /api/soundboard/tiles` | Add `file`, already copied into `folder`, with a `name`, `color`, and `set`. The file name is the tile's ID. It goes on the first empty square from `cell` on, or after the last tile |
| `PUT /api/soundboard/tiles/{file}` | `name`, `color`, `emoji` (up to 96 bytes, room for two), `set`, `gain`, `duckAudio`, `mode` (`once`, `loop`, `hold`) |
| `PUT /api/soundboard/cells` | Move tiles: the new square of each one, by file. Squares count from 0 in rows of 6. Refused if two tiles would share one |
| `POST /api/soundboard/sets` | Add a set by `name` |
| `PUT /api/soundboard/sets/{id}` | `name`, `index` |
| `DELETE /api/soundboard/sets/{id}` | Refused if it has tiles or is the only one |
| `DELETE /api/soundboard/tiles/{file}` | Take it off the board. The file stays |
| `POST /api/soundboard/tiles/{file}/{press,stop}` | `press` stops a tile that is playing, unless its mode is `hold` |
| `DELETE /api/soundboard/playing` | Stop every tile |
| `PUT /api/soundboard/remote` | `on`: serve the soundboard page to the network on port 9877, without a token ([ADR 0287](../../docs/adrs/0287-soundboard-remote-on-the-network.md)). `GET /api/soundboard` reports it as `remote` |
| `POST /api/clips/{player}` | Play `source` (https URL or file path), replacing what plays, or after it with `enqueue`. 409 with the reason if it cannot |
| `POST /api/clips/{player}/{pause,resume,stop,seek}` | `seek` takes `positionMs` |
| `POST /api/recording` | Start, with `folder` (must exist) and `name`. 409 with the reason if it cannot |
| `DELETE /api/recording` | Stop. Answers once the file is complete |
| `POST /api/broadcast` | Go live, with `host`, `port`, `password`, and `name`. Answers once the station accepts. 409 with the reason if not; `canForce: true` means someone may be on air, and `force` tries anyway. `resume` keeps trying, for after a crash |
| `DELETE /api/broadcast` | End the broadcast. The recording goes on |
| `POST /api/broadcast/check` | Try the login without going on air. Takes the same body and refuses the same way. It does not log in while someone else is on air |

A strip with an `input` but `present: false` has lost its mic. `monitorDevice` is null while the chosen monitor is missing.

## Hardware mixer

With `desk` on, music and clips go out on `deskOutput` and the output after it, and only `deskReturn` and the input after it go on air ([ADR 0284](../../docs/adrs/0284-hardware-mixer-mode-and-tap-device.md)). Mics only duck. Everything uses `deskInterface`, at the sample rate it already has.

- `fault` says what is missing. Listeners get silence until it is fixed.
- `deskSilent` is true when music has gone out for five seconds and nothing has come back.
- These settings and `bufferFrames` are refused while on air or recording.

## Delay

The tap has a device of its own, because macOS adds about 43 ms to every channel that shares one with it. Do not combine them again. `latencyMs` is what macOS reports from a mic to the headphones, or, with a hardware mixer, from the music going out to it coming back. `dropouts` counts skipped audio since the devices were opened.

`playerChannels` is how many outputs the Mac's sound output has. Above two, macOS makes captured music quieter: 6 dB with 4, 18 dB with 16.

## Clips

`ducked` plays voicemail and themes. `dry` is for clips that asked not to duck the music. A finished clip is held as `paused` at its end, so it can be replayed. Bridge's own players behave the same way, and one set of checks covers both:

```bash
CLIP_CONTRACT_DEVICE="BlackHole 2ch" CLIP_CONTRACT_UID=BlackHole2ch_UID npm test -w bridge-daemon -- contract
```

## Recording

48 kHz 24-bit stereo CAF, about 1 GB an hour. The header says the audio runs to the end of the file, so a recording cut off by a crash plays without repair. A normal stop writes the length.

- After a crash, an engine restarted within two minutes carries on in a new file. `engine.recording`, beside the state file, is how it knows.
- It also starts a new file when the devices change to another sample rate, such as Bluetooth headphones.
- It stops with 200 MB left on the disk. The mix is not affected.
- `recording.problem` in the status says why a recording stopped by itself or what is missing from it.

## Sending the mix to other programs

`send` in the config is a virtual device, by name or UID, that gets the same audio as the recording ([ADR 0294](../../docs/adrs/0294-final-mix-to-a-virtual-device.md)). It can change on air. `sendDevice` in the status is the one in use, and `sendProblem` says why there is none.

Do not check it with ffmpeg's `avfoundation` input, which drops blocks of 512 samples by itself.

## Broadcasting

48 kHz stereo MP3 at about 256 kbps, to stream 1 of a Shoutcast 2 server. `broadcast.state` in the status is `off`, `connecting`, `live`, or `reconnecting`. `broadcast.problems` lists what needs attention: a lost station, a stopped encoder, a mix that is silent for 15 seconds, or a mic that has been on for a minute without a sound.

- The password is only kept in memory. An engine that restarts is off air until the Mac app sends `resume`.
- The tests use a fake station in `src/broadcast_tests.rs`. Never test on a real one before its stats page shows it is off air: connecting puts audio on air.
