# 0248. Key-item gated trip events

**Date:** 2026-12-04
**Status:** Accepted. Amended by [0295](0295-one-stop-list-and-event-challenges.md) (`stops`)

## Context

Conditions ([0239](0239-trip-conditions-and-key-items.md)) gate outcomes, story beats ([0245](0245-story-beats.md)), and shop offers, but never a whole trip event. An author who wants an event to happen only when the van holds a key item (an usher who waves the van through only if it has a ticket stub) has to gate every beat. Even then the event still fires its effect, resolution chain, and log entry.

## Decision

1. **`tripEventSchema.when?: TripCondition`**, the same condition type used everywhere else. Absent always holds.
2. **Mile events are checked when the van reaches the mile** (`fireScripted`), against the van's keys at that moment. If the check fails, the event is added to `scriptedFired` and nothing else happens: no narrative, beats, effect, resolution, or incident log. A failed event is skipped for good and is never re-checked if the key turns up later. An event reached while the van is stopped is checked on arrival at its mile, before it queues.
3. **Fuel events are checked when the tank runs dry.** `fuelEvent(map, facts?)` returns the first `fuel` event whose `when` holds, or the built-in Out of Gas if none does. The chosen event's id is stored on the queued incident, and `eventFor` looks it up by that id, so the choice is not made again when the incident starts. Called without `facts` (in authoring previews), it ignores conditions.
4. **Lint.** `conditionSources` includes `events.N.when`, so the existing `unknown-key` check and the Flow panel's `readBy` cover event gates. `multiple-fuel-events` now fires only when a fuel event comes after an *unconditional* one, which would make it unreachable.
5. **Editor.** `TripEventCard` shows a "Requires" pill when the trip has key items or the event already has a gate. It edits the gate with the shared `TripConditionField`. A gated card gets the gated style, and the Game Studio overview shows an "Only if …" badge.

## Consequences

- An author can make an event optional with one field. The Game Studio simulator runs the same transitions, so a gate can be tested there by toggling the key.
- A gate is checked once. Picking up the key after passing the mile doesn't bring the event back.
- Several fuel events can now coexist as an ordered fallback chain.
