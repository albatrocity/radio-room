# 0266. Show-segment hosted Trip Map attachment

**Date:** 2026-12-11
**Status:** Accepted

## Context

Hosts already attach an ordered Spotify track list to a show placement and inject it when that placement activates ([0063](0063-segment-attached-track-lists.md)). Road Trip maps are authored and saved in the hosted editor ([0263](0263-hosted-trip-maps.md)) into Postgres `trip_map`, but a room still loads a map only by pasting JSON into the road-trip `loadMap` action ([0215](0215-trip-maps-portable-json.md)). Operators want a show to point at a saved map so activating that placement loads it, without a new segment role and without copying the JSON onto the show.

Constraints:

- The programme and the trip stay independent ([0213](0213-road-trips-v1.md)): segments must not depart the van, and the trip must not read or activate segments.
- A segment may appear more than once on a show; the attachment is per placement (`show_segment.id`), like curated tracks.
- The map document is server-only; listeners receive the spoiler-safe `TripStore` projection only.
- Studio copies already live in `trip_map` ([0263](0263-hosted-trip-maps.md)); a second copy on the placement would drift from the editor.

## Decision

1. **Placement pointer** — Nullable `show_segment.trip_map_id` references `trip_map.id` with `ON DELETE RESTRICT`. Deleting a map that a show still points at fails with HTTP 409. The show API returns `tripMapId` only (no document). The listening-room schedule snapshot does not include the id or the document.

2. **Scheduler attach** — `PUT /api/scheduling/show-segments/:id/trip-map` with `{ tripMapId }` (must exist) and `DELETE` to clear. The picker lists hosted maps from `GET /api/maps`, which includes each map’s `title` from the stored document. There is no paste or file upload on the show; one-off JSON is imported in the map editor first.

3. **Live reference** — Activation reads the current `trip_map.document` for that id. Edits in the editor apply on the next activation. To keep an older version, save under a new id in the editor and point the placement at that id.

4. **Activation loads via existing `loadMap`** — After a successful `activateRoomSegment`, if the placement has a `tripMapId`, the server calls `pluginRegistry.executePluginAction(roomId, "road-trip", "loadMap", …)` with the document JSON. That replaces the map and resets the run while status is `loaded` (or none); it does not depart. Refusal after departure, a missing row, or a failed action does not fail segment activation; the activating admin socket receives the message. A later segment without a map does not unload the trip.

5. **No new segment role** — Voicemail’s `segment.role` remains the only non-standard role ([0212](0212-show-voicemail.md)). Trip mode continues to mean `trip:map` is present ([0213](0213-road-trips-v1.md)).

6. **Amends [0263](0263-hosted-trip-maps.md) decision 4** — Rooms may still paste JSON in Quick Access. A show segment may also load a hosted map by id.

## Consequences

- Operators attach a saved map on the show timeline the same way they attach tracks.
- The editor remains the source of truth for map JSON; the scheduler only stores a pointer.
- Restrict-on-delete keeps shows from pointing at a deleted map; operators clear the placement first.
- Shop-catalog validation stays inside `loadMap`, same as a paste.

## See also

- [0063](0063-segment-attached-track-lists.md), [0212](0212-show-voicemail.md), [0213](0213-road-trips-v1.md), [0215](0215-trip-maps-portable-json.md), [0263](0263-hosted-trip-maps.md)
