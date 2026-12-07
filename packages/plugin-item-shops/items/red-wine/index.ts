import { INTERFACE_GROOVE_FLAG } from "@repo/plugin-base"
import { timedModifierEffect } from "../shared/behaviorHelpers"
import { createItem } from "../shared/types"

const RED_WINE_DURATION_MS = 3 * 60_000

export const redWine = createItem({
  shortId: "red-wine",
  definition: {
    name: "Red Wine",
    description: "Well now, aren't we sophisticated?",
    stackable: true,
    maxStack: 3,
    tradeable: true,
    consumable: true,
    requiresTarget: "user",
    coinValue: 10,
    icon: "Wine",
    rarity: "common",
  },
  use: timedModifierEffect({
    modifierName: "red_wine",
    effects: [
      {
        type: "flag",
        name: INTERFACE_GROOVE_FLAG,
        value: true,
        intent: "negative",
        durationMs: RED_WINE_DURATION_MS,
      },
    ],
    successMessage: "Red Wine finished. It was lost with use.",
    describe: ({ isSelf, actor, target }) =>
      isSelf
        ? `${actor} sipped Red Wine and is feeling the groove`
        : `${actor} handed ${target} some Red Wine`,
  }),
})
