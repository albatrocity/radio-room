# 0291. A commanded track must be heard

**Date:** 2026-12-24
**Status:** Accepted

## Context

A room went silent for ten minutes between two Spotify tracks. Spotify answered the play command with `playback_error`. Bridge then replaced the player and transferred playback to it ([0132](0132-spotify-sdk-playback-error-lease-renewal.md)) while the API sent the same play command again ([0161](0161-spotify-device-readiness-on-demand.md)). Both succeeded, but nothing played until the DJ chose the next track.

Bridge took a successful transfer as recovery. The API's advance job did not help: it skips tracks without a position and duration, and the SDK reports both for a track that is loaded and paused.

## Decision

1. **Bridge checks for sound after a `playback_error`** — It waits for the track to move. If it does not within three seconds, Bridge plays it again from where it stopped. If that is silent too, Bridge loads the whole Spotify page again before a second and last try. In Chrome, DJs fixed this by refreshing the tab, so a new page can help where a new player does not. A new command ends the check.
2. **The API names the track** — `prepareSpotify` carries `trackId`, because the SDK can still show the track that just ended. Without it (an older API), Bridge uses the loaded track unless it is the one that ended.
3. **The API skips a commanded track that was never heard** — When it is not playing eight seconds after the command, it counts as stuck in the same way as missing media, and is skipped after eight more checks with the usual "Couldn't play" message. This covers every source.

4. **The DJ can ask for the refresh** — `POST /api/spotify/reconnect` on Bridge, and **Reconnect Spotify** in the Mac app. A track that was playing or never started plays on. One that was paused partway stays paused, and another source that is playing is left alone.

A pause by the DJ holds the API's skip, as in [0211](0211-user-pause-and-play-start-hold.md). A track that was heard and then paused elsewhere is left alone.

## Consequences

- A failed start costs a few seconds, or one skipped track after about 20 seconds, not the rest of the show.
- A DJ who pauses in the few seconds before a failed track is heard may have to pause again.
- Why Spotify refuses the first command is still not known. The SDK gives no reason.
