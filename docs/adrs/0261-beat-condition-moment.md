# 0261. When an elapsed beat's condition is checked (`whenAt`)

**Date:** 2026-12-09
**Status:** Accepted

## Context

Elapsed story beats ([ADR 0245](0245-story-beats.md)) evaluate `when` when the van parks (or an event starts) and stay armed even if a later beat takes the key they required. That keeps the Jarvis reward pattern ("take the CD at +1, then hand everyone a player at +4 keyed on the CD they arrived with"). Authors also want a beat that only fires if the van still holds a key at that minute — for example after Mike takes snacks and gives appreciation — without inventing a second key solely to arm a later beat. Story-poll beats already wait and re-check ([ADR 0252](0252-story-beat-polls.md)); key conditions had no parallel moment.

## Decision

1. **Optional `whenAt: "arrival" | "now"`** on `siteBeatSchema` and `eventBeatSchema` (`@repo/road-trip-map`). Absent means `"arrival"`. The field lives on the beat, not inside `TripCondition` (shop offers and outcome `when`s keep their own moments).
2. **At arrival (default).** Unchanged from [0245](0245-story-beats.md) decision 3: arm only if `when` holds when the stop parks or the event starts; `deliverBeat` does not check again, so a later `take-key` does not cancel the beat.
3. **Now.** Arm the elapsed beat even if `when` is false at park time. When its minute arrives, `deliverBeat` checks live keys (and any story-poll winners already recorded on the run). If `when` fails, mark the beat fired with no narrative and no outcomes. It does not wait for a later grant.
4. **Ignored on.** Arrival beats (already checked at park), departure beats (already checked when the van leaves), and beats whose `when` reads a story poll (they stay on the waiting list until the vote closes). Lint warns `when-at-ignored` when `whenAt` is set there.
5. **Editor.** Game Studio shows "At arrival" / "Now" only for an elapsed beat with a key-style `when`. Help text states which snapshot applies.

## Consequences

- **Positive:** Authors can key a mid-stay beat on a key this stop just gave, or keep the arrival snapshot so a take does not cancel a follow-up. Existing maps omit `whenAt` and behave as before.
- **Negative:** "Now" does not mean "wait until the condition becomes true after the minute"; a late grant is a miss.
- **Amends:** [0245](0245-story-beats.md) decision 3 for elapsed beats that set `whenAt: "now"`.
- **See also:** [ADR 0239](0239-trip-conditions-and-key-items.md), [ADR 0252](0252-story-beat-polls.md).
