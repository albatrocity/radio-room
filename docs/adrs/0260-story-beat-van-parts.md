# 0260. Install and remove van parts from story beats (`install-part`, `remove-part`)

**Date:** 2026-12-09
**Status:** Accepted

## Context

Story beats ([ADR 0245](0245-story-beats.md)) can hand inventory items to travelers via `give-item` ([ADR 0239](0239-trip-conditions-and-key-items.md)) and apply timed van grants via `van-effect` ([ADR 0251](0251-story-beat-van-effects.md)). Authors also need a beat to put a lasting van part on the van — for example fitting Deluxe Tires after a delivery — without filling every online inventory or inventing a timed grant. Installed parts already live in `TripState.parts` (one per slot) and appear on the Van tab Mods list when a traveler uses the item ([ADR 0213](0213-road-trips-v1.md), [ADR 0228](0228-trip-events.md)). Outcomes must still expand only through `outcomes.ts` ([ADR 0222](0222-trip-flow.md)).

## Decision

1. **Outcome kinds `install-part` and `remove-part`** on `tripOutcomeSchema` (`@repo/road-trip-map`), available anywhere `tripOutcomesSchema` is used (story beats, choice options, items):
   - `part`: a full van-part definition id (`road-trip:road-grip-tires`, etc.). Consumables, fuel, the trip guide, and key items are invalid.
   - `by?`: optional credit string (1–40 characters) for the Van-tab Mods line and the chat sign. When omitted, the runtime uses the outcome source label (site name, event name, item user’s name, or “The host”).
   - `when?`: optional `TripCondition`, checked against the snapshot as the outcome list starts.
2. **Flow.** `outcomes.ts` expands `install-part` to `PART_INSTALL` and `remove-part` to `PART_REMOVE`. A van flow handler writes `TripState.parts` with the same slot rules as a traveler install: same part already installed is a no-op; a different part in that slot replaces it; remove no-ops when that part is not installed. Non-traveler credits store `userId: "story"` and `name` from `by` or the source label. Install reuses the part’s `installed` catalog line and `part-installed` log; remove logs `part-removed` and signs that the part was removed. `commitTransition` opens a new leg when mph or burn changes.
3. **Catalog rename.** The tires part’s player-facing name is Deluxe Tires; the short id stays `road-grip-tires` and the definition id stays `road-trip:road-grip-tires`.
4. **Lint & editor.** Map lint errors `unknown-part` when `part` is not a `VAN_PARTS` id. Game Studio’s outcome menu offers “Install van part” and “Remove van part” with a part picker and optional “Installed by” field.

## Consequences

- **Positive:** Beats can outfit the van without wasting inventory slots, and the Van tab shows the same Mods credit as a player install.
- **Negative:** A story install and a traveler install share one slot; a beat that installs a part already fitted is silent.
- **See also:** [ADR 0222](0222-trip-flow.md), [ADR 0228](0228-trip-events.md), [ADR 0245](0245-story-beats.md), [ADR 0251](0251-story-beat-van-effects.md).
