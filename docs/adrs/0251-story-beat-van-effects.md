# 0251. Timed van effects from story beats (`van-effect`)

**Date:** 2026-12-07
**Status:** Accepted. Amended by [0295](0295-one-stop-list-and-event-challenges.md) (`loan-part` replaces immunity and headway)

## Context

Story beats ([ADR 0245](0245-story-beats.md)) can apply timed ambient UI effects to travelers via `apply-effect` ([ADR 0247](0247-story-beat-user-effects.md)), but they cannot change how the van drives. Installed van parts already compile lasting motion and incident modifiers in `compileVan` ([ADR 0228](0228-trip-events.md)): speed and mpg factors, immunities, an easier traffic jam (Obnoxious Horn), and a waived roadside fee (AAA Card). Authors need the same grants from a beat, for a wall-clock duration, without installing a part.

Incident `slow` already writes timed entries into `state.speedFactors` and splits the trip leg when rates change. There is no parallel channel for economy, immunity, headway, or fee waiver, and story-beat outcomes must still expand only through `outcomes.ts` ([ADR 0222](0222-trip-flow.md)).

## Decision

1. **Outcome kind `van-effect`** on `tripOutcomeSchema` (`@repo/road-trip-map`), available anywhere `tripOutcomesSchema` is used (story beats, choice options, items):
   - `effect`: `"speed" | "economy" | "immune" | "headway" | "waive-fee"`.
   - `minutes`: positive `<= 60` (`eventMinutesSchema`).
   - `label?`: van-tab and immunity-sign copy (max 40).
   - `when?`: optional `TripCondition`.
   - Per effect: `speed` / `economy` require `factor` (`> 0`, `<= 4`, not `1`); `immune` requires `family` (`jam` | `flat` | `engine`); `headway` requires `factor` and `durationScale` (each `> 0` and `<= 1`, defaults matching the Obnoxious Horn); `waive-fee` takes neither.
2. **Runtime grants** live on `TripState.grants`, separate from incident `speedFactors` so a beat cannot collide with a slowdown id. Each application is its own timer; a second grant does not refresh the first. Trip end clears them with `speedFactors` in `closeOpenWork`.
3. **Flow.** `outcomes.ts` expands `van-effect` to `VAN_EFFECT`. A van flow handler stamps `until = now + minutes` and appends the grant. `cruisingMph` multiplies live speed grants; `effectiveGpm` divides by live economy grants. Incident compilation folds live immunities and headway with installed parts (best of crawl factor and duration scale). `openIncidentFund` waives a waivable fee while a fee grant is live without spending an installed AAA card.
4. **Expiry.** `solveThresholds` arms one `factor` schedule per live grant at its `until`. Firing it drops that grant. Speed and economy then open a new leg (`factor-on` / `factor-off`); immunity, headway, and fee grants wake so the van sheet and the next incident see them gone.

## Consequences

- **Positive:** Beats can grant any lasting van-part effect for a set duration, including engine immunity (no current part covers it) and a temporary slowdown or thirstier burn via factors below 1.
- **Negative:** Authors must keep grant labels and durations in the map; overlapping grants multiply and never coalesce.
- **See also:** [ADR 0222](0222-trip-flow.md), [ADR 0228](0228-trip-events.md), [ADR 0245](0245-story-beats.md), [ADR 0247](0247-story-beat-user-effects.md).
