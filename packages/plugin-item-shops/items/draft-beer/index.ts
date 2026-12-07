import { INTERFACE_GROOVE_FLAG } from "@repo/plugin-base"
import { timedModifierEffect } from "../shared/behaviorHelpers"
import { createItem } from "../shared/types"

const DRAFT_BEER_DURATION_MS = 2 * 60_000

export const draftBeer = createItem({
  shortId: "draft-beer",
  definition: {
    name: "Draft Beer",
    description: "From the tap. It'll do.",
    stackable: true,
    maxStack: 3,
    tradeable: true,
    consumable: true,
    requiresTarget: "user",
    coinValue: 8,
    icon: "Beer",
    rarity: "common",
  },
  use: timedModifierEffect({
    modifierName: "draft_beer",
    effects: [
      {
        type: "flag",
        name: INTERFACE_GROOVE_FLAG,
        value: true,
        intent: "negative",
        durationMs: DRAFT_BEER_DURATION_MS,
      },
    ],
    successMessage: "Draft Beer finished. It was lost with use.",
    describe: ({ isSelf, actor, target }) =>
      isSelf
        ? `${actor} cracked a Draft Beer and is feeling the groove`
        : `${actor} handed ${target} a Draft Beer`,
  }),
})
