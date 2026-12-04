import {
  INTERFACE_BLUR_FLAG,
  INTERFACE_GROOVE_FLAG,
  INTERFACE_SATURATE_FLAG,
} from "@repo/plugin-base"
import { timedModifierEffect } from "../shared/behaviorHelpers"
import { createItem } from "../shared/types"

const CAVIAR_JOINT_DURATION_MS = 5 * 60_000

export const caviarJoint = createItem({
  shortId: "caviar-joint",
  definition: {
    name: "Caviar Joint",
    description: "Primo bud joint dipped in hash oil, sprinkled with kief.",
    stackable: true,
    maxStack: 3,
    tradeable: true,
    consumable: true,
    requiresTarget: "user",
    coinValue: 40,
    icon: "Laser",
    rarity: "rare",
  },
  use: timedModifierEffect({
    modifierName: "caviar_joint",
    effects: [
      {
        type: "flag",
        name: INTERFACE_SATURATE_FLAG,
        value: true,
        intent: "positive",
        durationMs: CAVIAR_JOINT_DURATION_MS,
      },
      {
        type: "flag",
        name: INTERFACE_SATURATE_FLAG,
        value: true,
        durationMs: CAVIAR_JOINT_DURATION_MS,
      },
      {
        type: "flag",
        name: INTERFACE_SATURATE_FLAG,
        value: true,
        durationMs: CAVIAR_JOINT_DURATION_MS,
      },
      {
        type: "flag",
        name: INTERFACE_BLUR_FLAG,
        value: true,
        intent: "negative",
        durationMs: CAVIAR_JOINT_DURATION_MS,
      },
      {
        type: "flag",
        name: INTERFACE_GROOVE_FLAG,
        value: true,
        intent: "negative",
        durationMs: CAVIAR_JOINT_DURATION_MS,
      },
    ],
    successMessage: "Caviar Joint lit. It was lost with use.",
    describe: ({ isSelf, actor, target }) =>
      isSelf
        ? `${actor} lit up a Caviar Joint and is feeling the groove`
        : `${actor} passed ${target} a Caviar Joint`,
  }),
})
