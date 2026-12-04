# ADR 0246: Physical Media in Give Item Outcomes

**Status:** Accepted

## Context

Road Trip's `give-item` outcome (ADR 0239) previously accepted only a static item definition ID (`item-shops:*` or `road-trip:*`). Authors wanted story beats and event choices to hand out physical media records (CDs, LPs, cassettes, 45s) from Spotify or the room's local library, just as record-store stops already stock them via `services.physicalMedia` (ADR 0222, ADR 0224).

## Decision

1. **Extend `give-item` in `@repo/road-trip-map`** with an alternative `physicalMedia` payload (mutually exclusive with `item`):
   - `{ mode: "pick", pick: PhysicalMediaPick, condition?: MediaCondition }` — a specific album from Spotify or the local library.
   - `{ mode: "library", library: PhysicalMediaCarry, distinct?: boolean, condition?: MediaCondition }` — a random matching record from the room's local library. When `to: "everyone"`, `distinct: true` gives each online traveler their own random record from the pool; `distinct: false` (default) gives everyone the same randomly picked record.
   - `condition` defaults to `"mint"` when omitted.
2. **Extend `ShopAccessCapability`** in `@repo/types` with `resolvePhysicalMediaGive(req)` and implement it in `@repo/plugin-item-shops`, reusing `registerPicks` for picked albums and `matchingPhysicalMedia` for library filters.
3. **Apply `physicalMediaFrame` metadata** (`{ pluginData: { "item-shops": { physicalMediaFrame: { condition } } } }`) when `RoadTripPlugin.giveItems` hands out resolved physical media so records render with their jacket and condition in inventory.

## Consequences

- Authors can award specific Spotify/library albums or random filtered library records from any story beat or choice outcome without duplicating item-shop resolution logic.
- Static `give-item` outcomes remain unchanged and require no migration.
- Rooms without a matching local library or without playback support for a pick fail gracefully without crashing the beat.
