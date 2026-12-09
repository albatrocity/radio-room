# 0259. Reveal a stop from a story beat (`reveal`)

**Date:** 2026-12-09
**Status:** Accepted

## Context

Story beats ([ADR 0245](0245-story-beats.md)) can already unlock layers, hand keys, open mid-stop polls ([ADR 0252](0252-story-beat-polls.md)), and apply other closed outcomes. Fog of war ([ADR 0213](0213-road-trips-v1.md)) still reveals a stop only when the van comes within `revealMiles` or its skip poll opens. Authors want a beat — for example after the room votes yes to deliver snacks — to name a secret stop ahead so it appears on the Trip tab route line by icon and name before proximity would have shown it.

Trip Guide already emits `SITE_REVEAL`, but only for stops marked `secret: false`. A secret stop stays off the store until revealed. Revealing is already data (`revealed: true`), not a phase, so a new outcome can reuse that path without a second fog-of-war channel.

## Decision

1. **Outcome kind `reveal`** on `tripOutcomeSchema` (`@repo/road-trip-map`), available anywhere `tripOutcomesSchema` is used (story beats and choice options):
   - `site`: an existing site id on the map.
   - `when?`: optional `TripCondition`, checked against the snapshot as the outcome list starts.
2. **Flow.** `packages/plugin-road-trip/trip/flow/outcomes.ts` expands `reveal` to `SITE_REVEAL` with `reason: "outcome"`. The site entity already marks the stop revealed, logs it, and posts a "Coming up" sign when the stop is optional, not a mystery, and still ahead. `reason: "outcome"` bypasses the pull-off hold ([ADR 0225](0225-pull-off-sign-hold.md)), the same way Trip Guide does, so an authored reveal while parked still lands. A missing runtime (locked layer, untaken fork), an already-revealed stop, or an unknown id is a no-op. Reveals never undo. The skip poll still opens on its own lead; revealing early does not force an exit vote.
3. **Lint & editor.** Map lint errors `unknown-site` when `site` is not on the map. Game Studio's outcome menu offers "Reveal stop" with a site picker. The trip overview story list names which beat reveals which stop. The live store and route line need no client change: a revealed secret stop is already sent with name and icon.

## Consequences

- **Positive:** Authors can tip a secret stop into the route diagram from a poll or other beat without unlocking a whole layer or marking the stop `secret: false`.
- **Negative:** An early reveal can name a stop long before its exit, which is intentional for delivery quests and similar beats.
- **Amends:** [0213](0213-road-trips-v1.md) decision 7 — a stop reveals at the earlier of `revealMiles`, its skip poll, or a `reveal` outcome.
- **See also:** [ADR 0225](0225-pull-off-sign-hold.md), [ADR 0245](0245-story-beats.md), [ADR 0252](0252-story-beat-polls.md).
