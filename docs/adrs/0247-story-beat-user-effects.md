# 0247. Ambient user effects from story beats (`apply-effect`)

**Date:** 2026-12-04
**Status:** Accepted (effect list, stack defaults, and caps partially superseded by [0249](0249-story-beat-item-effects-catalog.md))

## Context

Story beats ([ADR 0245](0245-story-beats.md)) can already hand items to online travelers via `give-item` ([ADR 0239](0239-trip-conditions-and-key-items.md)), but they cannot apply timed UI modifiers (for example, blurring everyone's interface when the van drives through a hazy area, using the same `interface_blur` flag as the Fuzz Pedal).

Applying a modifier through `GameSessionPluginAPI.applyTimedModifier` has two issues for environmental trip effects:

1. **Passive defense intercept ([ADR 0053](0053-targeted-item-use-defense-intercept.md)).** `applyTimedModifier` runs passive defense checks and keeps `skipPassiveDefenseCheck` off the public plugin API so item attacks can be blocked or bounced. Environmental effects are weather, not a player attack — a held Warranty should not announce `"road-trip attacked Sam"`.
2. **Stack duration tail-off.** Calling `applyTimedModifier` in a loop with `stackBehavior: "stack"` extends each new stack's `endAt` past the previous one, stretching a multi-stack blur to `stacks × duration`. Environmental blur stacks should share one `startAt` and `endAt` so they expire together.

## Decision

1. **Outcome kind `apply-effect`** on `tripOutcomeSchema` (`@repo/road-trip-map`), available anywhere `tripOutcomesSchema` is used (story beats and choice options):
   - `effect`: closed enum `userEffectKindSchema` (`"interface-blur"`).
   - `minutes`: positive number `<= 60` (`eventMinutesSchema`).
   - `stacks`: integer `1..7` (`USER_EFFECT_MAX_STACKS = 7`, matching the 14px blur cap in `apps/web/src/lib/screenEffects.ts`; default `3`).
   - `to`: `"everyone" | "random"`, using the same recipient selection as `give-item`.
   - `when?`: optional `TripCondition`.
2. **Flow & effect.** `packages/plugin-road-trip/trip/flow/outcomes.ts` expands `apply-effect` to `USER_EFFECT`, handled next to `itemsGiveHandler` in `packages/plugin-road-trip/trip/flow/entities/van.ts`, emitting a `apply-user-effect` `TripEffect` without mutating trip state. After the CAS, `RoadTripPlugin` resolves online recipients via `giveItemsRecipients`, applies the modifier stacks, and posts a road sign naming the effect and duration (skipped if nobody is online).
3. **`GameSessionPluginAPI.applyAmbientModifier(userId, durationMs, modifier, options?)`** (`packages/types/Plugin.ts`, `packages/server/lib/plugins/PluginGameSessionAPI.ts`):
   - Applies `count` (default `1`, clamped to `>= 1`) instances of `modifier` with a shared `startAt = now` and `endAt = now + durationMs`.
   - Calls `GameSessionService.applyModifier` with `skipPassiveDefenseCheck: true` and no `actorUserId`.
   - Item-use handlers continue to use `applyTimedModifier` so player-targeted items remain subject to passive defense.
4. **Modifier naming.** `interface-blur` writes stacks named `"trip-interface-blur"` carrying `{ type: "flag", name: INTERFACE_BLUR_FLAG, value: true, intent: "negative" }`. Sharing `INTERFACE_BLUR_FLAG` lets it stack visually with Fuzz Pedal in `ModifierBlurLayer`, while a distinct modifier name avoids evicting or colliding with Fuzz Pedal stacks.

## Consequences

- **Positive:** Story beats and choices can apply environmental blur to everyone or one random traveler without triggering player-attack defenses or multiplying duration by stack count.
- **Negative:** Adds a second modifier-application method on `GameSessionPluginAPI`; callers must choose `applyTimedModifier` for player-originated effects and `applyAmbientModifier` for environmental/system effects.
- **See also:** [ADR 0053](0053-targeted-item-use-defense-intercept.md), [ADR 0239](0239-trip-conditions-and-key-items.md), [ADR 0245](0245-story-beats.md).
