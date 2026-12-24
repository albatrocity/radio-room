# 0292. Playback controls over HTTP

**Date:** 2026-12-24
**Status:** Accepted

## Context

The Mac app shows Play, Pause, Skip, and Auto-advance on every page. The web room sends these over Socket.IO, where a client must first join the room. The app does that for rare actions, such as linking Bridge, and leaves at once when its room view is off ([0278](0278-optional-console-room-web-view.md)).

For buttons pressed all through a show, each press would announce someone joining and leaving, cancel their open gifts and trades, and drop the same user from the room in another browser.

## Decision

1. **Two requests** — `GET /rooms/:id/playback` returns the player's state, auto-advance, and the next track. `POST` takes `{ action: "play" | "pause" | "skip" }` or `{ autoAdvance }` and returns the same. They need a platform admin session, and the user must be an admin of the room.
2. **The same operations as the room** — They call the `DJService` and `AdminService` methods that the socket events call, so the user pause, the queue's order, and plugins behave the same. Open rooms are told about a change of auto-advance.
3. **Play and pause, not a toggle** — Someone in the room may press first. A request for the state that the player is already in does nothing.
4. **Skip plays the first queued track that is not held** — The same as pressing play on it in the queue.
5. **The app asks every two seconds**, and hides the controls when the server does not have the request or the room does not control its own playback.

## Consequences

- The controls work with the room view off, without a phantom listener.
- The server must be deployed before the controls appear in the app.
- Another remote control can use the same requests.

## See also

- [0040](0040-app-controlled-playback-and-ordered-queue.md), [0211](0211-user-pause-and-play-start-hold.md)
