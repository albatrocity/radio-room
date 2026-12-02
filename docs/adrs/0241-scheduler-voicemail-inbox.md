# 0241. Scheduler voicemail inbox

**Date:** 2026-11-30
**Status:** Accepted

## Context

[ADR 0212](0212-show-voicemail.md) gives the admin voicemail inbox to a room admin over the room socket, and only while the room's active segment role is `voicemail`. That is the on-air path: list, play on the DJ Mac sidechain (or in the admin's browser), and hide.

Before a show, an admin wants to know whether any voicemail is worth airing, which decides whether a voicemail segment is worth scheduling. The scheduler has no room, no room socket, and no active segment, so it cannot reach the 0212 handlers. The inbox list and the browser player also exist only inside the web app's `VoicemailDeck`.

## Decision

1. **Platform-admin REST path** — Add `GET /api/scheduling/voicemails?from=&to=` and `POST /api/scheduling/voicemails/:id/hide` to the scheduling router, which is already mounted behind `requireAdmin` ([ADR 0017](0017-scheduling-app-for-show-programming.md)). The handlers call the same `listVoicemails` / `hideVoicemail` service functions as the socket adapter, so the range limits (45-day span, 120-day retention, 200 row cap), presigned GET lifetime, and hide semantics are identical. The 0212 socket events and their `voicemail`-segment gate are unchanged; this ADR does not supersede 0212.

2. **Browser-only playback** — No play/pause/seek routes. Each list row already carries a presigned GET URL, and an `<audio>` element plays it directly. The scheduler never touches the Media Bridge.

3. **Shared inbox UI** — A new package, `@repo/voicemail-inbox`, owns the window helpers, the `VoicemailInbox` list/scrubber component, and `useLocalVoicemailAudio` (the browser `<audio>` state). It is transport-agnostic: it takes data and callbacks and knows nothing about sockets or the bridge. The web `VoicemailDeck` keeps the room-socket subscription and bridge transport and renders the shared component; the scheduler page renders it over the REST client.

## Consequences

- Admins can review and hide voicemails without activating a segment.
- One inbox UI to maintain, shared by the room deck and the scheduler.
- Two admin entry points now exist (room socket during a voicemail segment, platform-admin REST). Both delegate to `VoicemailService`, so rules cannot drift.
- Hidden rows are still not recoverable from either UI.

## See also

- [0017](0017-scheduling-app-for-show-programming.md), [0212](0212-show-voicemail.md)
