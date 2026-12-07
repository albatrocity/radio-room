import { describe, expect, test, vi, beforeEach, afterEach } from "vitest"
import { QueueRewardsPlugin } from "./index"
import type { QueueRewardsConfig, QueueRewardLedger } from "./types"
import type {
  PluginContext,
  PluginAPI,
  PluginStorage,
  PluginLifecycle,
  QueueItem,
} from "@repo/types"

function createQueueItem(overrides: Partial<QueueItem> & {
  trackId?: string
  userId?: string | null
  username?: string
  addedAt?: number
}): QueueItem {
  const trackId = overrides.trackId ?? "track-1"
  const addedAt = overrides.addedAt ?? 1_000
  const userId = overrides.userId === undefined ? "u1" : overrides.userId
  const username = overrides.username ?? "User 1"
  return {
    title: "Song",
    track: {
      id: trackId,
      title: "Song",
      artists: ["Artist"],
      album: null,
      durationMs: 180_000,
      urls: [],
      images: [],
    } as any,
    mediaSource: { type: "spotify", trackId },
    addedAt,
    addedBy:
      userId === null
        ? null
        : {
            userId,
            username,
            id: "sock1",
            status: "listening",
          },
    ...overrides,
  } as QueueItem
}

function createMockContext(roomId: string = "room1"): PluginContext & {
  _ledger: QueueRewardLedger | null
  _lifecycleHandlers: Map<string, Function[]>
} {
  const lifecycleHandlers = new Map<string, Function[]>()
  let ledger: QueueRewardLedger | null = null

  const mockStorage: PluginStorage = {
    get: vi.fn().mockResolvedValue(null),
    set: vi.fn().mockResolvedValue(undefined),
    inc: vi.fn().mockResolvedValue(1),
    dec: vi.fn().mockResolvedValue(0),
    del: vi.fn().mockResolvedValue(undefined),
    exists: vi.fn().mockResolvedValue(false),
    mget: vi.fn().mockResolvedValue([]),
    pipeline: vi.fn().mockResolvedValue([]),
    zadd: vi.fn().mockResolvedValue(undefined),
    zrem: vi.fn().mockResolvedValue(undefined),
    zincrby: vi.fn().mockResolvedValue(0),
    zrange: vi.fn().mockResolvedValue([]),
    zrangeWithScores: vi.fn().mockResolvedValue([]),
    zrangebyscore: vi.fn().mockResolvedValue([]),
    zremrangebyscore: vi.fn().mockResolvedValue(undefined),
    zscore: vi.fn().mockResolvedValue(null),
    zrank: vi.fn().mockResolvedValue(null),
    zrevrank: vi.fn().mockResolvedValue(null),
    hget: vi.fn().mockResolvedValue(null),
    hset: vi.fn().mockResolvedValue(undefined),
    hgetall: vi.fn().mockResolvedValue({}),
    hsetnx: vi.fn().mockResolvedValue(false),
    compareAndSet: vi.fn().mockResolvedValue(true),
    getJson: vi.fn().mockImplementation(async () => ({
      raw: ledger ? JSON.stringify(ledger) : null,
      value: ledger,
    })),
    setJson: vi.fn().mockImplementation(async (_key: string, value: unknown) => {
      ledger = value as QueueRewardLedger
    }),
    updateJson: vi.fn().mockImplementation(async (_key: string, fn: (prev: any) => any) => {
      const next = fn(ledger)
      ledger = next
      return next
    }),
    lrange: vi.fn().mockResolvedValue([]),
    appendCapped: vi.fn().mockResolvedValue(undefined),
  }

  const mockApi: PluginAPI = {
    getNowPlaying: vi.fn().mockResolvedValue(null),
    getReactions: vi.fn().mockResolvedValue([]),
    getUsers: vi.fn().mockResolvedValue([]),
    getUsersByIds: vi.fn().mockResolvedValue([]),
    isRoomAdmin: vi.fn().mockResolvedValue(true),
    skipTrack: vi.fn().mockResolvedValue(undefined),
    sendSystemMessage: vi.fn().mockResolvedValue(undefined),
    sendUserSystemMessage: vi.fn().mockResolvedValue(undefined),
    getPluginConfig: vi.fn().mockResolvedValue(null),
    setPluginConfig: vi.fn().mockResolvedValue(undefined),
    updatePlaylistTrack: vi.fn().mockResolvedValue(undefined),
    getQueue: vi.fn().mockResolvedValue([]),
    emit: vi.fn().mockResolvedValue(undefined),
    queueSoundEffect: vi.fn().mockResolvedValue(undefined),
    queueScreenEffect: vi.fn().mockResolvedValue(undefined),
    schedule: vi.fn().mockResolvedValue({ ok: true, fireAt: Date.now() + 30_000 }),
    cancelSchedule: vi.fn().mockResolvedValue(true),
    getSchedule: vi.fn().mockResolvedValue(null),
  }

  const mockGame = {
    getActiveSession: vi.fn().mockResolvedValue({
      id: "session1",
      roomId,
      status: "active",
      startedAt: Date.now(),
      config: {} as any,
    }),
    startSession: vi.fn(),
    endSession: vi.fn(),
    registerAttributes: vi.fn(),
    addScore: vi.fn().mockResolvedValue(10),
    addScores: vi.fn().mockResolvedValue([10, 10]),
    setScore: vi.fn(),
    applyModifier: vi.fn(),
    removeModifier: vi.fn(),
    getUserState: vi.fn(),
    getLeaderboard: vi.fn(),
    applyTimedModifier: vi.fn(),
  }

  const mockLifecycle: PluginLifecycle = {
    on: vi.fn((event: string, handler: Function) => {
      if (!lifecycleHandlers.has(event)) {
        lifecycleHandlers.set(event, [])
      }
      lifecycleHandlers.get(event)!.push(handler)
    }),
    off: vi.fn(),
  }

  const ctx = {
    roomId,
    api: mockApi,
    polls: mockApi,
    schedule: mockApi,
    queue: mockApi,
    playback: mockApi,
    catalog: mockApi,
    storage: mockStorage,
    lifecycle: mockLifecycle,
    game: mockGame,
    getRoom: vi.fn().mockResolvedValue(null),
    appContext: {} as any,
    inventory: {} as any,
    _lifecycleHandlers: lifecycleHandlers,
    get _ledger() {
      return ledger
    },
    set _ledger(value: QueueRewardLedger | null) {
      ledger = value
    },
  }

  return ctx as any
}

