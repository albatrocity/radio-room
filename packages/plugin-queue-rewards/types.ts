import { z } from "zod"

export const queueRewardsConfigSchema = z.object({
  enabled: z.boolean().default(false),
  /** Awarded to core `score` for each rewarded queue. */
  basePoints: z.number().int().min(0).default(5),
  /** Awarded to core `coin` for each rewarded queue. */
  baseCoins: z.number().int().min(0).default(5),
  /**
   * Logarithmic depreciation across queues in the same game session.
   * `0` pays the base every time. `1` pays `base / (1 + ln(queueNumber))`.
   */
  decay: z.number().min(0).max(20).default(0),
  messageTemplate: z
    .string()
    .default(
      "Queued a song: {{points}} points and {{coins}} coins (queue {{queueNumber}} this session).",
    ),
})

export type QueueRewardsConfig = z.infer<typeof queueRewardsConfigSchema>

export const defaultQueueRewardsConfig: QueueRewardsConfig = {
  enabled: false,
  basePoints: 5,
  baseCoins: 5,
  decay: 0,
  messageTemplate:
    "Queued a song: {{points}} points and {{coins}} coins (queue {{queueNumber}} this session).",
}

/** JSON persisted in plugin sandbox storage for dedupe + per-session counts. */
export interface QueueRewardLedger {
  baselined: boolean
  seen: string[]
  counts: Record<string, { gameSessionId: string; queues: number }>
}
