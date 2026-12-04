# 0249. Item interface and text effects for `apply-effect`

**Date:** 2026-12-04
**Status:** Accepted

## Context

[0247](0247-story-beat-user-effects.md) added the `apply-effect` outcome with a single effect, `interface-blur`. Item Shops items apply many more ambient effects on use. Each one is a timed modifier flag that a client already renders. Interface flags (`interface_saturate`, `interface_groove`, `interface_dark`) come from `@repo/game-logic`, and the web client draws them as overlays. Chat-text flags (`grow`, `shrink`, `echo`, `coffee_caps`, `snooze`, `scramble`, `red_letter`, …) are each read by a `TextEffectKind` that Item Shops runs on every chat message (`transformChatMessage`). Authors want story beats to apply any of these.

## Decision

1. **`userEffectKindSchema` lists every item interface and text effect**: 4 `interface-*` kinds and 19 `text-*` kinds, each named for what travelers see (`text-caps`, `text-red-o`, …), not for the item.
2. **`USER_EFFECT_CATALOG`** (`@repo/road-trip-map` `userEffects.ts`) maps each kind to a `group` (`interface` / `text`), the modifier `flag`, a `label` and `icon`, a `description`, the `item` that applies it on use, `maxStacks`, `defaultStacks` and `intent`. `maxStacks` is the stack count past which the client changes nothing: blur 7, saturate 2, groove 5, dark 1, grow/shrink/echo 4, scramble and letter colors 3, everything else 1.
3. **`stacks` is now optional.** When it is omitted, the effect's `defaultStacks` applies (3 for blur, as before). The schema rejects stacks above the effect's `maxStacks`. `userEffectStacks(outcome)` resolves and clamps the count. `outcomes.ts` uses it, so `USER_EFFECT` always carries a number. `USER_EFFECT_DEFAULT_STACKS` is removed.
4. **The plugin builds one modifier from the catalog**: named `trip-{kind}`, with one flag effect `{ name: info.flag, value: true, intent: info.intent }` and `stackBehavior: "stack"`, applied through `applyAmbientModifier` as in 0247. Blur keeps the name `trip-interface-blur`. The road sign uses the catalog's label and icon, and its variant follows `intent`. The body says "screen" for interface effects and "chat messages" for text effects.
5. **Text effects need Item Shops in the room.** Road Trip stays decoupled from Item Shops: it only sets flags. If Item Shops is off, a text effect does nothing, and the editor's group label says so.
6. **Drift guards.** A test in `plugin-road-trip` checks the interface flags against the `@repo/plugin-base` constants. A test in `plugin-item-shops` (`items/textEffects/roadTripEffects.test.ts`) checks two things: every text kind's flag changes a chat message through `TEXT_EFFECT_KINDS`, and every single-flag item text effect is in the catalog. `@repo/road-trip-map` is a dev dependency of Item Shops for that test only.
7. **Editor.** The `TripOutcomesEditor` effect picker groups the effects as Interface and Chat text. Changing the effect resets stacks to its default. The stacks input is capped at the effect's max and disabled when the effect doesn't stack. A line below shows the description and the matching item.

## Consequences

- Story beats and choices can apply any ambient effect an item can, with stack counts that match what the client renders.
- A new item text or interface effect fails the Item Shops drift test until it is added to the catalog.
- Flag names are duplicated as strings in the catalog. The drift tests are the only guard.
- Saved maps keep working: `interface-blur` without `stacks` still gets 3, and explicit stacks of 7 or less are still valid for blur.
