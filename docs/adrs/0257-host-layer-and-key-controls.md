# 0257. Host controls for layers and key items

**Date:** 2026-12-07
**Status:** Accepted

## Context

A trip can unlock or lock layers and give or take key items through story outcomes, map items, and shops ([0231](0231-trip-flow-and-branches.md), [0236](0236-trip-defined-maps.md), [0239](0239-trip-conditions-and-key-items.md)). The Game Studio trip simulator already exposes host toggles for both. Live-room admins have no equivalent while a show is running: they must wait for an authored beat or invent a workaround.

Putting the roster on the public `TripStore` would spoil locked layer names and unheld keys for every listener ([0213](0213-road-trips-v1.md) decision 8). Quick Access selects cannot list this room's layers either: `getPluginSchemas` builds the config form from a factory instance with no room.

## Decision

1. **Host moves are the existing flow events.** Admin unlock / lock / give / take dispatch `LAYER_UNLOCK`, `LAYER_LOCK`, `KEY_GIVE`, and `KEY_TAKE` with `by: { kind: "host" }`, the same path the simulator uses. In-world effects stay in the layer and van entities: unlock posts the layer sign and marks stops already behind the van as missed; lock posts the closed sign and cancels that layer's open votes; giving a key posts its `foundNarrative` and the Van sheet credits "The host"; taking a key is quiet. Shops and beats already open are not re-checked.
2. **Roster is an admin-socket action result, never a store field.** `hostBoard` returns `{ layers, keyItems, canEdit }` only to the requesting admin socket via `PLUGIN_ACTION_RESULT.data`. Locked names and unheld keys never enter `TripStore`. `canEdit` is true only while the trip is `loaded` or `driving`.
3. **Mutating actions.** `setLayer { layerId, unlocked }` and `setKeyItem { keyId, held }` are admin-only, refuse unknown ids and a trip that is not loaded or driving, and are no-ops when the machine already holds the desired phase. They are not listed in Quick Access's schema action buttons.
4. **Surfaces.** One `RoadTripHostBoard` UI loads `hostBoard` and flips switches with the desired state. It appears in the Road Trip Quick Access panel (both groups), as an `adminOnly` `road-trip-host-board` on the Trip tab (`group: "layers"`) and Van tab (`group: "keys"`). The board refetches when the public trip store changes so a story outcome moves the switch.
5. **Action acks are stamped.** `PLUGIN_ACTION_RESULT` carries `pluginName` and `action` so a roster refresh cannot settle another button's wait. Clients ignore a result whose `action` is present and not the one they requested.

## Consequences

- Hosts can correct or advance a trip mid-show without rewriting the map.
- Spoiler-safe projection stays intact: listeners still never see locked layer names.
- Trade-off: the admin roster is pull-based. A second admin's flip updates the board only after the next `TRIP_UPDATED` refetch (or a manual refresh), not as a pushed private store.
- Studio preview answers `hostBoard` with an empty roster; the Game Studio sim page remains the place to toggle a live sim.

## See also

- [0213. Road trips v1](0213-road-trips-v1.md) (spoiler-safe store)
- [0236. Trip-defined maps](0236-trip-defined-maps.md)
- [0239. Trip conditions and key items](0239-trip-conditions-and-key-items.md)
- [0074. Quick Access admin panels](0074-quick-access-admin-panels.md)
- `packages/plugin-road-trip/trip/simRoom.ts` (`toggleLayer`, `toggleKeyItem`)
