# 0252. Story beat polls (`poll` outcome, `chose` condition)

**Date:** 2026-12-07
**Status:** Accepted. Amended by [0274](0274-stop-challenges-and-queued-tracks.md) (`{ solved }` deferred arming). Amended by [0295](0295-one-stop-list-and-event-challenges.md) (option results)

## Context

Story beats ([ADR 0245](0245-story-beats.md)) can already gate on key items ([ADR 0239](0239-trip-conditions-and-key-items.md)) and apply outcomes including timed van effects ([ADR 0251](0251-story-beat-van-effects.md)). Authors want a stop to ask the room a question mid-park — for example, whether to let a rookie mechanic work for free — and then have a later beat tell a mishap story only if the room agreed.

Keys are the wrong fact for that. They last the whole trip, and elapsed beat `when` is snapshotted when the van parks, before a mid-stop poll can close. Event `choice` resolutions already open room polls, but they live on the incident step list and apply option outcomes immediately; they are not a stop-local fact later beats can read.

## Decision

1. **Outcome kind `poll`** on `tripOutcomeSchema`, authored only on site or event story beats:
   - `id`, `question`, `options` (2–4 `{ id, label }`), `default` (one of the option ids), `minutes` (positive, at most 10).
   - Options carry no outcomes. Follow-up story and effects are later beats gated on the winner.
2. **Condition leaf `{ chose: pollId, option: optionId }`** on `TripCondition`. False until that poll has a winner on the current stop or event's beat run; then true only for the winning option. Composes with `has`, `not`, `all`, and `any`.
3. **Stop-local storage.** The winner lives on `BeatRun.decisions` and is dropped when the stop or event ends. Anything that should matter at a later stop is an existing `give-key` on a beat that required `{ chose }`.
4. **Arming.** Elapsed beats whose `when` does not read `chose` keep the park-time snapshot ([ADR 0245](0245-story-beats.md)). Elapsed beats whose `when` reads `chose` wait until the poll closes, then arm only if the full `when` holds (firing immediately when their minute has already passed). Departure beats already re-check `when` on leave; an open story poll closes on `default` first so they see a winner.
5. **Runtime.** Reuse the vote entity with `VoteTarget` `{ kind: "story"; target; pollId }`. One room poll at a time. `outcomes.ts` expands `poll` to `OPEN_POLL`.

## Consequences

- **Positive:** Mid-stop room votes gate later beats without polluting the trip-long key inventory or inventing a second poll system.
- **Negative:** Beats that read `chose` need deferred arming; authors must put the poll on an earlier beat than any check.
- **See also:** [ADR 0222](0222-trip-flow.md), [ADR 0239](0239-trip-conditions-and-key-items.md), [ADR 0245](0245-story-beats.md).
