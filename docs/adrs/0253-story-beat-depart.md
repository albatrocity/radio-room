# 0253. Leave a site from a story beat

**Date:** 2026-12-07
**Status:** Accepted. Amended by [0274](0274-stop-challenges-and-queued-tracks.md) (an open challenge still holds the van)

## Context

A stop's park time is the longest the van will sit there ([ADR 0245](0245-story-beats.md)). Authors want a shorter ending chosen mid-stay — for example a room poll that declines a service, including at a shop that also sells gas — without a second way to stretch the park clock. Leaving early already drops elapsed beats that have not fired and still runs departure beats. Paying for fuel is its own hold: ending the park does not end an open gas fund.

## Decision

1. **Outcome kind `depart`** on `tripOutcomeSchema`. It has no fields besides `when`. `outcomes.ts` expands it to `DEPART_SITE`, which runs the same leave as the park timer (`finishPark`): the parked blocker comes off, the shop closes, open story polls close, departure beats run, and elapsed beats still waiting are dropped.
2. **Authoring rejects two placements** (lint errors):
   - On a departure beat (`depart-on-departure`). Those beats run because the van is already leaving.
   - Anywhere that is not a site story beat (`depart-outside-site`), including events and choice options.
3. **A stop that sells gas may still leave.** If a gas fund for that stop is open when the beat fires, the leave waits; the van stays until the tank is paid for. The editor offers Leave now on any site's arrival or elapsed beats.
4. **The park clock does not grow.** `parkMinutes` stays the longest stay. A shorter ending is a `depart` beat on that timeline.

## Consequences

- **Positive:** Conditional early exits reuse the existing leave path, and the trip's fuel and arrival plan still assume the authored park time.
- **Negative:** An open gas payment can keep the van after a Leave now beat. The arrival sign still announces the full park even when a later beat leaves sooner.
- **See also:** [ADR 0245](0245-story-beats.md), [ADR 0252](0252-story-beat-polls.md).
