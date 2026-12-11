# 0264. Browser Navidrome SQLite for hosted maps

**Date:** 2026-12-11
**Status:** Accepted

## Context

Hosted trip maps ([0263](0263-hosted-trip-maps.md)) can search Spotify albums through the API, but local record picks and trip-sim library bins need the DJ Mac's Navidrome catalog. Live Subsonic on that Mac is not exposed to the internet. Local Game Studio opens a `navidrome.db` path through studio-bridge ([0230](0230-studio-navidrome-snapshot.md)). The hosted origin has no filesystem and no studio-bridge.

Uploading the database to the API would add large request limits, multi-dyno cleanup, and server-side storage of someone else's library. Exposing Subsonic would need new network infrastructure.

## Decision

1. **Hosted maps open a designer-picked `navidrome.db` in the browser with sql.js.** The full file is loaded into WASM memory for that tab. Nothing is uploaded to the API. Refresh or Clear drops the library until the file is chosen again. OPFS / IndexedDB persistence is out of scope for this pass.

2. **Shared query package `@repo/navidrome-db`.** Column inspect, search, get, list, and row mapping live once behind a small `SqliteExecutor` interface. studio-bridge wraps `node:sqlite` `DatabaseSync`; Game Studio wraps sql.js. Pick ids remain `album.id`. Queries still touch `album` and `annotation` only.

3. **Checkpointed single-file copy.** The picker accepts one `.db`. Designers should copy after a Navidrome checkpoint (or otherwise produce a consistent snapshot). Split `-wal` / `-shm` beside the file is out of scope for the browser picker.

4. **Covers stay unavailable in file mode.** Same as 0230: no cover URLs from a snapshot. Live Subsonic on the hosted origin remains out of scope.

5. **Local `make game-studio` is unchanged.** Filesystem path + studio-bridge file mode still apply. The hosted header shows only a Load / Clear control for the database file.

## Consequences

- Designers can author local picks and stock library bins on maps.listeningroom.club without exposing Navidrome.
- Large libraries use tab RAM; the UI soft-warns around 150 MB and still attempts open.
- studio-bridge and the hosted app cannot drift on file-mode SQL because they share one package.
- A mid-write copy without WAL can still fail; the open error tells the designer to checkpoint.

## See also

- [0230](0230-studio-navidrome-snapshot.md) — local file / live library sources
- [0263](0263-hosted-trip-maps.md) — hosted maps origin
- [0224](0224-record-picks.md) — physical media picks
