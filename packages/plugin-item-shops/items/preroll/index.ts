import { INTERFACE_SATURATE_FLAG } from "@repo/plugin-base"
import { timedModifierEffect } from "../shared/behaviorHelpers"
import { createItem } from "../shared/types"

const PREROLL_DURATION_MS = 5 * 60_000

export const preroll = createItem({
  shortId: "preroll",
  definition: {
    name: "Preroll",
    description: "Indica? Sativa? It doesn't say, but the budtender swears it's good stuff.",
    stackable: true,
    maxStack: 3,
    tradeable: true,
    consumable: true,
    requiresTarget: "user",
    coinValue: 10,
    icon: "LineDotLeftHorizontal",
    rarity: "common",
  },
  use: timedModifierEffect({
    modifierName: "preroll",
    effects: [
      {
        type: "flag",
        name: INTERFACE_SATURATE_FLAG,
        value: true,
        intent: "positive",
        durationMs: PREROLL_DURATION_MS,
      },
    ],
    successMessage: "Preroll sparked. It was lost with use.",
    describe: ({ isSelf, actor, target }) =>
      isSelf ? `${actor} sparked a Preroll` : `${actor} passed ${target} a Preroll`,
  }),
})
