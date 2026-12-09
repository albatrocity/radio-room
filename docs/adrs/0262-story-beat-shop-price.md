# 0262. Adjust shop prices from a story beat (`adjust-price`)

**Date:** 2026-12-09
**Status:** Accepted

## Context

Story beats can already hand items and coins, open polls, and leave a stop early ([ADR 0245](0245-story-beats.md), [ADR 0255](0255-story-beat-give-coin.md), [ADR 0252](0252-story-beat-polls.md), [ADR 0253](0253-story-beat-depart.md)). Authors also want a beat — a sale after a poll, a free shelf as a reward, a markup when the room is flush — to change every buy price at the shop the van is parked at, without rewriting offer `basePrice`s or inventing a parallel shop channel.

Buy prices already re-scale on read: session `costScale` and a traveler's `shop:price` multiplier ([ADR 0162](0162-economy-scale-for-game-sessions.md), [ADR 0237](0237-trip-books-gas-canister-weighted-votes.md)). A stay-scoped round scale fits that path. Gas funds lock their quote when they open, before arrival beats ([ADR 0217](0217-trip-funds-escrow-pool-and-levy.md)), so the pump is not the shop.

## Decision

1. **Outcome kind `adjust-price`** on `tripOutcomeSchema` (`@repo/road-trip-map`), available anywhere `tripOutcomesSchema` is used (story beats and choice options):
   - `percent`: integer `-100..300`, excluding `0` (a no-op). Scale is `(100 + percent) / 100`, so `-25` is 0.75×, `+50` is 1.5×, and `-100` is free (0×). `+300` matches the 4× ceiling of a van-effect `factor`.
   - `when?`: optional `TripCondition`, checked against the snapshot as the outcome list starts.
2. **Stay-scoped scale.** While the van is parked at a site with an open shop, the outcome multiplies `SiteRuntime.shopPriceScale` (default 1) by that factor and pushes an `adjust-price` effect. Leaving clears the field and closes the round; a later visit starts at full price. Stacked adjustments multiply; after `-100`, later factors stay free until the van leaves. Off a parked shop (driving, event on the road, departure beat after the shop closed), the outcome is a no-op with no sign.
3. **Item Shops round scale.** `OpenRoomShopRequest.priceScale` and `RoomShopScope.priceScale` carry the absolute combined scale (including `0`). `ShopAccessCapability.setRoomShopPriceScale(scopeId, priceScale)` updates the open round and emits `SHOPPING_SESSION_UPDATED`. `ShoppingSessionHelper.getInstance` multiplies session `costScale`, the traveler's `shop:price`, and the round scale on every read so the shelf and charge match. When the combined scale is exactly `0`, each offer's `price` is set to `0` without `scalePrice` (which treats `0` as missing and floors at 1). Partial cuts still floor at 1 coin. Sellback and buyback stay as authored. Gas and incident funds are unchanged.
4. **Lint & editor.** Map lint errors `adjust-price-on-departure` on a site departure beat and `adjust-price-without-shop` on a site with no shop. Game Studio's outcome menu offers "Adjust prices" with a signed percent; site departure beats hide it. Events and choices may author it (runtime no-ops off a shop).

## Consequences

- **Positive:** Authors can mark a stop's shelf up, down, or free from the same closed outcome list, without new sockets or rewriting catalog prices. Late joiners and purchases see the same number.
- **Negative:** Stacked road signs name each beat's percent, not the combined scale. A free shelf cannot be undone by a later markup in the same stay. `getInstance` reads the room-shop scope on every shop view and buy.
- **See also:** [ADR 0214](0214-declared-plugin-capabilities.md), [ADR 0245](0245-story-beats.md), [ADR 0162](0162-economy-scale-for-game-sessions.md).
