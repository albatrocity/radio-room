# Studio bridge

Local **Socket.IO + HTTP** server used to drive the real **web** Room UI (`apps/web`) from **Game Studio** (`apps/game-studio`).

- Listens on **`127.0.0.1:3099`** by default (`STUDIO_BRIDGE_PORT`).
- Game Studio POSTs serialized sandbox state to **`POST /sync`**.
- The web app points `VITE_API_URL` at this server and joins room **`studio-room`** (see `STUDIO_ROOM_ID` in Game Studio).

Started automatically via **`make game-studio`**, together with the Game Studio Vite dev server (port 8005) and the room preview (port 8000). First-time install, including Node 22.16+ and Windows without `make`, is in [`apps/game-studio/README.md`](../game-studio/README.md).

## Road trip preview

Set `STUDIO_BRIDGE_TRIP_PREVIEW=1` when starting the bridge (or connect with the `tripPreview=1` handshake query) to preview road-trip UI ([ADR 0213](../../docs/adrs/0213-road-trips-v1.md)) without the plugin:

- the `road-trip-strip` in the status bar ([ADR 0268](../../docs/adrs/0268-status-bar-plugin-area.md)) and the **Trip** Game State tab (with site detail), from a fixture trip on `SAMPLE_TRIP_MAP`
- a road-sign skip poll and two road-sign system messages on login
- `EXECUTE_PLUGIN_ACTION` for `road-trip` swaps fixtures: `depart` / `resume` / `leaveNow` → driving, `previewFueling` → parked at the gas station with a voluntary gas pool open (`chipIn` with `{ amount }` raises it), `previewParked` → parked at a site, `previewIncident` / `triggerIncident` → a blown tire on the shoulder (Van tab shows the incident, the Fix-a-Flat hint, and the installed spoiler + AAA card), `skipIncidentStep` → driving, `previewArrived` → arrived, `previewJunction` → a fork vote open ahead (a junction marker on the route line and in the Trip tab), `previewRoute` → on an alternate route ("via Old Highway") with a later fork decided "stay" (ADR 0222), `endTrip` / `unloadMap` / `newTrip` → no trip. Each fixture carries the gas gauge anchor, so the strip gauge and the Van tab (mods, speed breakdown) render; road-trip items are not held in the sandbox, so the Van tab shows hints rather than Use / Install buttons; the preview chat shows road signs in all four variants. The stub has no config schema, so there is no Quick Access panel; send the event from the browser console when you need another fixture.

Fixtures live in `src/stubRoadTrip.ts`.

### Trip simulator relay

Game Studio's **Trip sim** page posts `{ roomId, snapshot }` to **`POST /trip-sim`** after every step ([ADR 0221](../../docs/adrs/0221-game-studio-trip-simulator.md)). `snapshot` is a `TripSimSnapshot` from `@repo/plugin-road-trip/sim` (store payload, trip chat lines, open poll, last closed poll), or `null` to clear it. It's kept beside the sandbox snapshot (`src/tripSimState.ts`), so `POST /sync` can't drop trip chat. While it's loaded:

- the bridge emits `PLUGIN:road-trip:TRIP_UPDATED`, `MESSAGE_RECEIVED` for new lines, and `POLL_PUBLISHED` / `POLL_CLOSED` as the sim's exit poll opens and closes
- LOGIN, `ROOM_DATA`, and `GET .../plugins/road-trip/components` merge the sim's chat, poll, and store, with no env flag
- it replaces the fixture; `road-trip` plugin actions from the Room UI are refused with a pointer back to Game Studio
- clearing it (or loading a new run) sends `MESSAGE_DELETED` for each of the old run's chat lines, and the store falls back to the fixture (or no trip)

## Record picker lookups

Game Studio's **Picked albums** editor ([ADR 0224](../../docs/adrs/0224-record-picks.md), [ADR 0230](../../docs/adrs/0230-studio-navidrome-snapshot.md)) searches albums through these routes. Spotify and live Navidrome are the only ones that reach the network:

- `GET /records/search?q=` returns Spotify and local hits side by side, plus `unavailable` sources with the reason.
- `GET /records/:source/:id` returns a ready `PhysicalMediaPick` with its format filled in. Spotify picks also carry lore; for Spotify, `id` may be an album URL or URI.
- `GET /records/local/:id/cover` proxies a Navidrome cover, so the password stays in the bridge. **File mode returns 404** (no cover bytes on the designer machine).
- `GET /records/library` lists your Navidrome albums (up to 2000) as `LibraryAlbumRow`s. Game Studio's sandbox derives its records from them, so trip-sim shop stops stock like a bridge room.
- `GET /records/source` and `PUT /records/source` switch the local catalog between **live** Subsonic and a **file** pointer to `navidrome.db`. The choice, and one saved live login, are stored in `~/.config/listening-room-bridge/studio-library.json` ([ADR 0243](../../docs/adrs/0243-studio-navidrome-login.md)). The status returns the URL and username, not the password.
- `POST /records/source/browse` (localhost only) opens a macOS file chooser and returns the POSIX path.

Local album `id` is always Navidrome's `album.id` — the same string Subsonic returns for that database. Use a copy of the DJ Mac's `navidrome.db` when authoring picks that must resolve in the room; a different library's file will not match existing map picks.

Spotify is on when its env is set. Live Navidrome uses the login saved from the Game Studio header, then `NAVIDROME_*`, then the Media Bridge daemon config. `make game-studio` exports `apps/studio-bridge/.env` into the bridge when it exists (gitignored):

```bash
SPOTIFY_CLIENT_ID=…
SPOTIFY_CLIENT_SECRET=…
NAVIDROME_URL=http://localhost:4533
NAVIDROME_USER=…
NAVIDROME_PASSWORD=…
```

Navidrome album ids belong to one server, so a room re-resolves a local pick against its own library: first by id, then by artist and title.

## Out of scope (for now)

- **`QUEUE_SONG` / `SONG_QUEUE_HELD`** — not stubbed. Round Robin DJ held-queue toasts and deputy turn flow are exercised against the real API + `@repo/plugin-round-robin-dj`, not Game Studio. Add a preview flag + ack stub only if Studio needs to polish that client UX without the full backend.
