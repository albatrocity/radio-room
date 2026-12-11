# 0267. Per-stop physical media offer count

**Date:** 2026-12-11
**Status:** Accepted

## Context

A trip site that sells records pools library matches and picked albums into one bin ([0222](0222-physical-media-carry.md), [0224](0224-record-picks.md)). The shopping session always drew **3** distinct, rarity-weighted records per traveler from that bin. Custom goods already have their own sample (`shop.sample`, 1–8). Authors needed a small flea-market stall (one or two records) and a full shelf that lists every matching album, without changing how custom offers are sampled.

## Decision

1. **Optional `count` on `PhysicalMediaStock`.** `count?: number | "all"` — an integer from 1 to `MAX_PHYSICAL_MEDIA_OFFER_COUNT` (8), or the string `"all"`. Validated by `physicalMediaOfferCountSchema`. Omitted means `DEFAULT_PHYSICAL_MEDIA_OFFER_COUNT` (3). Maps that leave the default do not store the field.
2. **Numeric count samples.** The shopping session draws that many distinct, rarity-weighted items from the shop's `availableItems` (same path as today's 3). If the bin is smaller than the count, the traveler sees every match.
3. **`"all"` lists the full bin.** Every item in `availableItems` is offered, in bin order (library matches, then picks, already deduped by `withPhysicalMediaStock`). There is no random draw and no cap: a wide library filter can put the room's entire derived catalog on one visit. Every traveler sees the same shelf.
4. **Independent of `shop.sample`.** Custom offers stay extras and still follow `shop.sample`. Catalog shops that omit `count` (including Record Store) keep drawing 3.
5. **Scope carries the count.** `count` rides on the stock object through `siteShopRequest`, `openRoomShop`, and late-joiner rebuild. No new capability field.
6. **Authoring.** Game Studio's "Sells physical media" control chooses a sample (1–8) or every record. A sample of 3 omits `count`.

## Consequences

- Authors can size a stop's record shelf without touching the custom-offer sample.
- `"all"` on an empty or room-wide library filter can make a very large visit; that is intentional for curated full bins and a known trade-off for wide filters.
- Existing maps omit `count` and keep drawing 3.

## See also

- [0222. Physical media carry](0222-physical-media-carry.md)
- [0224. Record picks](0224-record-picks.md)
- [0049. Item Shops and shopping sessions](0049-item-shops-and-shopping-sessions.md)
