import { INTERFACE_GROOVE_FLAG } from "@repo/plugin-base"
import { timedModifierEffect } from "../shared/behaviorHelpers"
import { createItem } from "../shared/types"
import { JOKER_FLAG } from "../textEffects/flags"

const RUMPLEMINTZ_SHOT_DURATION_MS = 3 * 60_000

export const rumplemintzShot = createItem({
  shortId: "rumplemintz-shot",
  definition: {
    name: "Rumplemintz Shot",
    description: "You're going to make a fool of yourself.",
    stackable: true,
    maxStack: 3,
    tradeable: true,
    consumable: true,
    requiresTarget: "user",
    coinValue: 12,
    icon: "GlassWater",
    rarity: "common",
  },
  use: timedModifierEffect({
    modifierName: "rumplemintz_shot",
    effects: [
      {
        type: "flag",
        name: INTERFACE_GROOVE_FLAG,
        value: true,
        intent: "negative",
        durationMs: RUMPLEMINTZ_SHOT_DURATION_MS,
      },
      {
        type: "flag",
        name: INTERFACE_GROOVE_FLAG,
        value: true,
        durationMs: RUMPLEMINTZ_SHOT_DURATION_MS,
      },
      {
        type: "flag",
        name: JOKER_FLAG,
        value: true,
        intent: "negative",
        durationMs: RUMPLEMINTZ_SHOT_DURATION_MS,
      },
    ],
    successMessage: "Rumplemintz Shot downed. It was lost with use.",
    describe: ({ isSelf, actor, target }) =>
      isSelf
        ? `${actor} took a Rumplemintz Shot and is making a fool of themselves`
        : `${actor} handed ${target} a Rumplemintz Shot`,
  }),
})