async function emitQueueChanged(
  ctx: ReturnType<typeof createMockContext>,
  queue: QueueItem[],
): Promise<void> {
  const handlers = ctx._lifecycleHandlers.get("QUEUE_CHANGED") ?? []
  for (const handler of handlers) {
    await handler({ roomId: ctx.roomId, queue })
  }
}

const enabledConfig = (overrides?: Partial<QueueRewardsConfig>): QueueRewardsConfig => ({
  enabled: true,
  basePoints: 5,
  baseCoins: 5,
  decay: 0,
  messageTemplate:
    "Queued a song: {{points}} points and {{coins}} coins (queue {{queueNumber}} this session).",
  ...overrides,
})

describe("QueueRewardsPlugin", () => {
  let plugin: QueueRewardsPlugin
  let mockContext: ReturnType<typeof createMockContext>

  beforeEach(() => {
    plugin = new QueueRewardsPlugin()
    mockContext = createMockContext()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  test("uses queue-rewards id and queue description", () => {
    expect(plugin.name).toBe("queue-rewards")
    expect(plugin.description).toContain("queues a song")
  })

  test("registers QUEUE_CHANGED", async () => {
    vi.mocked(mockContext.api.getPluginConfig).mockResolvedValue(enabledConfig())
    await plugin.register(mockContext)
    expect(mockContext.lifecycle.on).toHaveBeenCalledWith("QUEUE_CHANGED", expect.any(Function))
  })

  test("first snapshot baselines without paying", async () => {
    vi.mocked(mockContext.api.getPluginConfig).mockResolvedValue(enabledConfig())
    await plugin.register(mockContext)

    const existing = createQueueItem({ trackId: "already-there", addedAt: 500 })
    await emitQueueChanged(mockContext, [existing])

    expect(mockContext.game.addScores).not.toHaveBeenCalled()
    expect(mockContext._ledger?.baselined).toBe(true)
    expect(mockContext._ledger?.seen).toHaveLength(1)
  })

  test("new human row pays base points and coins once", async () => {
    vi.mocked(mockContext.api.getPluginConfig).mockResolvedValue(enabledConfig())
    await plugin.register(mockContext)

    await emitQueueChanged(mockContext, [])
    expect(mockContext.game.addScores).not.toHaveBeenCalled()

    const item = createQueueItem({ trackId: "new-1", addedAt: 2_000 })
    await emitQueueChanged(mockContext, [item])

    expect(mockContext.game.addScores).toHaveBeenCalledTimes(1)
    expect(mockContext.game.addScores).toHaveBeenCalledWith(
      "u1",
      [
        { attribute: "score", amount: 5 },
        { attribute: "coin", amount: 5 },
      ],
      "queue-rewards",
    )
    expect(mockContext.api.sendUserSystemMessage).toHaveBeenCalledWith(
      "room1",
      "u1",
      "Queued a song: 5 points and 5 coins (queue 1 this session).",
    )

    await emitQueueChanged(mockContext, [item])
    expect(mockContext.game.addScores).toHaveBeenCalledTimes(1)
  })

  test("second row for same user with decay 1 pays 3/3", async () => {
    vi.mocked(mockContext.api.getPluginConfig).mockResolvedValue(enabledConfig({ decay: 1 }))
    await plugin.register(mockContext)

    await emitQueueChanged(mockContext, [])

    const first = createQueueItem({ trackId: "a", addedAt: 1_000 })
    await emitQueueChanged(mockContext, [first])
    expect(mockContext.game.addScores).toHaveBeenLastCalledWith(
      "u1",
      [
        { attribute: "score", amount: 5 },
        { attribute: "coin", amount: 5 },
      ],
      "queue-rewards",
    )

    const second = createQueueItem({ trackId: "b", addedAt: 2_000 })
    await emitQueueChanged(mockContext, [first, second])
    expect(mockContext.game.addScores).toHaveBeenLastCalledWith(
      "u1",
      [
        { attribute: "score", amount: 3 },
        { attribute: "coin", amount: 3 },
      ],
      "queue-rewards",
    )
  })

  test("plugin-attributed row pays nothing", async () => {
    vi.mocked(mockContext.api.getPluginConfig).mockResolvedValue(enabledConfig())
    await plugin.register(mockContext)
    await emitQueueChanged(mockContext, [])

    const pluginItem = createQueueItem({
      trackId: "plugin-track",
      userId: "plugin:round-robin-dj",
      username: "Round Robin",
      addedAt: 3_000,
    })
    await emitQueueChanged(mockContext, [pluginItem])

    expect(mockContext.game.addScores).not.toHaveBeenCalled()
    expect(mockContext._ledger?.seen).toHaveLength(1)
  })

  test("no active session does not call addScores", async () => {
    vi.mocked(mockContext.api.getPluginConfig).mockResolvedValue(enabledConfig())
    vi.mocked(mockContext.game.getActiveSession).mockResolvedValue(null)
    await plugin.register(mockContext)
    await emitQueueChanged(mockContext, [])

    const item = createQueueItem({ trackId: "lonely", addedAt: 4_000 })
    await emitQueueChanged(mockContext, [item])

    expect(mockContext.game.addScores).not.toHaveBeenCalled()
    expect(mockContext._ledger?.seen).toHaveLength(1)
  })

  test("new gameSessionId resets the queue number to base", async () => {
    vi.mocked(mockContext.api.getPluginConfig).mockResolvedValue(enabledConfig({ decay: 1 }))
    await plugin.register(mockContext)
    await emitQueueChanged(mockContext, [])

    const first = createQueueItem({ trackId: "s1-a", addedAt: 1_000 })
    await emitQueueChanged(mockContext, [first])
    const second = createQueueItem({ trackId: "s1-b", addedAt: 2_000 })
    await emitQueueChanged(mockContext, [first, second])
    expect(mockContext.game.addScores).toHaveBeenLastCalledWith(
      "u1",
      [
        { attribute: "score", amount: 3 },
        { attribute: "coin", amount: 3 },
      ],
      "queue-rewards",
    )

    vi.mocked(mockContext.game.getActiveSession).mockResolvedValue({
      id: "session2",
      roomId: "room1",
      status: "active",
      startedAt: Date.now(),
      config: {} as any,
    })

    const next = createQueueItem({ trackId: "s2-a", addedAt: 3_000 })
    await emitQueueChanged(mockContext, [first, second, next])
    expect(mockContext.game.addScores).toHaveBeenLastCalledWith(
      "u1",
      [
        { attribute: "score", amount: 5 },
        { attribute: "coin", amount: 5 },
      ],
      "queue-rewards",
    )
  })

  test("blank template does not call sendUserSystemMessage", async () => {
    vi.mocked(mockContext.api.getPluginConfig).mockResolvedValue(
      enabledConfig({ messageTemplate: "   " }),
    )
    await plugin.register(mockContext)
    await emitQueueChanged(mockContext, [])

    const item = createQueueItem({ trackId: "quiet", addedAt: 5_000 })
    await emitQueueChanged(mockContext, [item])

    expect(mockContext.game.addScores).toHaveBeenCalledTimes(1)
    expect(mockContext.api.sendUserSystemMessage).not.toHaveBeenCalled()
  })

  test("disabled plugin pays nothing", async () => {
    vi.mocked(mockContext.api.getPluginConfig).mockResolvedValue(enabledConfig({ enabled: false }))
    await plugin.register(mockContext)
    await emitQueueChanged(mockContext, [createQueueItem({ trackId: "x" })])
    expect(mockContext.game.addScores).not.toHaveBeenCalled()
  })
})
