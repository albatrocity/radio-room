import { INTERFACE_DARK_FLAG, INTERFACE_SATURATE_FLAG } from "@repo/plugin-base"
import { timedModifierEffect } from "../shared/behaviorHelpers"
import { createItem } from "../shared/types"

const INDICA_GUMMIES_DURATION_MS = 20 * 60_000

export const indicaGummies = createItem({
  shortId: "indica-gummies",
  definition: {
    name: "Indica Gummies",
    description:
      "Mango flavored. Whatever this does, you'll be stuck with it for a long time.",
    stackable: true,
    maxStack: 3,
    tradeable: true,
    consumable: true,
    requiresTarget: "user",
    coinValue: 25,
    icon: "Mango",
    rarity: "uncommon",
  },
  use: timedModifierEffect({
    modifierName: "indica_gummies",
    effects: [
      {
        type: "flag",
        name: INTERFACE_DARK_FLAG,
        value: true,
        intent: "negative",
        durationMs: INDICA_GUMMIES_DURATION_MS,
      },
      {
        type: "flag",
        name: INTERFACE_SATURATE_FLAG,
        value: true,
        intent: "positive",
        durationMs: INDICA_GUMMIES_DURATION_MS,
      },
    ],
    successMessage: "Indica Gummies eaten. They were lost with use.",
    describe: ({ isSelf, actor, target }) =>
      isSelf
        ? `${actor} ate some Indica Gummies — lights out`
        : `${actor} slipped ${target} some Indica Gummies`,
  }),
})
