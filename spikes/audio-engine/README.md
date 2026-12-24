# Audio engine spikes

Throwaway tests for Stage 0 of the [Simple mode audio engine plan](../../.cursor/plans/simple_mode_audio_engine.plan.md), where the results are recorded. Not production code.

No captured audio is saved, and the engine plays silence to the output device. Build into a temporary folder, not the repo.

| File | Spike |
| --- | --- |
| `Host.swift`, `Engine.swift`, `build.sh` | S1 to S3. A signed app that starts a separate engine: process taps, a microphone, one output, and per-second measurements as JSON lines |
| `soak.sh` | S1. Both clock methods side by side. Device names are for this Mac: edit them for the Scarlett |
| `shoutcast_source.py`, `fake_dnas.py` | S4. Source client with titles and reconnect, and a local server that closes, refuses, and stalls |
| `Clips.swift`, `clip-contract.mts`, `fixtures.sh` | S5. Clip players in the engine, and one set of checks run against them and Bridge's real `UrlPlayback` |
| `caf_recorder.py` | S7. Recording that survives being killed |

`shoutcast_source.py` reads the password from `$SHOUTCAST_PASSWORD` and never prints it. Before pointing it at the station, check that the station's stats page shows it is off air: connecting puts audio on air.

Needs macOS 15, Chrome for S3, and a full `ffmpeg` to make the S5 test clips.

`clip-contract.mts` uses a self-signed local server, which mpv rejects. Pass it a wrapper script that runs mpv with `--tls-verify=no`, for tests only. Set `HOME` to a short temporary path so it does not share control sockets with a running Bridge.
