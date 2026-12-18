---
name: Challenge-gated trip stops
overview: "Add map-defined stop challenges: listeners guess in chat, a correct answer queues an author-picked track and releases the van, and Leave now remains the host override."
todos:
  - id: adr-schema
    content: "ADR 0274 plus map schema: site challenge, acceptedAnswers, enqueue outcome, TripTrackPick, lint, spoiler-safe parse"
    status: pending
  - id: hold-and-leave
    content: Challenge hold blocker, park/depart wait, Leave now clears hold without enqueue, host mark-solved
    status: pending
  - id: chat-solve
    content: Road-trip chat matching while a challenge is open; first accepted answer solves and runs onSolve
    status: pending
  - id: enqueue-outcome
    content: enqueue outcome via context.queue after CAS; resolve TripTrackPick with catalog fallback
    status: pending
  - id: studio-sim-export
    content: Game Studio authoring and track picker, trip sim solve step, studio-bridge, recap/export
    status: pending
isProject: false
---

# Map-defined stop challenges

Stops become places where a challenge can gate progress. The troll is the working example: the van parks, he describes a song stuck in his head, listeners type the title in chat, and the van stays until that guess lands or a host hits **Leave now**. On a solve, the author-selected version of the song is added to the queue at `next` or `last`, then the van is released. Guesses stay in chat, so the queue stays clean.

Road-trip owns the one-question gate. Quiz-sessions stays the standalone trivia plugin. Moving quiz to core is out of scope.

## Current stop model

A stop is a timed park. [`parkAt`](packages/plugin-road-trip/trip/stops.ts) adds a `parked` blocker with `until = now + parkMinutes` (site override, else `tuning.parkMinutes`, max 60). The park timer, a story-beat `depart` ([ADR 0253](docs/adrs/0253-story-beat-depart.md)), and admin **Leave now** all call `finishPark`. Story beats can narrate, open a room poll, branch on `chose`, and leave early. They cannot wait on a chat guess. [`TripCondition`](packages/road-trip-map/src/schema.ts) only knows `has` and `chose`. There is no outcome that enqueues a track.

The closest hold is a gas fund: the park clock can expire while the fund blocker still keeps the van. [`departSiteHandler`](packages/plugin-road-trip/trip/flow/departSite.ts) already waits on an open gas fund for that stop. **Leave now** settles the fund, then leaves. Challenge holds follow that shape.

The trip must not activate segments ([ADR 0213](docs/adrs/0213-road-trips-v1.md), [ADR 0266](docs/adrs/0266-show-segment-trip-map.md)). Challenge copy and answers live on the map, which is already server-only ([ADR 0215](docs/adrs/0215-trip-maps-portable-json.md)).

Plugins enqueue through [`context.queue.enqueueTracks`](packages/types/Plugin.ts) ([ADR 0198](docs/adrs/0198-plugin-queue-blocks.md)): `at: "next"` is the head of the waiting queue, `at: "end"` is the tail. Map authoring calls the tail `"last"`. `"next"` is app-controlled only. Road-trip does not use `context.queue` today. Queue writes run after the trip CAS in `runEffects`, never from a `MESSAGE_RECEIVED` handler ([ADR 0200](docs/adrs/0200-queue-follow-ups-before-queue-changed.md)).

```mermaid
flowchart TD
  arrive[Van parks] --> hold[Challenge hold]
  hold --> chat[Chat guess]
  hold --> leaveNow[Admin Leave now]
  chat -->|accepted| solve[onSolve]
  solve --> enqueue[Enqueue author track]
  enqueue --> release[Drop hold and leave]
  leaveNow --> releaseNoTrack[Drop hold and leave]
```

## Map shape

Add `challenge` on [`siteSchema`](packages/road-trip-map/src/schema.ts), authored in Game Studio next to story beats:

```ts
challenge: {
  id: "troll-song",
  prompt?: string,                 // omit to rely on arrival dialogue
  acceptedAnswers: string[],       // chat only
  expectedMinutes?: number,        // ETA / parkPlan only
  onSolve?: TripOutcome[]          // enqueue, narrative, give-key, depart, ...
}

{ kind: "enqueue", at: "next" | "last", track: TripTrackPick }
```

A site with `challenge` always holds. `parkMinutes` still sizes the stay for shops and elapsed beats; the hold keeps the van after that clock if the riddle is open.

`TripTrackPick` snapshots a designer-chosen playable track, same idea as [`PhysicalMediaPick`](docs/adrs/0224-record-picks.md): `source`, `id`, `title`, `artist`, optional `imageUrl`. Game Studio already searches Spotify and Navidrome for albums; this needs **track** search on those sources, plus YouTube when the hosted editor can reach it. Title and artist travel with the pick so a room can re-resolve when the authoring id is missing.

