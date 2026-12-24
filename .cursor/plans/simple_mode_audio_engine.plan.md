# Simple mode audio engine

Replace Audio Hijack, Loopback, and Farrago with an audio engine inside the Mac app, so a co-host can run a show with only `Listening Room.app`, a mic, and headphones.

This plan covers phase 3 ("Simple mode") and its engine spikes from the [packaged DJ runtime plan](packaged_dj_runtime_5a5f3f20.plan.md). Where the two disagree about the engine, this one wins. [Changes from the parent plan](#changes-from-the-parent-plan) lists each difference.

**Status:** Stages 1 to 6 are built, but not yet accepted: see what is left under [Stage 1](#stage-1-engine-and-mixer-not-on-air), [Stage 2](#stage-2-recording), [Stage 3](#stage-3-clips), and [Stage 4](#stage-4-going-live). In Stage 0, S2, S3, S4, S5, and S7 pass on this Mac, with the gaps listed in [Results so far](#results-so-far). S1 and S6 wait for the Scarlett, so the clock method can still change.

**Next:** the tests listed as left in each stage, then [Stage 7](#stage-7-rehearsal-then-a-real-show). [Stage 4b](#stage-4b-desk-mode-and-buffer-size) works on the DJ Mac in short tests: routing, mixing, ducking, desk mode, titles, and the broadcast. A full-length show there is still to do. The order of work from here, agreed on 23 December 2026:

1. [Stage 4c](#stage-4c-ducking-controls): ducking controls. Built.
2. [Stage 4d](#stage-4d-broadcast-loudness): a loudness mode in front of the limiter. Built.
3. [Stage 4e](#stage-4e-players-without-chrome): a spike for Spotify without Chrome. Passed.
4. [Stage 5](#stage-5-soundboard): soundboard. Built.
5. Remove Advanced mode from the app, so this is how it always works ([ADR 0288](../../docs/adrs/0288-mac-app-without-advanced-mode.md)). Built.
6. Move Spotify into the app. Built.
7. [Stage 6](#stage-6-audio-in-setup): audio in setup, and a sound check. Built.

**Advanced mode is gone from the app** since 23 December 2026. Stages below that mention it, or `AudioBackend`, describe how things were built. Audio Hijack shows run from `local-remote` without the app.

## Goal

A co-host opens the app, picks a mic and headphones, creates a room, and presses **Go Live**. Music ducks under their voice, voicemail and themes play, soundboard tiles fire, listeners hear a limited mix with track titles, and the show is recorded.

[Desk mode](#stage-4b-desk-mode-and-buffer-size) does the same for the DJ Mac with its hardware mixer.

## What each app does today, and what replaces it

| Today | Job | Replacement |
| --- | --- | --- |
| Audio Hijack | Capture Chrome, TIDAL, mpv | Process taps on the players Bridge started |
| Audio Hijack | Mic input | Voice strips on a Core Audio input |
| Audio Hijack | Mix, levels, limiting | Engine mixer and limiter |
| Audio Hijack | Encode and send to Shoutcast | Bundled `ffmpeg` encodes; the engine holds the source connection |
| Audio Hijack | Titles from `Now Playing.txt` | The engine reads the track from Bridge and sends it to the server |
| Audio Hijack | Record the show | Engine recorder |
| Loopback "Ducking" device | Carry music and mics to the compressor | In-process buses. No virtual device |
| Loopback device for speech | Keep speech, voicemail, and themes apart from music | Engine clip player with its own strips |
| Farrago | Soundboard tiles | Engine soundboard |

## What we already have

- **Compressor:** `apps/local-remote/daemon/src/ducking/dsp.rs`, tested, with settings that match the DJ Mac ([ADR 0109](../../docs/adrs/0109-local-remote-loopback-sidechain-ducking.md)).
- **Real-time pattern:** `ducking/engine.rs` runs on `cpal` with an `rtrb` ring and `ArcSwap` parameters. It opens one device for input and output, so it does not handle two clocks.
- **Taps, mix, duck, limit:** proven for a few seconds, offline mix, in `spikes/packaged-dj-runtime/broadcast/` on an M2 Max with macOS 15.7. Not proven live, for hours, or with the Scarlett.
- **Seam:** `AudioBackend` in `AudioBackend.swift` covers config, ducking, and health. It has no Go Live, record, strips, monitor, or soundboard yet. `RuntimeMode.simple` exists but nothing uses it.
- **Encoder:** the bundled `ffmpeg` turns raw float audio on stdin into MP3 on stdout (checked with the shipped binary). It is LGPL and runs as a separate program ([ADR 0280](../../docs/adrs/0280-bundled-audio-only-mpv-and-ffmpeg.md)).
- **Stable signing** ([ADR 0276](../../docs/adrs/0276-self-signed-console-signing-identity.md)) and a supervisor that restarts and adopts services.

## Design

```mermaid
flowchart LR
  Chrome[Bridge's Chrome] -->|tap| Prog[Programme bus]
  Tidal[TIDAL] -->|tap| Prog
  Mpv[Library mpv] -->|tap| Prog
  Mics[Voice strips] --> Voice[Voice bus]
  Clips[Speech, voicemail, themes] --> ClipBus[Clip strips]
  Board[Soundboard] --> ClipBus
  Voice -->|Duck audio on| Key[Sidechain]
  ClipBus -->|Duck audio on| Key
  Prog --> Comp[Compressor]
  Key --> Comp
  Comp --> Mix[Mix]
  Voice --> Mix
  ClipBus --> Mix
  Mix --> Lim[Limiter] --> Enc[ffmpeg encoder] --> SC[Shoutcast]
  Lim --> Rec[Recorder]
  Mix --> Mon[Monitor output]
```

### Process: a separate engine program

Build `apps/audio-engine`, a Rust binary supervised by the app the way `local-remote` and Navidrome are. The DSP moves to a small shared crate that `local-remote` also uses, so Advanced mode keeps its ducking.

It is separate because the encoder must stay up when something else restarts. `local-remote` handles OSC, HTTP, Bridge supervision, and config saves, and a crash or restart there should not take a show off air. The app can crash or be reopened without stopping the engine.

- The engine keeps its own state: strips, routing, on air, recording. The app and Bridge send commands to it.
- It listens on `127.0.0.1` only, and every call needs a token created at launch and passed to the app and Bridge. A web page in a browser must not be able to put audio on air.
- The audio callback never allocates, locks, logs, or does file or network work. Disk, encoder, and HTTP each run on their own thread behind a ring buffer.
- **Quitting while on air** asks first, says the stream will end, finishes the recording, then disconnects.

### Capturing music

- **Tap by process, not by app name.** Bridge's Chrome has the same bundle ID as the co-host's own Chrome. A tap on `com.google.Chrome.helper` would broadcast their other tabs, including the room's own stream, which would loop. Bridge reports the Chrome and mpv process IDs it started, and the engine taps the audio helper that belongs to that Chrome.
- **Follow restarts.** Chrome's audio helper changes when Chrome restarts, and mpv changes when Bridge does. The engine watches the Core Audio process list and updates the tap in place. If the audio helper dies, Chrome does not start another until the page plays again, so Bridge has to reload the player.
- **Mute at the source.** Use `mutedWhenTapped`, so music reaches the headphones only through the engine. Otherwise the co-host hears it twice.
- **TIDAL** is tapped as an app, because Bridge may attach to a copy that is already open. Sounds from the co-host's own TIDAL use would go to air; Setup says so.
- Gain is per source, because Spotify, YouTube, and library files arrive at different levels.

### Clips: speech, voicemail, themes

In Simple mode Bridge sends the file or URL to the engine, which plays it on its own strip. Tapping mpv for each clip also worked in tests (6 of 6 clips captured whole), so it is a usable fallback. The engine is still the better choice: ducking is set by strip, clips start sooner, and there is no player process to find for each one.

- The engine decodes each clip to memory with the bundled mpv (`--ao=pcm`), which reads every format voicemail and themes use. The bundled `ffmpeg` can only write MP3, so it cannot do this without a rebuild.
- Playback starts after a quarter second of audio has arrived. A 5-minute theme takes about 115 MB while it is loaded.

- Add a `ClipPlayer` interface in bridge-daemon with two implementations: today's mpv players and the engine.
- It must keep the existing contract from [ADR 0212](../../docs/adrs/0212-show-voicemail.md) and [ADR 0242](../../docs/adrs/0242-segment-theme-audio.md): `replace` and `enqueue`, `duck`, pause, resume, seek, and `getPlayback`. Theme playback polls `getPlayback` to know when to resume the music, so a wrong answer leaves a room silent. A finished clip is held as `paused` at its end, so an admin can scrub back and replay it.
- `speak` and ducked `playUrl` still fail when nothing can play them. The check becomes "engine is running" instead of "output device is set".
- The server, the web app, and the device protocol do not change.
- The local library stays in its long-running mpv and is tapped. Moving it would mean rebuilding seek, end-of-track, and queue behavior for no gain.

### Strips

Every voice, clip source, and soundboard tile uses one model: gain, meter, mute, and three switches.

| Switch | Mic default | Clip default | Tile default |
| --- | --- | --- | --- |
| Mix into air | On | On | On |
| Duck audio? | On | On | Off |
| In monitor | From the monitor choice below | On | On |

### Clocks

The mic interface, the headphone output, and the taps can each run on a different clock. Pick one master, the monitor output, and bring everything else to it. Stage 0 compares two ways: one private aggregate device with drift correction, or resampling inside the engine. The engine runs at 48 kHz.

If the interface is unplugged, the stream stays connected. Music continues, the lost strip shows a fault, and it comes back when the device does. If the monitor output goes, the engine falls back to an internal clock.

### Choosing inputs

The Scarlett 4i4 has mics on inputs 1-2, line inputs on 3-4, and its own loopback on 5-6. Loopback carries computer audio back in, so using it as a mic strip could feed the mix back into itself. Offer 1-4 as strips and leave 5-6 out of the list for this device. Each mic strip is mono, placed in the center.

### Monitoring

- **Software:** the co-host hears the mix through the app. Default if mic-to-ear delay measures 10 ms or less.
- **Hybrid:** voices come straight from the interface, everything else from the app. On the Scarlett 4i4 that means routing the mic inputs to the headphones in the Focusrite Control 2 mixer. Setup must say to turn that off for software monitoring, or the co-host hears their voice twice.
- The limiter adds delay, so the monitor is taken before it.

### Going live

- The engine encodes at 48 kHz stereo MP3, 256 kbps variable, which is what Audio Hijack sends today.
- The station is a Shoutcast 2 server (2.6.1, stream ID 1). Use the simpler Shoutcast 1 source connection, on the port after the main one. It needs only the password, not the username. Titles go over HTTP to the main port.
- Both send the password unencrypted. The title request carries it in the address, so that address must never be logged.
- The engine owns the source connection rather than `ffmpeg`, so it controls reconnects and titles, and an encoder crash does not have to drop the stream.
- **Reconnect:** retry at once, then at most every 2 seconds for the first minute, then every 10. Drop old audio instead of sending a backlog, so listeners do not fall further behind.
- **Stalls:** a server that stops reading can hide behind network buffers for 15 to 20 seconds. Check the station's stats page every few seconds while live, as well as the connection.
- **One broadcaster at a time.** Before connecting, check whether the station already has a live source. If it does, say so and require a deliberate confirmation.
- **The source password** is kept in the Keychain by the app, sent to the engine at Go Live, and never written to its config or logs. It is not the listener URL.
- **Stop** ends the stream, keeps the room open, and leaves the recording running unless the co-host stops it too.

### Recording

- The post-limiter mix, 48 kHz 24-bit, in a format that survives a crash without a repair step. CAF is the candidate; Stage 0 tests it.
- Starts with Go Live. A separate **Record** button works without broadcasting.
- A dropped stream never stops a recording. A full disk stops the recording, never the stream.
- Show free space as time left, and warn at 30 minutes.
- Named from the show title and start time, in a folder the co-host picks.

### Soundboard

- Add tiles by dragging audio files in. The app copies them, so moving the original does not break a tile.
- Tiles are on sets, which are pages as in Farrago.
- Each tile has a name, emoji, color, gain, **Duck audio?**, and a mode: play once, loop, or hold. Pressing a playing tile stops it. **Stop All** has a shortcut.
- Short tiles are decoded into memory when the board loads, so a press starts within 20 ms.
- The browser page at `:9876/soundboard` stays Farrago-only. The engine serves its own to the network on `:9877`.
- Tiles are fired by hand. Segments play themes, not tiles ([ADR 0279](../../docs/adrs/0279-remove-segment-farrago-cues.md)).

### Failures the engine must notice

macOS can grant a tap that returns only silence when permission is missing, so "no error" is not proof of sound. A tap started before the co-host clicks Allow appears to stay silent afterwards, so start it again once permission is given.

| Fault | What happens |
| --- | --- |
| Bridge says music is playing, tap is silent for 5 s | Alert; re-create the tap once |
| The mix is silent for 15 s while live | Alert |
| Stream dropped | Alert, reconnect, keep recording |
| Mic missing or silent since Go Live | Alert on that strip |
| Audio dropouts | Counted, shown in Checks |
| Engine crashed | Supervisor restarts it. It reconnects if it was live, and starts a new recording file |

A **pre-show check** plays a short sound through each source and confirms it arrives, listens for the mic, and tests the server login without going live, if the server allows that.

## Stage 0: spikes, then go or no-go

Run on the target rig. Keep the code in `spikes/audio-engine/`. Numbers like G3 match the parent plan.

| Part | Target rig |
| --- | --- |
| Mac | This MacBook Pro: M2 Max, 32 GB |
| macOS | 15.7.9 |
| Interface | Focusrite Scarlett 4i4 4th Gen (assumed) |
| Headphones | Wired, from the Scarlett's headphone output |
| Network | Wi-Fi |

A pass here counts for the go or no-go decision. Two differences from a co-host's Mac still need care:

- **Less power.** The co-host Mac is similar but was described as an M2 with 16 GB. Record CPU and memory in S1, and aim for the whole app, Bridge, and Chrome to stay under 25% of this Mac's CPU and 4 GB.
- **Rogue Amoeba software is installed here.** Quit Audio Hijack, Loopback, and Farrago during tests, and never select the Loopback "Ducking" device, so a pass does not depend on them.

S1 and S6 need the Scarlett plugged in. S2 to S5 and S7 do not.

| Spike | Pass | If it fails |
| --- | --- | --- |
| **S1. Clocks (G3).** Taps, Scarlett mic in, Scarlett headphones out, running 3 hours. Then 30 minutes with the Scarlett mic and the Mac's own headphone jack, which are two clocks. Compare aggregate device with resampling. | No dropouts, no audible drift, steady delay | Use the other method. If both fail, stop |
| **S2. Permissions (G4).** The engine, started by the app, gets mic and system audio. Rebuild and repeat. Repeat after the app crashes and reopens. | The prompts name Listening Room, and grants survive all three | Host capture in the app's own signed helper bundle |
| **S3. Tap the right Chrome.** Bridge's Chrome and a personal Chrome both playing. Restart each. | Only Bridge's audio, through restarts | Move the WKWebView player (parent phase 2) ahead of this plan |
| **S4. Shoutcast (G7).** Connect, send titles, drop Wi-Fi for 10 s, reconnect. | Connects with titles, and back within 5 s of Wi-Fi returning | Try the host's other source protocol, then `ffmpeg`'s own Icecast output |
| **S5. Clips (G6).** Speech, a remote URL, and `getPlayback` through the engine. | First 50 ms intact; pause, seek, and end reported correctly | Keep mpv players running and tap them |
| **S6. Monitor delay (G11).** Measured with a cable at 64 and 128 frames. | 10 ms or less | Hybrid becomes the default |
| **S7. Recording (G10).** Kill the engine while recording; fill a small test disk. | Playable up to the last 5 s; stream unaffected | Write one file per minute, plus a list |

**Testing on the station:** there is no separate test server. Ross has allowed tests on the real one. Always check the stats page first, and connect only when it is off air with no listeners.

**Next:** S1 and S6, once the Scarlett is connected.

### Results so far

Run on 22 December 2026 on this Mac, with the built-in headset microphone and headphones. Code is in [`spikes/audio-engine/`](../../spikes/audio-engine/README.md).

| Spike | Result | Still to check |
| --- | --- | --- |
| S1 | Both methods ran 20 minutes without a dropout or a break in the test tone. No answer on drift: every device available shared one clock | The full test, with the Scarlett |
| S2 | **Pass.** An engine started by the app gets both permissions. They survived two rebuilds. The engine kept capturing after the app was force-killed, and a reopened app captured without asking again | An install on a second Mac |
| S3 | **Pass.** Two Chromes playing different tones: each tap heard only its own. Capture resumed within a second of Chrome's audio helper returning | Real Spotify and YouTube through Bridge; a full Chrome restart, which gives Bridge a new process ID to report |
| S4 | **Pass on the station.** Login, 48 kHz stereo MP3, titles with accents and "&", and a reconnect at the first try after a 3-second planned drop | A real Wi-Fi drop; a stall on a real network; how it sounds to a listener |
| S5 | **Pass.** Speech arrived with every sample intact, starting 11 to 21 ms after the request. MP3, Chrome WebM, Safari MP4, and Ogg over HTTPS started in about 45 ms from a local server. Pause, seek, replace, end, 404, a broken file, and a slow server matched Bridge's current player | Real voicemail and theme links; the whole path from the web app |
| S7 | **Pass.** A killed CAF recording played to its last tenth of a second and converted to WAV without repair. A full disk stopped it cleanly | A recording and a stream running together |

S5 also found two bugs in what ran at the time. Both are fixed on this branch, with tests:

- **A theme that failed to load kept the room's music paused for up to 5 minutes.** `playSegmentThemeAudio.ts` now gives up after about 2 seconds if the theme never starts, and still waits for a slow one.
- **Queued clips never started.** mpv holds at the end of a clip without sending `end-file`, so `UrlPlayback` now watches `eof-reached`. The engine's player must keep both behaviors.

**Go** if S1, S2, S4, and S5 pass and S3 has a working route. **No-go** means co-hosts keep needing Audio Hijack, and Simple mode is closed in an ADR.

## Stages

Each stage works on its own, and Advanced mode's tests pass at every stage.

### Stage 1: engine and mixer, not on air

- Shared DSP crate, extracted without changing Advanced mode's behavior.
- `apps/audio-engine`: devices, clocks, taps, voice strips, compressor, limiter, monitor, meters, control API.
- Bridge reports its player process IDs.
- Engine added to `ProcessSupervisor`, `stage-dj-runtime.sh`, and signing.

**Done when** a co-host talks over Spotify in headphones, hears it duck, and unplugging the mic does not stop the music.

**Built and checked** on this Mac with test tones and silent virtual devices: capture by process ID, ducking, mute, a second mic input, a changed player, a missing mic or monitor, and an engine that was killed. See the [engine README](../../apps/audio-engine/README.md).

**A basic Mixer page came forward from Stage 6**, because the test below needs a way to pick a mic and headphones. It has device pickers, mic strips with level, mute, meter, ducking, and self-monitoring, the music level, and warnings. Settings → Advanced chooses Simple mode. New mics start muted. Record and Go Live are added to this page by their own stages.

**Left before this stage is done:**

- The test above, with real Spotify through Bridge and a mic that is physically unplugged.
- The Scarlett (S1 and S6).
- Music level on the Scarlett. macOS mixes a tap down to stereo and makes it quieter when the players' output device has more than two channels: 9.5 dB quieter with 6 channels, 18 dB with 16, exact with 2. The Scarlett has 4 outputs, so measure it, then either correct the gain or keep the players on a stereo device.
- Gain per source was dropped on 24 December 2026. One Music level is enough.
- Compressor settings in the control API. The engine uses the DJ Mac's values.

### Stage 2: recording

- Recorder, free-space check, file naming, Record button.

**Done when** a 3-hour recording matches what was heard, and a killed engine leaves a playable file.

**Built and checked** on this Mac with a test tone and silent virtual devices: a killed engine left every sample playable and carried on in a new file, a full disk stopped only the recording, and changing the output broke the tone only at the change. The engine writes one file, with no repair step, instead of one per minute.

**Left before this stage is done:** the 3-hour recording, compared by ear.

Recording comes before broadcasting so a full rehearsal can be judged by ear with nobody listening.

### Stage 3: clips

- `ClipPlayer` in Bridge, with mpv and engine versions passing the same tests.
- `BuiltInAudioBackend` chooses which one Bridge uses.

**Done when** Burner Phone, voicemail, and segment themes work from the web app in Simple mode, and still work in Advanced mode.

**Built and checked** on this Mac: Bridge's request handler played a theme and two speech messages through the engine into a recording. A missing file and a killed engine both let the music come back. The same checks pass on Bridge's mpv player and on the engine. See [ADR 0282](../../docs/adrs/0282-clips-through-the-audio-engine.md).

Speech and segment themes also work in the app in Simple mode.

**Left before this stage is done:** a real voicemail from the web app in Simple mode, and all three with `local-remote` and Audio Hijack.

### Stage 4: going live

- Encoder, source connection, titles, reconnect, Keychain password, on-air check, alerts.

**Done when** a 3-hour test-server broadcast survives a Wi-Fi drop, an encoder crash, and a `local-remote` restart.

**Built and checked** on this Mac, with the packed `ffmpeg`, a stand-in station, and a short test on the real one: a killed encoder kept the connection, a drop came back at once, and a killed engine went back on air and carried on recording. Tests also cover a stalled server, a refused login, a frozen encoder, and someone else taking over. Titles come from Bridge instead of the app, so they keep going while the app is closed. See [ADR 0283](../../docs/adrs/0283-going-live-from-the-audio-engine.md).

Going live also works from the app.

**Left before this stage is done:** the 3-hour broadcast with a real Wi-Fi drop and a `local-remote` restart, with someone listening.

### Stage 4b: desk mode and buffer size

**Built and checked** on this Mac on 23 December 2026, on silent 32- and 64-channel devices that loop outputs back to inputs: the right channels, no leak between left and right, no feedback, a missing interface, a missing pair, and a return with nothing on it. Tapped music went out and back for 20 seconds without a break. See [ADR 0284](../../docs/adrs/0284-hardware-mixer-mode-and-tap-device.md).

**Found on the way:** sharing a device with the tap added a real 43 ms to the mic, so the delays estimated below were wrong until the tap got its own device. They now hold.

**Changed from the design:** in desk mode the engine follows the interface's sample rate instead of warning and changing it. The app warns when the Mac's sound output has enough channels to make music quieter.

**Left before this stage is done:** the show on the DJ Mac described at the end of this stage; 64 samples for 3 hours; and hearing the shorter delay in headphones.

#### The DJ Mac's setup

- One interface, an Antelope Orion 32, with a Core Audio driver and its own hardware clock.
- Ducked music goes out to a hardware mixer (the desk) as a stereo pair. The desk adds the mics, and its whole mix comes back into the Orion and goes to the broadcast.
- The mics also reach the Mac on separate outputs from the desk. They only trigger ducking. Nobody hears them through software.
- macOS 15.8.3. The Orion usually runs at 48 kHz.
- Music goes out on 1 and 2, mirrored to 19 and 20. 19 and 20 are normalled to the 2-track input of the mixer, a Neve 8816. The inputs for the mixer's mix and the mics are still to be noted.

#### Desk mode

An option in Simple mode, off by default. With it off, nothing changes.

```mermaid
flowchart LR
  Music[Music] --> Comp[Compressor]
  Mics[Mic outputs from the desk] -->|ducking only| Comp
  Comp --> Out[Chosen output pair]
  Clips[Speech, voicemail, themes] --> Out
  Out --> Desk[Hardware mixer]
  Desk --> Ret[Chosen input pair]
  Ret --> Lim[Limiter] --> Air[Broadcast and recording]
```

- **One interface for everything.** Outputs, desk return, and mics use the same device, so they share one clock. Desk mode does not offer a separate mic device.
- **Out:** music and clips go to an output pair the DJ picks, before the limiter. The existing "In monitor" switch decides which clips go. Mics never go out, whatever their switches say.
- **Back:** the input pair the DJ picks is the only thing that reaches the limiter, broadcast, and recording. The engine's own mix is not added, or listeners would hear the music twice.
- **Mics** keep level, mute, and ducking. The page hides **Hear Myself**.
- **No feedback path in the engine.** The return never goes to the output pair. Refuse a mic on a return channel. The desk must also not feed its mix back into the music channel.
- **Listening** happens at the desk. There is no app headphone mix.
- **Missing interface:** the engine sends silence and stays connected, as it does now. Do not fall back to another device's inputs, and do not put the engine's own mix on air without being told to.
- **Warnings:** the desk return is silent while music is playing. Add a meter for the return. The existing "Listeners hear nothing" check must read the return, not the internal mix.
- **While live or recording,** desk mode and its channels cannot change.

#### Buffer size

- Choices: 32, 64, 128 (default), and 256 samples. The engine uses 128 today, fixed in `host.rs`.
- Show the estimated mic-to-headphones delay beside it: two buffers, plus the latency, safety offset, and stream latency macOS reports for both directions. In desk mode, show it as the time for music to reach the desk's return, without the desk and its converters.
- Show the size the device accepted, which may differ from the one asked for.
- Changing it rebuilds the devices, which leaves a short gap (about 0.23 s when headphones were changed on air). Do not allow it while live or recording.
- Count dropouts so a size that is too small is visible.

Estimates on this Mac with the headset mic and headphones, from the numbers macOS reports and not a cable test:

| Buffer | Delay |
| --- | --- |
| 128 | 11.5 ms |
| 64 | 8.9 ms |
| 32 | 7.5 ms |

About 6.2 ms of each is the hardware and its drivers. Keep 128 as the default until 64 passes a 3-hour run. For almost no delay, use the interface's direct monitoring and turn off **Hear Myself**.

#### Found in the code, to handle in the build

- **Too few buffers for 32 channels.** `LR_MAX_BUFS` in `native/hal.h` is 32. A driver that gives each channel its own buffer fills all 32, and the music tap, which comes last, is lost. Raise it to at least 72 and test with 32 and 64 channels. How the Orion's driver groups its channels is not known.
- **Quiet music.** macOS made tapped music 18 dB quieter when the players' output device had 16 channels (see Stage 1). Expect more with 32. Keep the players on a stereo device, such as the Mac's own output, or measure it and correct the level.
- **Sample rate.** The engine sets the devices to 48 kHz. That could change the Orion's clock while other gear depends on it. In desk mode, warn before changing the rate.
- **Outputs are fixed to channels 1 and 2** in `audio_cb`. Desk mode needs a chosen pair.
- **The return needs its own channel check.** Compare the pair with the interface's real input count, and treat a missing channel as a fault.

#### Order of work

1. Engine: buffer limit, output pair, return pair, and air source, with settings that load old files unchanged.
2. Engine: buffer setting, reported delay, dropout count, and the return meter and warnings.
3. Mixer page: a desk switch, pickers for the output pair and return pair, the buffer picker with its delay, and the return meter.
4. ADR 0284 (next free number) for desk mode, plus the engine and app READMEs.

**Tests**

- Offline mixer: in desk mode, air is exactly the limited return; mics and return never reach the output; mics still duck the music; with desk mode off, output matches today's.
- Settings: old files load, a mic on a return channel is refused, and pairs outside the device are refused.
- On this Mac: a silent 32- or 64-channel Pro Tools Audio Bridge, with a stand-in desk that copies the output pair to the return pair. Check a recording for the tone, the right channels, and no feedback.

**Done when** the DJ Mac records a full show in desk mode beside Audio Hijack, the two sound the same, and there are no dropouts. Only the recording is needed; Audio Hijack stays on air.

### Stage 4c: ducking controls

**Built** on 23 December 2026, and checked on a silent 32-channel device. **Accepted:** Ross uses it on the DJ Mac and calls it perfect.

The engine first ducked with fixed values taken from the DJ Mac's Ableton compressor. This stage adds controls to the Mixer page, where Loopback's Ducking page already takes their place in Advanced mode. Each mode keeps its own settings.

- **Main controls:** on or off, threshold, the most the music may drop, and recovery time. **Advanced:** attack, ratio, knee, and low cut. One button goes back to the show defaults.
- **The most it may drop** is new. Without it, music falls further the louder the voice.
- The defaults sound the same as before.
- Changes work on air, so they glide. A threshold or on/off change that jumps would click.
- Desk mode uses the same controls.

**Done when** Ross sets it by ear on the DJ Mac during a show.

### Stage 4d: broadcast loudness

**Built** on 23 December 2026. See [ADR 0285](../../docs/adrs/0285-built-in-maximizer-instead-of-plug-ins.md). It takes the threshold and ceiling Ross uses in Ozone 9 Maximizer (-3.3 and -0.6 dB) and starts with them, but is off until turned on. On a silent 32-channel device a recording came out 2.7 dB louder with peaks at -0.6 dB, and the loudness shown matched ffmpeg's.

**Found on the way:** the old limiter added about 1% distortion to bass when it worked all the time. The new one adds well under a tenth of that to a steady bass note.

**Left before this stage is done:** the comparison with Audio Hijack at the end of this stage.

The limiter only catches peaks above −1 dBFS. The DJ Mac's analog mix comes back well below that, and today a limiter in Audio Hijack raises it to the level people expect from a stream.

- A mode in front of the limiter: **Safety only** (today's sound) and **Maximize**, which raises the mix by a set amount into the limiter. Show how much is being limited, and the loudness.
- Check that the limiter sounds right when it works all the time. It was built for rare peaks.
- It changes air and recordings, never the headphones or what goes out to the desk.
- Compare a recording with one from Audio Hijack, at the same loudness.

**Plug-ins are not needed for this.** If a show needs one later: Audio Units only, in a separate process on the air path, with the built-in limiter always last.

### Stage 4e: players without Chrome

`WKWebView` played Spotify and YouTube in an earlier spike (parent plan, "WKWebView playback"). YouTube is rarely used, so it can stay in Chrome. Chrome also stays as a fallback for Spotify.

Spike, before any build:

1. A helper app with its own bundle ID hosts the Spotify page. Its sound must not mix with the room view's (parent G2).
2. **The tap finds the right process.** WebKit plays sound from a process that is not a child of the helper, so today's search by parent process will miss it.
3. Bridge drives the page without Chrome's debugging connection (parent G1).
4. The 5-minute idle lease and an hour of playback hold up.
5. YouTube Premium sign-in, only to know. A failure does not stop Spotify.

**Go for Spotify**, with Chrome kept as the fallback. Tested on this Mac (macOS 15.7.9) on 23 December 2026: control and capture with a stand-in for Spotify's script and test tones, then playback with real Spotify. Source: [`spikes/packaged-dj-runtime/spotify-helper/`](../../spikes/packaged-dj-runtime/spotify-helper/README.md).

| Check | Result |
| --- | --- |
| Mixer captures the helper | Pass, with no engine change. The helper reports the ID of its sound process, and Bridge would pass that on instead of Chrome's |
| Told the helper's own ID | Captures nothing, as expected. WebKit's sound process is not its child |
| Room view stays out | Pass. A second app's tone was below -128 dB in the recording |
| Sound process crashes | Pass. WebKit starts another, the helper reports it, and capture resumes once the page plays again |
| Bridge drives the page | Pass. The real `SpotifyDeviceHost` ran unmodified over a pipe: ready, state, title, end of song, lease renewal, and recovery from a playback error and an expired login. One call takes 0.2 ms |
| Helper ends with Bridge | Pass. It quits when its pipe closes |
| 6 minutes idle | Pass with an invisible window that WebKit counts as visible. With a plain hidden window, page timers slow to 1 a second |
| Intel | Builds. Not run on the DJ Mac |
| Real Spotify | Pass. Ready in 1.5 to 2.5 seconds. Play, pause, resume, skip, and titles work |
| 5.5 minutes paused | Pass. Bridge renewed the player, and sound came 2.5 seconds after asking |
| Long playback | Pass for 42 minutes, as long as the login token lasted. No stalls, dropouts, errors, or gaps inside a song. The helper itself stayed at 65 to 70 MB |
| Song changes in an album | Work, and Bridge saw each ending once, but the 10 in the long run had 1.6 to 5 seconds of silence. **Not yet compared with Chrome** |
| Network drop | Not tested on purpose. In one earlier try the next song never started, just as this Mac's own request to Spotify timed out |
| Token renewal after an hour | Not tested |
| YouTube Premium sign-in | Not tested yet. Needs Ross |

The process ID and the visible-window setting use private WebKit calls. Both exist on macOS 15.7.9, and a macOS update could remove them, so Chrome has to stay as the fallback.

**Built** ([ADR 0290](../../docs/adrs/0290-spotify-in-the-mac-app.md)). It also fixed the Spotify page starting two players each time it loaded, which Chrome had too.

**Still to check with real Spotify:** the silence between songs against Chrome, recovery from a network drop, token renewal, and the DJ Mac.

**Done when** each has a result and there is a go or no-go for Spotify.

### Stage 5: soundboard

- Tile library, player, and a shared Soundboard page.

**Done when** a co-host builds a board from files and runs a show with it.

**Built and checked** on this Mac with a silent output. See [ADR 0286](../../docs/adrs/0286-built-in-soundboard.md).

| Check | Result |
| --- | --- |
| Press to sound, in the engine | 3 ms, 3.5 at worst, over 30 presses. About 140 ms for a tile longer than 30 seconds |
| Sound in the recording | Every sample of a WAV intact, and a loop has no gap over 6 turns |
| Ducking, a broken file, a restart, dropouts | A tile set to duck called for 10 dB of ducking, with no music playing. The broken file is marked. The board came back. No dropouts |
| Mouse | One press per click, on the way down. A held tile stops when let go. Playback also checked by hand |
| Grid | Gaps stay, tiles make room as in Farrago, Escape cancels a drag, and several tiles can be changed or removed together. Checked with simulated events, not by hand |
| Remote | Reached by the Mac's network address. Tap to playing in 1 to 2 ms on this Mac. A frozen device's held tile stopped after 3.5 s. Other websites are refused. Not tried from a real phone |

**Different from the design above:** the engine keeps the tile list and the page talks to it directly, not through `AudioBackend`. Mix into air and In monitor are for the whole board, not each tile.

**Left:** try the grid, selecting several tiles, and dropping files on a square by hand, play tiles from a phone, then use it in a show. A key for each tile was dropped on 24 December 2026. Not built: importing Farrago sets.

### Stage 6: audio in setup

- Setup asks for a mic, headphones, and server login, and leads to the pre-show check. **Built:** an Audio step in Setup, and Sound Check on the Checks page. The check listens to real songs instead of playing a test sound through each source, which would pass with Spotify signed out ([ADR 0293](../../docs/adrs/0293-sound-check-listens-to-real-players.md)).
- Time on air is on the toolbar. The basic page was built in Stage 1 and clip levels in Stage 3.
- Mixer page as a console, for people who know DAWs. **Built:** channel strips (columns, or rows beside the room), the ducker and maximizer as inserts, and audio setup in its own sheet. Music can be muted. There is no solo, because it would change what listeners hear.

**Tried on 24 December 2026:** Setup, a new room, and the sound check work on this Mac. **Left:** a first run by a co-host.

**Done when** a co-host who has never seen the app gets to a recorded rehearsal using only the app.

### Stage 7: rehearsal, then a real show

1. Full-length rehearsal on the target rig, recorded, not broadcast. Repeat it on the co-host's Mac before their first show.
2. Full-length broadcast to the test server, with someone listening.
3. A real show with the DJ Mac ready to take over.

**Done when** the real show finishes with no dropouts and no help.

## Testing

- **DSP:** unit tests with known signals, plus the existing compressor tests. A limiter test that no sample passes the ceiling.
- **Engine without hardware:** a file-in, file-out mode with a fake clock, so mixing, ducking, clips, and reconnects run in CI.
- **Shoutcast:** a small fake server that can refuse, drop, and stall.
- **Bridge:** one contract test suite run against both clip players.
- **Real hardware:** the Stage 0 soak, repeated before each release that changes the engine.

## Decisions to record

Write these when Stage 0 is finished, before Stage 1. Take the next free ADR numbers.

1. Simple mode engine as its own process, its clock method, and process taps. Amends [0109](../../docs/adrs/0109-local-remote-loopback-sidechain-ducking.md) and [0275](../../docs/adrs/0275-native-broadcast-console-runtime-modes.md).
2. Clip playback through the engine in Simple mode. Amends [0178](../../docs/adrs/0178-media-bridge-tts-say-output.md), [0212](../../docs/adrs/0212-show-voicemail.md), and [0242](../../docs/adrs/0242-segment-theme-audio.md).
3. Encoder, source credentials, and one broadcaster at a time.
4. Built-in soundboard. Amends [0030](../../docs/adrs/0030-local-remote-farrago-soundboard.md).

## Changes from the parent plan

| Parent plan | This plan | Why |
| --- | --- | --- |
| Grow `local-remote` into the engine | A separate engine program sharing the DSP | A `local-remote` restart must not end a broadcast |
| Tap Chrome by bundle ID | Tap the processes Bridge started | The bundle ID also matches the co-host's own Chrome |
| Engine plays the local library | Library stays in mpv, tapped | Short clips lose their start; a long-running player does not |
| Tiles fire from segment cues | Tiles are fired by hand | ADR 0279 removed segment cues |

## Not in this plan

- Per-strip recordings, EQ, or effects.
- Plug-in hosting ([Stage 4d](#stage-4d-broadcast-loudness) says why), or a general Audio Hijack replacement.
- Importing Farrago sets.
- Hosts in different places.
- YouTube without Chrome. [Stage 4e](#stage-4e-players-without-chrome) covers Spotify.

## Needed from Ross

1. The Scarlett 4i4 plugged into this Mac for S1 and S6, plus a cable for the delay test.
2. A 3-hour window on this Mac for S1, with nothing else using its audio.
3. From the DJ Mac: which Orion inputs carry the desk's mix and each mic.
