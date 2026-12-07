import { z } from "zod"
import type { PluginConfigSchema } from "@repo/types"
import { queueRewardsConfigSchema } from "./types"

export function getConfigSchema(): PluginConfigSchema {
  return {
    jsonSchema: z.toJSONSchema(queueRewardsConfigSchema),
    layout: [
      { type: "heading", content: "Queue Rewards" },
      {
        type: "text-block",
        content:
          "Awards points and coins when a listener's song lands in the queue. Decay uses natural log over queue number in the current game session: payout = round(base / (1 + decay × ln(n))). Messages use {{points}}, {{coins}}, {{username}}, {{queueNumber}}.",
        variant: "info",
      },
      "enabled",
      "basePoints",
      "baseCoins",
      "decay",
      "messageTemplate",
    ],
    fieldMeta: {
      enabled: {
        type: "boolean",
        label: "Enable Queue Rewards",
      },
      basePoints: {
        type: "number",
        label: "Base points (score)",
        description: "Awarded to the score attribute for the first rewarded queue in a session.",
      },
      baseCoins: {
        type: "number",
        label: "Base coins",
        description: "Awarded to the coin attribute for the first rewarded queue in a session.",
      },
      decay: {
        type: "number",
        label: "Logarithmic decay",
        description:
          "0 pays the base every time. 1 pays base / (1 + ln(queue number)) for this game session.",
      },
      messageTemplate: {
        type: "string",
        label: "Direct message template",
        description:
          "Sent only to the recipient’s client (private chat line). Leave blank to send nothing.",
      },
    },
  }
}
