import { INTERFACE_BLUR_FLAG, INTERFACE_GROOVE_FLAG } from "@repo/plugin-base"
import { timedModifierEffect } from "../shared/behaviorHelpers"
import { createItem } from "../shared/types"

const MARTINI_DURATION_MS = 3 * 60_000

export const martini = createItem({
  shortId: "martini",
  definition: {
    name: "Martini",
    description: "Everything in this is booze.",
    stackable: true,
    maxStack: 3,
    tradeable: true,
    consumable: true,
    requiresTarget: "user",
    coinValue: 15,
    icon: "Martini",
    rarity: "common",
  },
  use: timedModifierEffect({
    modifierName: "martini",
    effects: [
      {
        type: "flag",
        name: INTERFACE_GROOVE_FLAG,
        value: true,
        intent: "negative",
        durationMs: MARTINI_DURATION_MS,
      },
      {
        type: "flag",
        name: INTERFACE_GROOVE_FLAG,
        value: true,
        durationMs: MARTINI_DURATION_MS,
      },
      {
        type: "flag",
        name: INTERFACE_BLUR_FLAG,
        value: true,
        intent: "negative",
        durationMs: MARTINI_DURATION_MS,
      },
    ],
    successMessage: "Martini finished. It was lost with use.",
    describe: ({ isSelf, actor, target }) =>
      isSelf
        ? `${actor} finished a Martini and is feeling the groove`
        : `${actor} handed ${target} a Martini`,
  }),
})
