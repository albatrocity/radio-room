# 0274. Stop challenges and queued tracks

**Date:** 2026-12-18
**Status:** Accepted. Amended by [0295](0295-one-stop-list-and-event-challenges.md) (challenges on events, gear, time limits)

## Context

Story beats ([0245](0245-story-beats.md)) can narrate, open a room poll ([0252](0252-story-beat-polls.md)), and leave a stop early ([0253](0253-story-beat-depart.md)). They cannot wait on a chat guess. A stop such as a troll with a song stuck in his head needs the van to stay until the room names the track, then queue that author's pick and leave. Quiz-sessions already matches chat answers, but it is a standalone trivia plugin with its own UI. Polls moved to core ([0061](0061-poll-voting-as-core-feature.md)) because they needed new UI, per-user secrecy, and `INIT` hydration. A trip challenge needs none of those.

The map is already server-only ([0215](0215-trip-maps-portable-json.md)). Plugins enqueue through `enqueueTracks` ([0198](0198-plugin-queue-blocks.md)) and may search the room catalog ([0197](0197-plugin-catalog-search.md)). Queue writes from a `MESSAGE_RECEIVED` handler throw ([0200](0200-queue-follow-ups-before-queue-changed.md)). Phase changes go only through the trip flow ([0231](0231-trip-flow-and-branches.md)). The trip never activates segments ([0213](0213-road-trips-v1.md), [0266](0266-show-segment-trip-map.md)).

## Decision

1. **Outcome kind `challenge`** on site story beats (lint keeps it off events and departure beats):
   - `id`, optional `when`, optional `prompt`, `resolutions` (1–4, combined with OR), optional `expectedMinutes` (ETA and park plan only), optional `holdUntilMinutes` (authored failsafe; no silent default).
   - `onSolve?`: `{ narrative?, narrativeVariant?, speaker?, outcomes? }` — the beat-body shape, so a later vote consolidation can reuse it.
   - `ChallengeResolution` is discriminated on `kind`. Only `{ kind: "answer", id?, acceptedAnswers }` ships now. Later kinds reuse incident `eventResolutionSchema` words (`item`, `fund`, `choice`).
2. **Condition leaf `{ solved: challengeId, via?: resolutionId }`.** False until that challenge is solved on the current beat run. `via` is the resolution's `id`, or its `kind` when there is no id; host **Mark solved** records `via: "host"`. Stored on `BeatRun.challenges` next to `decisions` and dropped when the stop ends. Composes with `not`. An elapsed beat that reads `{ solved }` is always judged live at its minute (`whenAt` does not apply). It arms at park time when its `when` already holds, so a `{ not: { solved } }` hint fires while the challenge is open and skips once it is solved. Otherwise it waits for the solve on the deferred-arming path built for `chose` ([0252](0252-story-beat-polls.md)), and fires then if its minute has passed.
3. **Challenge blocker hold.** Applying the outcome adds a `challenge` motion blocker ([0213](0213-road-trips-v1.md)) with no `until` unless `holdUntilMinutes` is set. When the park timer, a `depart` beat, or park expiry fires while that blocker is live, the parked blocker comes off but the van stays put and the site stays parked. Speed stays 0. The live sign says "Blocked by …" and does not show a fake countdown.
4. **Flow events.** `CHALLENGE_OPEN`, `CHALLENGE_SOLVED { id, by, via }`, and `CHALLENGE_ABANDONED`. The first solve wins. Solve sets the phase, removes the blocker, delivers `onSolve`, and re-arms elapsed beats that read `{ solved }`. Without a `depart`, the van leaves when the park time ends, or right away if it already has. Admin **Leave now** abandons every challenge on the stop, settles gas if needed, then `finishPark`, and never enqueues. **Mark solved** dispatches `CHALLENGE_SOLVED` with `via: "host"` and runs `onSolve`. Runtime is keyed by `BeatRunTarget` and handled in `flow/entities/story.ts`. Only the site hold policy reads the blocker in this build.
5. **Chat resolution only in `transformChatMessage`** ([0044](0044-plugin-chat-message-transform-and-text-segments.md), [0200](0200-queue-follow-ups-before-queue-changed.md)). Cooperative first-correct ([0172](0172-cooperative-participation-mode.md)): a matching guess is dropped. A wrong guess never writes or publishes. With no open challenge the transform does no Redis read. Matching uses the shared exact compare now in `@repo/game-logic`.
6. **Outcome kind `enqueue`** on any site or event beat: `{ at: "next" | "last", track: TripTrackPick }`. `TripTrackPick` is `{ source, id, title, artist, imageUrl? }`, the same portability idea as `PhysicalMediaPick` ([0224](0224-record-picks.md)). Runtime prefers the authored `source` + `id` when that source is in the room catalog; otherwise one `searchTracks` on title and artist with no `userId` ([0197](0197-plugin-catalog-search.md)). Then one `enqueueTracks` with `at: "end"` for `"last"` and `"next"` otherwise ([0198](0198-plugin-queue-blocks.md)). On a room that is not app-controlled, `"next"` goes straight to `"end"` with a host warning ([0063](0063-segment-attached-track-lists.md)); other enqueue failures are not retried at the end. If the authored id fails to queue, one catalog search on title and artist is tried. A failed lookup or enqueue warns the host; the van still goes. The payoff is a normal unpinned queue row. `addedBy` is the solver, or road-trip for host-solved and plain beats.
7. **Spoilers.** `TripStore` never carries `acceptedAnswers`, `onSolve`, or a pending `enqueue` track. The payoff title appears when the track lands in the queue. Recap and export record solved, host-solved, or host-released, and that a track was queued, without the answers ([0219](0219-trip-timeline-room-export.md)).
8. **ETA.** `parkPlan` uses `max(parkMinutes, expectedMinutes)` while a challenge is ahead. An open hold with no `until` has unknown remaining time.

This ADR amends [0245](0245-story-beats.md) (challenge and enqueue outcomes on beats), [0252](0252-story-beat-polls.md) (`{ solved }` deferred arming), and [0253](0253-story-beat-depart.md) (an open challenge still holds the van after a Leave now beat).

## Consequences

- A stop can gate progress on a chat guess without moving quiz-sessions into core or inventing a second poll system.
- Challenge runtime is keyed like polls, so lifting `challenge-outside-site` later only needs an incident hold policy.
- Authors must put the challenge on an earlier beat than any `{ solved }` check, and give each challenge on a stop its own id (`duplicate-challenge-id`). An answer resolution with no accepted answers parses so an editor can save it, and lint rejects it. A challenge with neither `onSolve` nor a `{ solved }` reader is a lint warning.
- Chat matching is on the hot path; the in-process open-challenge hint keeps a quiet room to zero Redis reads.

## See also

- [0213. Road trips v1](0213-road-trips-v1.md)
- [0215. Trip Maps as portable JSON](0215-trip-maps-portable-json.md)
- [0231. Trip flow and branches](0231-trip-flow-and-branches.md)
- [0245. Story beats](0245-story-beats.md)
- [0252. Story beat polls](0252-story-beat-polls.md)
