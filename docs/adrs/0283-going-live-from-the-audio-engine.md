# 0283. The audio engine broadcasts to the station itself

**Date:** 2026-12-22
**Status:** Accepted

## Context

In Advanced mode, Audio Hijack encodes the show and sends it to a Shoutcast 2 server with track titles. Simple mode ([0281](0281-simple-mode-audio-engine-process.md)) needs the same without it. The stream has to survive a Wi-Fi drop and a crash of any single part. The station accepts one source at a time, and the DJ Mac uses the same one.

## Decision

1. **Encoder** — The bundled `ffmpeg` ([0280](0280-bundled-audio-only-mpv-and-ffmpeg.md)) turns the limited mix into 48 kHz stereo MP3 at about 256 kbps. It runs as a child of the engine, which restarts it when it dies or goes quiet.
2. **Connection** — The engine holds the source connection, not `ffmpeg`, so an encoder crash does not drop the stream. It uses the Shoutcast 1 source login, on the port after the main one, and stream 1.
3. **Separate paths** — The audio callback writes the mix to one ring buffer for the recorder and one for the broadcast. Neither can hold up the other or the mix. While the devices reopen, listeners get silence instead of a lost connection.
4. **Noticing a loss** — A write succeeds long after the network is gone, so the engine watches how much the server has confirmed, and gives up after five seconds without progress. It also asks the public stats page every five seconds.
5. **Reconnecting** — At once, then every two seconds for a minute, then every ten. Audio older than a second is dropped at a new connection, so listeners do not fall behind.
6. **One broadcaster** — Go Live checks the stats page first. If someone is on air, or the page does not answer, the co-host has to confirm. After a minute off air, the engine checks before each new attempt and waits while someone else is on.
7. **Password** — The Mac app keeps it in the login Keychain and sends it to the engine at Go Live. The engine keeps it in memory only. After an engine crash the app sends it again, with `resume`, which skips the check in item 6.
8. **Titles** — The engine reads the current track from Bridge, which it already asks for player process IDs, and sends `Title | Artist | Album`, the format the server expects. This does not depend on the app being open or awake. The last title stays between tracks. Bridge also reports songs the DJ starts in a Spotify app on the Bridge device, which the API knows nothing about.
9. **Recording** — Go Live starts a recording. Ending the broadcast does not stop it.

## Consequences

- A `local-remote` or app crash does not end a broadcast. An engine crash interrupts it for a few seconds, and needs the app open to recover.
- Shoutcast sends the password unencrypted, and in the address of a title request. The engine never logs that address, and removes the password from what the server answers.
- Our station refuses a second login ("Stream In Use"), so confirming in item 6 cannot cut off a show there. Another server may differ.
- Only Shoutcast 2 with stream 1 is supported.
- Tests run against a fake station that refuses, drops, stalls, and forgets.

## See also

- [0281](0281-simple-mode-audio-engine-process.md)
- [0282](0282-clips-through-the-audio-engine.md)
- [0033](0033-room-title-display-when-fetch-meta-off.md)
- `.cursor/plans/simple_mode_audio_engine.plan.md`
