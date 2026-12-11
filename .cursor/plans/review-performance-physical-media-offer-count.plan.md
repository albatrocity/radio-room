---
name: Performance review — physical media offer count
overview: Numeric 1–8 samples are fine at current load. count "all" on a wide library filter can inflate per-user Redis shop instances and USER_GAME_STATE payloads with the full derived catalog.
todos:
  - id: p1
    content: P1 — Lint when count is all on an unbounded library filter
    status: completed
  - id: p2
    content: P2 — Deduplicate identical all-shelf instance writes
    status: completed
  - id: p3
    content: P3 — Bound shop-offer UI cost for large shelves
    status: completed
isProject: false
---

# Performance review: physical media offer count

**Date:** 2026-12-11
**Boundary:** Uncommitted files from the per-stop physical media offer count implementation (ADR 0267), plus one hop into shopping-session assign / `contributeToUserGameState` / shop UI
**Scale lens:** current ≈ 1 room/month, &lt;100 concurrent; growth possible
**Verdict:** Healthy for sample sizes 1–8. Growth risk is `count: "all"` with a room-wide library filter — intentional per ADR 0267, but it turns a 3-offer visit into a full-catalog visit on the stop-open hot path.

## Inventory

| Layer          | What this diff touches                                                                                                                                                                                                                                                                             |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Types / schema | Optional `PhysicalMediaStock.count` (`1–8` \| `"all"`) in [`Inventory.ts`](packages/types/Inventory.ts), Zod, Capabilities comments, trip map schema                                                                                                                                               |
| Derive         | [`physicalMediaStockOf`](packages/road-trip-map/src/derive.ts) treats `count` as stock, not a legacy carry                                                                                                                                                                                         |
| Hot path       | [`ShoppingSessionHelper.assignInstanceForUserId`](packages/plugin-base/helpers/ShoppingSessionHelper.ts) samples `count` or returns every `availableItems` shortId for `"all"`                                                                                                                     |
| One hop        | [`buildShoppingInstance`](packages/game-logic/src/shoppingSessionCatalog.ts) already embeds full `listedShortIds`; `"all"` also grows `offers[]` with cover URLs. [`contributeToUserGameState`](packages/plugin-item-shops/index.ts) runs `ensureAlbumArtworkForShortIds` over every offer shortId |
| Studio only    | [`TripPhysicalMediaService`](apps/game-studio/src/components/tripMap/TripPhysicalMediaService.tsx), sim line, overview HTML, README, ADRs, tests                                                                                                                                                   |

Hot-path shape: stop opens → `openRoomShop` → `startSession` loops users → per user sample/build/HSET instance → clients refetch user game state with `currentShopInstance.offers`. Numeric `count` stays ≤8. `"all"` is uncapped against the matched derived catalog.

## Findings

| ID  | Sev | When  | Title                                                            | Location                                                                                             | Failure mode                                                                       |
| --- | --- | ----- | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| F1  | P1  | Near  | `"all"` copies the whole matched bin into each traveler's offers | `sampleOfferShortIds` + `buildShoppingInstance`                                                      | Redis JSON and `USER_GAME_STATE` grow with albums × online users at stop open      |
| F2  | P1  | Near  | User-state hydrate art/def work scales with offer count          | `contributeToUserGameState` → `ensureAlbumArtworkForShortIds` / `referencedItemDefinitionIdsForUser` | Join/hydrate latency and definition payload size when a wide `"all"` shelf is open |
| F3  | P2  | Near  | Identical `"all"` shelves still written once per user            | `startSession` → `assignInstanceForUserId`                                                           | CPU + Redis writes × users for the same shelf                                      |
| F4  | P3  | Later | Shop tab maps every offer row with no virtualization             | `CurrentShopOffersTemplateComponent`                                                                 | DOM/jank if a visit lists hundreds of records                                      |

## Fix plan (opt-out)

Each item is independent unless **Depends** says otherwise. Default: keep P1; P2–P3 are defer-friendly unless you expect wide `"all"` bins soon.

### P1 — Lint when count is all on an unbounded library filter

- **Addresses:** F1, F2
- **When:** Near
- **Depends:** none
- **Files:** [`packages/road-trip-map/src/lint.ts`](packages/road-trip-map/src/lint.ts), lint tests, optionally Game Studio helper copy
- **Change:** When `services.physicalMedia.count === "all"` and `library` is present with no formats and no genres (or `library: {}`), emit a lint **warning** that every traveler will see the room's full derived catalog. Does not change runtime; authors can still ship it (ADR 0267 allows uncapped `"all"`).
- **Done means:** A map with `{ library: {}, count: "all" }` warns; a narrowed filter or picks-only `"all"` does not.
- **Risk:** Low — authoring signal only.

### P2 — Deduplicate identical all-shelf instance writes

- **Addresses:** F3 (helps F1 write amplification)
- **When:** Near
- **Depends:** none
- **Files:** [`ShoppingSessionHelper.ts`](packages/plugin-base/helpers/ShoppingSessionHelper.ts) (and/or item-shops room-shop open path)
- **Change:** When `count === "all"`, build the offer list once and persist the same payload for each user (still per-user keys if purchase mutates availability). Avoids N× rebuild of the same shelf.
- **Done means:** Opening an `"all"` stop with U users performs one catalog sample/build and U cheap writes (or shared read + clone), not U full builds.
- **Risk:** Medium — must keep per-user purchase/sold-out semantics correct.

### P3 — Bound shop-offer UI cost for large shelves

- **Addresses:** F4
- **When:** Later
- **Depends:** none
- **Files:** [`CurrentShopOffersComponent.tsx`](apps/web/src/components/PluginComponents/templates/CurrentShopOffersComponent.tsx) (or a shared list wrapper)
- **Change:** Virtualize or window the offer list when `offers.length` is large (e.g. &gt; ~24). Measure first if no map uses wide `"all"` yet.
- **Done means:** A 200-offer instance does not mount 200 detail rows at once.
- **Risk:** Low–medium — list virtualization edge cases with artwork/detail open.

## Measurement / validation notes

- Open a stop with `count: "all"` and `library: {}` against a large local library; watch Redis `shopping-session:instances` value sizes and `USER_GAME_STATE` payload size vs a `count: 3` stop.
- Sanity-check join/hydrate latency when ~50 users are online as the shop opens.
- Numeric 1–8 needs no special measurement beyond existing shopping-session tests.

## Explicit non-actions

- **Capping `"all"` at runtime** — would contradict Accepted [ADR 0267](docs/adrs/0267-physical-media-offer-count.md); only via a superseding ADR.
- **`listedShortIds` already O(bin)** on every instance — pre-existing; this change did not introduce it. Fix only if touching instance shape anyway.
- **Studio editor / overview / README** — authoring path; not show-time hot path.
- **Sample sizes 1–8** — same shape as today's 3; no bottleneck at current load.

## Opt-out checklist

Reply with decisions (keep is default for P1 Near):

- [ ] P1 — keep / drop / defer
- [ ] P2 — keep / drop / defer
- [ ] P3 — keep / drop / defer
