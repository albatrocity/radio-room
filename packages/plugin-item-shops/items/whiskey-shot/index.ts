import { INTERFACE_GROOVE_FLAG } from "@repo/plugin-base"
import { timedModifierEffect } from "../shared/behaviorHelpers"
import { createItem } from "../shared/types"
import { GROW_FLAG } from "../textEffects/flags"

const WHISKEY_SHOT_DURATION_MS = 3 * 60_000

export const whiskeyShot = createItem({
  shortId: "whiskey-shot",
  definition: {
    name: "Whiskey Shot",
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
    modifierName: "whiskey_shot",
    effects: [
      {
        type: "flag",
        name: INTERFACE_GROOVE_FLAG,
        value: true,
        intent: "negative",
        durationMs: WHISKEY_SHOT_DURATION_MS,
      },
      {
        type: "flag",
        name: GROW_FLAG,
        value: true,
        intent: "positive",
        durationMs: WHISKEY_SHOT_DURATION_MS,
      },
    ],
    successMessage: "Whiskey Shot downed. It was lost with use.",
    describe: ({ isSelf, actor, target }) =>
      isSelf
        ? `${actor} took a Whiskey Shot and is feeling the groove`
        : `${actor} handed ${target} a Whiskey Shot`,
  }),
})
