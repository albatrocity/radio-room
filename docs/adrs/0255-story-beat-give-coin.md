# 0255. Give coins from a story beat (`give-coin`)

**Date:** 2026-12-07
**Status:** Accepted

## Context

Story beats can already hand inventory items to online travelers via `give-item` ([ADR 0239](0239-trip-conditions-and-key-items.md), [ADR 0246](0246-give-physical-media.md)) and apply ambient effects via `apply-effect` ([ADR 0247](0247-story-beat-user-effects.md)). Authors also want beats and choice options to pay out a fixed coin reward — a tip at a stop, a prize after a poll — without inventing a parallel payout path outside the closed outcome list.

## Decision

1. **Outcome kind `give-coin`** on `tripOutcomeSchema` (`@repo/road-trip-map`), available anywhere `tripOutcomesSchema` is used (story beats and choice options):
   - `amount`: integer `1..100_000` (same ceiling as other trip coin fields), credited per recipient.
   - `to`: `"everyone" | "random"`, using the same recipient selection as `give-item`.
   - `when?`: optional `TripCondition`, checked against the snapshot as the outcome list starts.
2. **Flow & effect.** `packages/plugin-road-trip/trip/flow/outcomes.ts` expands `give-coin` to `COINS_GIVE`, handled next to `itemsGiveHandler` in `packages/plugin-road-trip/trip/flow/entities/van.ts`, emitting a `give-coins` `TripEffect` without mutating trip state. After the CAS, `RoadTripPlugin` resolves online recipients via `giveItemsRecipients`, credits each with `game.addScore(userId, "coin", amount, "road-trip:give-coin")` (earn scaling and positive coin modifiers apply; no `{ intent: "exact" }`), and posts a road sign naming the authored amount (skipped if nobody is online).
3. **Simulator.** `TripSim` credits in-memory wallets by the authored amount so later automatic levies see the coins; the Game Studio room turns the effect into the same road-sign chat line as live.

## Consequences

- **Positive:** Story beats and choices can pay travelers with the same recipient rules and sign pattern as item handouts, without new sockets or studio-bridge changes (`GAME_STATE_CHANGED` already carries coin).
- **Negative:** The road sign states the authored amount even when earn scale or coin multipliers change what each wallet actually received.
- **See also:** [ADR 0237](0237-trip-books-gas-canister-weighted-votes.md), [ADR 0239](0239-trip-conditions-and-key-items.md), [ADR 0245](0245-story-beats.md).
