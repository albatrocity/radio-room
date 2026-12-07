import { INTERFACE_GROOVE_FLAG } from "@repo/plugin-base"
import { timedModifierEffect } from "../shared/behaviorHelpers"
import { createItem } from "../shared/types"
import { GROW_FLAG } from "../textEffects/flags"

const TEQUILA_SHOT_DURATION_MS = 3 * 60_000

export const tequilaShot = createItem({
  shortId: "tequila-shot",
  definition: {
    name: "Tequila Shot",
    description: "A well pour. Gets the job done.",
    stackable: true,
    maxStack: 3,
    tradeable: true,
    consumable: true,
    requiresTarget: "user",
    coinValue: 8,
    icon: "GlassWater",
    rarity: "common",
  },
  use: timedModifierEffect({
    modifierName: "tequila_shot",
    effects: [
      {
        type: "flag",
        name: INTERFACE_GROOVE_FLAG,
        value: true,
        intent: "negative",
        durationMs: TEQUILA_SHOT_DURATION_MS,
      },
      {
        type: "flag",
        name: GROW_FLAG,
        value: true,
        intent: "positive",
        durationMs: TEQUILA_SHOT_DURATION_MS,
      },
    ],
    successMessage: "Tequila Shot downed. It was lost with use.",
    describe: ({ isSelf, actor, target }) =>
      isSelf
        ? `${actor} took a Tequila Shot and is feeling the groove`
        : `${actor} handed ${target} a Tequila Shot`,
  }),
})
