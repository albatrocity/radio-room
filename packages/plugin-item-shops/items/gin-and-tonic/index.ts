import { INTERFACE_GROOVE_FLAG } from "@repo/plugin-base"
import { timedModifierEffect } from "../shared/behaviorHelpers"
import { createItem } from "../shared/types"

const GIN_AND_TONIC_DURATION_MS = 3 * 60_000

export const ginAndTonic = createItem({
  shortId: "gin-and-tonic",
  definition: {
    name: "Gin & Tonic",
    description: "It's supposed to be refreshing.",
    stackable: true,
    maxStack: 3,
    tradeable: true,
    consumable: true,
    requiresTarget: "user",
    coinValue: 10,
    icon: "GlassWater",
    rarity: "common",
  },
  use: timedModifierEffect({
    modifierName: "gin_and_tonic",
    effects: [
      {
        type: "flag",
        name: INTERFACE_GROOVE_FLAG,
        value: true,
        intent: "negative",
        durationMs: GIN_AND_TONIC_DURATION_MS,
      },
    ],
    successMessage: "Gin & Tonic downed. It was lost with use.",
    describe: ({ isSelf, actor, target }) =>
      isSelf
        ? `${actor} sipped a Gin & Tonic and is feeling the groove`
        : `${actor} handed ${target} a Gin & Tonic`,
  }),
})
