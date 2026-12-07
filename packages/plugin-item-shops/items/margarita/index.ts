import { INTERFACE_GROOVE_FLAG } from "@repo/plugin-base"
import { timedModifierEffect } from "../shared/behaviorHelpers"
import { createItem } from "../shared/types"

const MARGARITA_DURATION_MS = 3 * 60_000

export const margarita = createItem({
  shortId: "margarita",
  definition: {
    name: "Margarita",
    description: "A simple, classic, cocktail that most places still seem to get wrong.",
    stackable: true,
    maxStack: 3,
    tradeable: true,
    consumable: true,
    requiresTarget: "user",
    coinValue: 10,
    icon: "Citrus",
    rarity: "common",
  },
  use: timedModifierEffect({
    modifierName: "margarita",
    effects: [
      {
        type: "flag",
        name: INTERFACE_GROOVE_FLAG,
        value: true,
        intent: "negative",
        durationMs: MARGARITA_DURATION_MS,
      },
    ],
    successMessage: "Margarita downed. It was lost with use.",
    describe: ({ isSelf, actor, target }) =>
      isSelf
        ? `${actor} sipped a Margarita and is feeling the groove`
        : `${actor} handed ${target} a Margarita`,
  }),
})
