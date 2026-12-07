import type { Plugin, PluginConfigSchema, PluginContext, QueueItem } from "@repo/types"
import { BasePlugin } from "@repo/plugin-base"
import { interpolateTemplate } from "@repo/utils"
import packageJson from "./package.json"
import {
  queueRewardsConfigSchema,
  defaultQueueRewardsConfig,
  type QueueRewardsConfig,
  type QueueRewardLedger,
} from "./types"
import { getConfigSchema } from "./schema"
import { queuePayout } from "./payout"

export type { QueueRewardsConfig, QueueRewardLedger } from "./types"
export { queueRewardsConfigSchema, defaultQueueRewardsConfig } from "./types"
export { queuePayout } from "./payout"

const PLUGIN_NAME = "queue-rewards"
const LEDGER_KEY = "queue-rewards:ledger"

function emptyLedger(): QueueRewardLedger {
  return { baselined: false, seen: [], counts: {} }
}

function seenKey(item: QueueItem): string {
  const userId = item.addedBy?.userId ?? ""
  return `${item.addedAt}:${item.mediaSource.type}:${item.mediaSource.trackId}:${userId}`
}

function isPluginAttribution(userId: string | undefined | null): boolean {
  return typeof userId === "string" && userId.startsWith("plugin:")
}

interface PendingPayout {
  userId: string
  username: string
  points: number
  coins: number
  queueNumber: number
}

export class QueueRewardsPlugin extends BasePlugin<QueueRewardsConfig> {
  name = PLUGIN_NAME
  version = packageJson.version
  description = "Awards points and coins when a listener queues a song."

  static readonly configSchema = queueRewardsConfigSchema as any
  static readonly defaultConfig = defaultQueueRewardsConfig

  getConfigSchema(): PluginConfigSchema {
    return getConfigSchema()
  }

  async register(context: PluginContext): Promise<void> {
    await super.register(context)
    this.on("QUEUE_CHANGED", (data) => this.onQueueChanged(data))
  }

  private async onQueueChanged(data: {
    roomId: string
    queue: QueueItem[]
  }): Promise<void> {
    if (!this.context) return
    const config = await this.getConfig()
    if (!config?.enabled) return

    const session = await this.context.game.getActiveSession()
    const gameSessionId = session?.id ?? null

    let pending: PendingPayout[] = []

    await this.context.storage.updateJson<QueueRewardLedger>(LEDGER_KEY, (prev) => {
      pending = []
      const ledger = prev ?? emptyLedger()
      const seenSet = new Set(ledger.seen)
      const queue = data.queue ?? []

      if (!ledger.baselined) {
        const nextSeen = [...ledger.seen]
        for (const item of queue) {
          const key = seenKey(item)
          if (!seenSet.has(key)) {
            seenSet.add(key)
            nextSeen.push(key)
          }
        }
        return {
          baselined: true,
          seen: nextSeen,
          counts: { ...ledger.counts },
        }
      }

      const newcomers: { item: QueueItem; index: number; key: string }[] = []
      for (let index = 0; index < queue.length; index++) {
        const item = queue[index]!
        const key = seenKey(item)
        if (!seenSet.has(key)) {
          newcomers.push({ item, index, key })
        }
      }

      newcomers.sort((a, b) => {
        if (a.item.addedAt !== b.item.addedAt) return a.item.addedAt - b.item.addedAt
        return a.index - b.index
      })

      const nextSeen = [...ledger.seen]
      const nextCounts = { ...ledger.counts }

      for (const { item, key } of newcomers) {
        seenSet.add(key)
        nextSeen.push(key)

        const userId = item.addedBy?.userId
        if (!userId || isPluginAttribution(userId)) continue
        if (!gameSessionId) continue

        const prior = nextCounts[userId]
        const queuesSoFar =
          prior && prior.gameSessionId === gameSessionId ? prior.queues : 0
        const queues = queuesSoFar + 1
        nextCounts[userId] = { gameSessionId, queues }

        const points = queuePayout(config.basePoints, queues, config.decay)
        const coins = queuePayout(config.baseCoins, queues, config.decay)
        if (points <= 0 && coins <= 0) continue

        pending.push({
          userId,
          username: item.addedBy?.username ?? userId,
          points,
          coins,
          queueNumber: queues,
        })
      }

      return {
        baselined: true,
        seen: nextSeen,
        counts: nextCounts,
      }
    })

    const roomId = this.context.roomId
    for (const payout of pending) {
      const changes: { attribute: "score" | "coin"; amount: number }[] = []
      if (payout.points > 0) changes.push({ attribute: "score", amount: payout.points })
      if (payout.coins > 0) changes.push({ attribute: "coin", amount: payout.coins })
      if (changes.length === 0) continue

      await this.context.game.addScores(payout.userId, changes, PLUGIN_NAME)

      if (config.messageTemplate && config.messageTemplate.trim() !== "") {
        const body = interpolateTemplate(config.messageTemplate, {
          points: String(payout.points),
          coins: String(payout.coins),
          username: payout.username,
          queueNumber: String(payout.queueNumber),
        })
        await this.context.api.sendUserSystemMessage(roomId, payout.userId, body)
      }
    }
  }
}

export function createQueueRewardsPlugin(
  configOverrides?: Partial<QueueRewardsConfig>,
): Plugin {
  return new QueueRewardsPlugin(configOverrides)
}

export default createQueueRewardsPlugin
