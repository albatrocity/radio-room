# 0293. The sound check listens to real players

**Date:** 2026-12-24
**Status:** Accepted

## Context

Someone who has never used the Mac app needs to know, before a show, that their headphones, music, mics, and station all work. macOS can also grant audio capture that returns only silence, so "no error" is not proof of sound.

The plan was to play a short test sound through each music source. That would show that a player's sound reaches the mixer. It would also pass while Spotify is signed out or has no Premium account, and playing a file in the library's player would send the room an "ended" event and could start the next track.

## Decision

1. **The check listens.** A source passes once it has been playing at an audible level for three seconds. The person plays a song from it in the room, the way they will in the show. Bridge's status names the source (`playingSource`).
2. **A mic passes when a voice moves its meter**, which means that it is unmuted and on the right input. Muted and missing mics are named as problems.
3. **Headphones are the one thing the app asks about.** A test sound plays as speech does, and the person says whether they heard it. With a hardware mixer the app checks that the sound comes back.
4. **The station login is tried without going on air.** The engine first reads the stats page and stops if someone is on air. Otherwise it sends the password, reads the answer, and hangs up before it describes a stream (`POST /api/broadcast/check`).
5. **It is on the Checks page, not in a sheet**, because the room and the playback controls have to stay in reach. The page opens after Setup makes a new room.
6. **It is a guide, not a gate.** Go Live and Record never wait for it.

## Consequences

- A pass means the whole path works, including the account behind it.
- Checking a source uses up a song from the queue.
- The test sound and the station test are off while on air.
- What was heard is forgotten when the app quits or the device changes.

## See also

- [0281](0281-simple-mode-audio-engine-process.md), [0282](0282-clips-through-the-audio-engine.md), [0283](0283-going-live-from-the-audio-engine.md), [0284](0284-hardware-mixer-mode-and-tap-device.md)