`acceptedAnswers` and the enqueue pick never go out on `TripStore`. Listeners see the prompt, `parkedStatus`, and a hold with no fake countdown. The payoff title appears when the track lands in the queue.

Lint: a challenge needs `acceptedAnswers`; `onSolve` may include `enqueue` and `depart`; secrets stay off the client projection. Destination sites do not take a challenge.

Story beats stay the scene. Arrival dialogue can be the troll talking. The challenge runtime posts “Answer in chat” when `prompt` is set, or when arrival beats did not already ask.

## Runtime hold

- On park, add a `challenge` blocker with no `until` (speed stays 0 after the park clock).
- Park timer, `depart` beat, and park expiry wait while that hold is live, the same way leave already waits on a gas fund.
- A correct chat guess dispatches a flow event, runs `onSolve`, drops the hold, then leaves.
- **Leave now** drops the hold, settles gas if needed, and `finishPark`. It does not enqueue the payoff. The host can still queue by hand.
- Optional authored failsafe: a long `until` on the hold. No silent default.

`parkPlan` and the live ETA use `expectedMinutes` while the challenge is still ahead, and treat an open hold as unknown remaining time.

New ADR **0274** records: challenge holds as a motion blocker ([ADR 0213](docs/adrs/0213-road-trips-v1.md)), map fields ([ADR 0215](docs/adrs/0215-trip-maps-portable-json.md)), chat resolution, the `enqueue` outcome, and flow-only phase changes ([ADR 0231](docs/adrs/0231-trip-flow-and-branches.md)). Update the ADR index.

## Chat resolution

Road-trip matches chat while a challenge is open, using the same exact normalized compare as [`plugin-quiz-sessions/matching.ts`](packages/plugin-quiz-sessions/matching.ts). Implement `transformChatMessage` and keep `MESSAGE_RECEIVED` for the competitive-visible path only if needed ([ADR 0044](docs/adrs/0044-plugin-chat-message-transform-and-text-segments.md)). Default: drop the winning guess from chat, cooperative first-correct ([ADR 0172](docs/adrs/0172-cooperative-participation-mode.md)). No quiz leaderboard in this slice.

The chat path records the solve in `mutateTrip`. `runEffects` then enqueues. Matching does not write the queue.

Add a host action **Mark solved** beside **Leave now**, so a near-miss title can still clear the gate and run `onSolve`, including the enqueue.

## Enqueue outcome

`enqueue` is a normal `TripOutcome` in [`tripOutcomeSchema`](packages/road-trip-map/src/schema.ts) and [`outcomes.ts`](packages/plugin-road-trip/trip/flow/outcomes.ts). A solve list can narrate, enqueue at `next`, and `depart`. Authors can also put `enqueue` on an ordinary beat when a stop should drop a song in without a riddle.

Runtime, in `runEffects`:

1. Resolve `TripTrackPick`. Prefer authored `source` + `id` when that source is in the room catalog. Otherwise `context.catalog.searchTracks` on title and artist across room sources ([ADR 0197](docs/adrs/0197-plugin-catalog-search.md)), with no `userId`.
2. `enqueueTracks(..., { at: at === "last" ? "end" : "next" })`. Plugin enqueue skips listener validation.
3. Attribute the add to road-trip.
4. Lookup failure warns the host and still releases the van.
5. If the room is not app-controlled, `"next"` falls back to `"end"` and warns ([ADR 0063](docs/adrs/0063-segment-attached-track-lists.md)).

The payoff is a normal queue row, unpinned.

## Studio, sim, export

- Game Studio: challenge fields on [`TripSiteCard`](apps/game-studio/src/components/tripMap/TripSiteCard.tsx), track picker for `enqueue`, lint, spoiler-safe preview.
- Trip simulator ([ADR 0221](docs/adrs/0221-game-studio-trip-simulator.md)): a “solve challenge” step so auto-play can leave a held stop. Record the enqueue intent without a live queue.
- studio-bridge: preview store/UI; stub `enqueueTracks` if the sandbox queue should show the payoff.
- Recap/export: solved vs host-released, and that a track was queued, without accepted answers.

## Build order

1. ADR 0274, schema, parse, lint.
2. Hold, **Leave now**, **Mark solved**.
3. Chat matching and `onSolve`.
4. `enqueue` outcome, catalog resolve, Studio track pick.
5. Studio challenge card, sim, export, studio-bridge.

Tests: hold survives park expiry; chat solve enqueues and leaves; wrong chat does nothing; **Leave now** leaves without enqueue; missing track still leaves; `TripStore` omits answers and the pick.
