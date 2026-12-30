import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest"
import type { PluginContext, Poll } from "@repo/types"
import {
  mapSites,
  SAMPLE_BRANCH_MAP,
  SAMPLE_TRIP_MAP,
  USER_EFFECT_CATALOG,
  USER_EFFECT_KINDS,
  type TripStore,
} from "@repo/road-trip-map"
import {
  INTERFACE_BLUR_FLAG,
  INTERFACE_DARK_FLAG,
  INTERFACE_GROOVE_FLAG,
  INTERFACE_SATURATE_FLAG,
} from "@repo/plugin-base"
import { RoadTripPlugin } from "./index"

const T0 = Date.parse("2026-10-02T20:00:00.000Z")
const MIN = 60_000
const ADMIN = { userId: "host", username: "Host" }

/** The Phase 1–2 sample trip: no Mechanic and no scripted events. */
const BASE_MAP_JSON = JSON.stringify({
  ...SAMPLE_TRIP_MAP,
  stops: mapSites(SAMPLE_TRIP_MAP).filter((site) => !site.services?.mechanic),
})

type Schedule = { id: string; kind: string; at: number; payload: unknown }

function createHarness() {
  const kv = new Map<string, string>()
  const lists = new Map<string, string[]>()
  const schedules = new Map<string, Schedule>()
  const handlers = new Map<string, (data: any) => unknown>()
  const signs: {
    type?: string
    title?: string
    body: string
    status?: string
    theme?: string
    icon?: string
  }[] = []
  const emitted: Record<string, unknown>[] = []
  let activePoll: Poll | null = null
  const votes = new Map<string, Record<string, number>>()
  const shopCalls: unknown[][] = []
  let session: { id: string } | null = { id: "game-1" }
  const wallets: Record<string, number> = { host: 100, ada: 1_000 }
  /** Item definition ids each user holds. */
  const holdings: Record<string, string[]> = {}
  const registeredItems: { shortId: string; useLabel?: string }[] = []
  const modifiers: Record<string, { id: string; name: string }[]> = {}

  /** Mutable room; tests flip `playbackMode` to cover non-app-controlled rooms. */
  const room: { id: string; creator: string; playbackMode: string } = {
    id: "room-1",
    creator: "host",
    playbackMode: "app-controlled",
  }
  type EnqueueResult = {
    success: boolean
    message?: string
    queued?: unknown[]
    skipped?: unknown[]
  }
  const queue = {
    enqueueTracks: vi.fn(
      async (..._args: unknown[]): Promise<EnqueueResult> => ({
        success: true,
        queued: [{ id: "q1" }],
        skipped: [],
      }),
    ),
  }
  const catalog = {
    listMetadataSources: vi.fn(async () => [{ id: "spotify", label: "Spotify" }]),
    searchTracks: vi.fn(async () => ({
      success: true as const,
      tracks: [
        {
          id: "found-1",
          title: "Space Oddity",
          artists: ["David Bowie"],
          durationMs: 1,
          source: "spotify",
        },
      ],
    })),
  }

  const storage = {
    getJson: vi.fn(async (key: string) => {
      const raw = kv.get(key) ?? null
      return { raw, value: raw ? JSON.parse(raw) : null }
    }),
    setJson: async (key: string, value: unknown) => {
      kv.set(key, JSON.stringify(value))
    },
    compareAndSet: async (key: string, expected: string | null, value: string) => {
      if ((kv.get(key) ?? null) !== expected) return false
      kv.set(key, value)
      return true
    },
    updateJson: async (key: string, fn: (prev: unknown) => unknown) => {
      const raw = kv.get(key)
      const next = fn(raw ? JSON.parse(raw) : null)
      kv.set(key, JSON.stringify(next))
      return next
    },
    del: async (key: string) => {
      kv.delete(key)
      lists.delete(key)
    },
    lrange: async (key: string, start: number, stop: number) => {
      const list = lists.get(key) ?? []
      return list.slice(start, stop === -1 ? undefined : stop + 1)
    },
    appendCapped: async (key: string, entry: unknown, max: number) => {
      const list = [JSON.stringify(entry), ...(lists.get(key) ?? [])].slice(0, max)
      lists.set(key, list)
    },
  }

  const api = {
    isRoomAdmin: vi.fn(async () => true),
    getPluginConfig: vi.fn(async () => null),
    emit: vi.fn(async (_event: string, data: Record<string, unknown>) => {
      emitted.push(data)
    }),
    schedule: vi.fn(async (params: Schedule) => {
      schedules.set(params.id, params)
      return { ok: true, fireAt: params.at }
    }),
    scheduleMany: vi.fn(async (params: Schedule[]) =>
      params.map((entry) => {
        schedules.set(entry.id, entry)
        return { ok: true as const, fireAt: entry.at }
      }),
    ),
    cancelSchedule: vi.fn(async (id: string) => schedules.delete(id)),
    cancelMany: vi.fn(async (ids: string[]) => {
      let removed = 0
      for (const id of ids) {
        if (schedules.delete(id)) removed += 1
      }
      return removed
    }),
    sendSystemMessage: vi.fn(async (_roomId: string, content: string, meta: any) => {
      signs.push({
        type: meta.type,
        title: meta.title,
        body: content,
        status: meta.status,
        theme: meta.theme,
        icon: meta.icon,
      })
    }),
    sendUserSystemMessage: vi.fn(async () => {}),
    getOnlineUserIds: vi.fn(async () => Object.keys(wallets)),
    getUsersByIds: vi.fn(async (ids: string[]) =>
      ids.map((userId) => ({ userId, username: userId.toUpperCase() })),
    ),
    createPoll: vi.fn(async (params: any) => {
      if (activePoll) {
        return { ok: false, error: { status: 409, error: "Conflict", message: "busy" } }
      }
      activePoll = {
        id: `poll-${Date.now()}`,
        roomId: "room-1",
        question: params.question,
        options: [
          { id: "opt-stop", label: params.options[0].label },
          { id: "opt-skip", label: params.options[1].label },
        ],
        status: "open",
        settings: { hideRunningTotal: false },
        createdAt: Date.now(),
        createdBy: params.userId,
        publishedAt: Date.now(),
        closedAt: null,
        closesAt: params.closesAt,
        presentation: params.presentation,
      }
      return { ok: true, poll: activePoll }
    }),
    closePoll: vi.fn(async ({ pollId }: { pollId: string }) => {
      if (activePoll?.id === pollId) activePoll = null
      return { ok: true }
    }),
    tallyPoll: vi.fn(async (pollId: string) => votes.get(pollId) ?? {}),
    queueSoundEffect: vi.fn(async () => {}),
    requestCapability: vi.fn(async (...args: unknown[]) => {
      shopCalls.push(args)
      return {
        ok: true,
        value: (args[2] === "closeRoomShop" ? undefined : { ok: true }) as unknown,
        provider: "item-shops",
      }
    }),
  }

  const context = {
    roomId: "room-1",
    storage,
    api,
    polls: api,
    schedule: api,
    lifecycle: {
      on: (event: string, handler: (data: any) => unknown) =>
        handlers.set(`${event}:${handlers.size}`, handler),
    },
    game: {
      getActiveSession: async () => session,
      getEconomyScale: vi.fn(async () => ({ costScale: 1, earnScale: 1 })),
      getUserState: async (userId: string) =>
        userId in wallets
          ? {
              userId,
              attributes: { coin: wallets[userId], score: 0 },
              modifiers: modifiers[userId] ?? [],
            }
          : null,
      applyTimedModifier: vi.fn(async (userId: string, _ms: number, modifier: any) => {
        modifiers[userId] = [
          ...(modifiers[userId] ?? []).filter((m) => m.name !== modifier.name),
          { ...modifier, id: `mod-${modifier.name}` },
        ]
        return { ok: true, modifierId: `mod-${modifier.name}` }
      }),
      applyAmbientModifier: vi.fn(
        async (userId: string, _ms: number, modifier: any, options?: { count?: number }) => {
          const count = Math.max(1, options?.count ?? 1)
          const added = Array.from({ length: count }, (_, i) => ({
            ...modifier,
            id: `mod-${modifier.name}-${i}`,
          }))
          modifiers[userId] = [...(modifiers[userId] ?? []), ...added]
          return { ok: true, modifierId: added.at(-1)!.id }
        },
      ),
      removeModifier: vi.fn(async (userId: string, modifierId: string) => {
        modifiers[userId] = (modifiers[userId] ?? []).filter((m) => m.id !== modifierId)
        return true
      }),
      addScore: vi.fn(async (userId: string, _attr: string, amount: number) => {
        wallets[userId] = (wallets[userId] ?? 0) + amount
        return wallets[userId]
      }),
    },
    inventory: {
      registerItemDefinitions: async (definitions: { shortId: string }[]) => {
        registeredItems.push(...definitions)
      },
      hasItem: async (userId: string, definitionId: string) =>
        holdings[userId]?.includes(definitionId) ?? false,
      giveItem: vi.fn(async (userId: string, definitionId: string, quantity = 1) => {
        holdings[userId] = [...(holdings[userId] ?? []), definitionId]
        return { itemId: `${userId}-given`, definitionId, quantity }
      }),
      removeItem: vi.fn(async () => true),
      getItemDefinition: vi.fn(async (definitionId: string) =>
        definitionId === "road-trip:fix-a-flat"
          ? { id: definitionId, shortId: "fix-a-flat", name: "Fix-a-Flat", icon: "🛞" }
          : null,
      ),
      getInventory: async (userId: string) => ({
        userId,
        items: (holdings[userId] ?? []).map((definitionId, i) => ({
          itemId: `${userId}-${i}`,
          definitionId,
          quantity: 1,
        })),
      }),
    },
    getRoom: async () => room,
    queue,
    catalog,
  } as unknown as PluginContext

  return {
    context,
    api,
    storage,
    queue,
    catalog,
    room,
    wallets,
    holdings,
    modifiers,
    registeredItems,
    signs,
    emitted,
    schedules,
    shopCalls,
    votes,
    get activePoll() {
      return activePoll
    },
    setSession(next: { id: string } | null) {
      session = next
    },
    async fire(event: string, data: unknown) {
      for (const [key, handler] of Array.from(handlers))
        if (key.startsWith(`${event}:`)) await handler(data)
    },
  }
}

async function runUntil(
  plugin: RoadTripPlugin,
  h: ReturnType<typeof createHarness>,
  until: number,
) {
  for (let guard = 0; guard < 200; guard++) {
    const poll = h.activePoll
    const next = Array.from(h.schedules.values()).sort((a, b) => a.at - b.at)[0]
    const pollAt = poll?.closesAt ?? Infinity
    const nextAt = Math.min(next?.at ?? Infinity, pollAt)
    if (nextAt > until) break
    vi.setSystemTime(nextAt)
    if (poll && pollAt === nextAt) {
      const tallies = { "opt-stop": 0, "opt-skip": 0, ...(h.votes.get(poll.id) ?? {}) }
      await h.api.closePoll({ pollId: poll.id })
      await h.fire("POLL_CLOSED", {
        roomId: "room-1",
        poll: { ...poll, status: "closed" },
        results: {
          pollId: poll.id,
          totalVotes: 0,
          optionTallies: tallies,
          winners: [],
          closedAt: nextAt,
        },
      })
      continue
    }
    h.schedules.delete(next!.id)
    await plugin.handleScheduled(next!.kind, next!.payload, next!.id)
  }
  vi.setSystemTime(until)
}

function lastTrip(h: ReturnType<typeof createHarness>): TripStore {
  return h.emitted.at(-1)?.trip as TripStore
}

describe("RoadTripPlugin", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(T0)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  async function setup() {
    const h = createHarness()
    const plugin = new RoadTripPlugin()
    await plugin.register(h.context)
    return { plugin, h }
  }

  it("rejects invalid maps and loads the sample map", async () => {
    const { plugin, h } = await setup()
    const bad = await plugin.executeAction("loadMap", ADMIN, { mapJson: "{}" })
    expect(bad.success).toBe(false)

    const ok = await plugin.executeAction("loadMap", ADMIN, {
      mapJson: BASE_MAP_JSON,
    })
    expect(ok).toEqual({ success: true, message: 'Loaded "Concert Run": 12.0 mi, 4 sites.' })
    expect(h.emitted.at(-1)).toMatchObject({
      tripActive: true,
      tripProgress: expect.stringContaining("Loaded"),
      tripFuel: "Gas 100% · Funds: automatic (split by wealth)",
      tripPoolOpen: false,
    })
    expect(lastTrip(h).sites).toEqual([])
  })

  it("loads a map whose shop this room can't open, with the warning", async () => {
    const { plugin, h } = await setup()
    const warning =
      "Records only sell in rooms on the Media Bridge with a local library; the van still stops"
    h.api.requestCapability.mockResolvedValueOnce({
      ok: true,
      value: { ok: true, warnings: [warning] },
      provider: "item-shops",
    })
    const result = await plugin.executeAction("loadMap", ADMIN, {
      mapJson: BASE_MAP_JSON,
    })
    expect(result).toEqual({
      success: true,
      message: `Loaded "Concert Run": 12.0 mi, 4 sites. Warnings: Dusty Boots Records: ${warning}`,
    })
  })

  it("lends the van's formats while a map is loaded, even if the plugin is hidden (ADR 0223)", async () => {
    const { plugin, h } = await setup()
    const playback = () =>
      h.shopCalls.filter((c) => c[2] === "setSharedPlayback").map((c) => c.slice(3))
    expect(playback()).toEqual([["road-trip", { formats: [] }]])

    h.api.getPluginConfig.mockResolvedValue({ enabled: true } as never)
    await h.fire("CONFIG_CHANGED", {
      roomId: "room-1",
      pluginName: "road-trip",
      config: { enabled: true },
      previousConfig: { enabled: false },
    })
    expect(playback().at(-1)).toEqual(["road-trip", { formats: [] }])

    const cdVan = JSON.parse(BASE_MAP_JSON)
    cdVan.tuning = { ...cdVan.tuning, vanPlayback: { formats: ["CD"], gentle: true } }
    await plugin.executeAction("loadMap", ADMIN, { mapJson: JSON.stringify(cdVan) })
    expect(playback().at(-1)).toEqual(["road-trip", { formats: ["CD"], gentle: true }])

    // `enabled` only shows the plugin in Quick Access (ADR 0213 D2).
    h.api.getPluginConfig.mockResolvedValue({ enabled: false } as never)
    await h.fire("CONFIG_CHANGED", {
      roomId: "room-1",
      pluginName: "road-trip",
      config: { enabled: false },
      previousConfig: { enabled: true },
    })
    expect(playback().at(-1)).toEqual(["road-trip", { formats: ["CD"], gentle: true }])

    h.api.getPluginConfig.mockResolvedValue(null)
    const restarted = new RoadTripPlugin()
    await restarted.register(h.context)
    await vi.waitFor(() =>
      expect(playback().at(-1)).toEqual(["road-trip", { formats: ["CD"], gentle: true }]),
    )

    await restarted.executeAction("unloadMap", ADMIN)
    expect(playback().at(-1)).toEqual(["road-trip", { formats: [] }])
  })

  it("requires an admin", async () => {
    const { plugin, h } = await setup()
    h.api.isRoomAdmin.mockResolvedValue(false)
    expect(await plugin.executeAction("depart", ADMIN)).toEqual({
      success: false,
      message: "Admin required",
    })
  })

  describe("host layer and key controls (ADR 0257)", () => {
    const FOUND =
      "On the way out, a ranger tears off a trail pass and hands it through the window. Someone tucks it in the visor."

    it("refuses a non-admin", async () => {
      const { plugin, h } = await setup()
      await plugin.executeAction("loadMap", ADMIN, { mapJson: JSON.stringify(SAMPLE_BRANCH_MAP) })
      h.api.isRoomAdmin.mockResolvedValue(false)
      expect(await plugin.executeAction("hostBoard", ADMIN)).toEqual({
        success: false,
        message: "Admin required",
      })
      expect(
        await plugin.executeAction("setLayer", ADMIN, { layerId: "local-tips", unlocked: true }),
      ).toEqual({
        success: false,
        message: "Admin required",
      })
    })

    it("returns the roster without mutating, and keeps locked layers off the public store", async () => {
      const { plugin, h } = await setup()
      await plugin.executeAction("loadMap", ADMIN, { mapJson: JSON.stringify(SAMPLE_BRANCH_MAP) })
      const board = await plugin.executeAction("hostBoard", ADMIN)
      expect(board).toEqual({
        success: true,
        data: {
          layers: [
            { id: "local-tips", name: "Local tips", icon: "🗺️", unlocked: false },
            { id: "ridge", name: "Ridge path", icon: "⛰️", unlocked: false },
          ],
          keyItems: [{ id: "trail-pass", name: "Trail Pass", icon: "🎟️", held: false }],
          canEdit: true,
        },
      })
      expect(lastTrip(h).sites.some((s) => s.id === "hidden-falls")).toBe(false)
      expect(lastTrip(h).vanSheet.keyItems).toBeUndefined()
    })

    it("unlocks a layer with the host sign and can lock it again", async () => {
      const { plugin, h } = await setup()
      await plugin.executeAction("loadMap", ADMIN, { mapJson: JSON.stringify(SAMPLE_BRANCH_MAP) })
      expect(
        await plugin.executeAction("setLayer", ADMIN, { layerId: "local-tips", unlocked: true }),
      ).toEqual({ success: true, message: "Local tips unlocked." })
      expect(h.signs).toContainEqual(
        expect.objectContaining({
          title: "Local tips",
          body: "The clerk circles a few spots on your map.",
        }),
      )
      const unlocked = await plugin.executeAction("hostBoard", ADMIN)
      expect(unlocked.data).toMatchObject({
        layers: expect.arrayContaining([
          { id: "local-tips", name: "Local tips", icon: "🗺️", unlocked: true },
        ]),
      })

      h.signs.length = 0
      expect(
        await plugin.executeAction("setLayer", ADMIN, { layerId: "local-tips", unlocked: true }),
      ).toEqual({ success: true, message: "Local tips is already unlocked." })
      expect(h.signs).toEqual([])

      expect(
        await plugin.executeAction("setLayer", ADMIN, { layerId: "local-tips", unlocked: false }),
      ).toEqual({ success: true, message: "Local tips locked." })
      expect(h.signs).toContainEqual(expect.objectContaining({ title: "Local tips · closed" }))
    })

    it("gives and takes a key item as the host", async () => {
      const { plugin, h } = await setup()
      await plugin.executeAction("loadMap", ADMIN, { mapJson: JSON.stringify(SAMPLE_BRANCH_MAP) })
      expect(
        await plugin.executeAction("setKeyItem", ADMIN, { keyId: "trail-pass", held: true }),
      ).toEqual({ success: true, message: "Trail Pass is in the van." })
      expect(h.signs).toContainEqual(expect.objectContaining({ type: "prose", body: FOUND }))
      expect(lastTrip(h).vanSheet.keyItems).toEqual([
        expect.objectContaining({
          id: "trail-pass",
          givenBy: "The host",
        }),
      ])

      h.signs.length = 0
      expect(
        await plugin.executeAction("setKeyItem", ADMIN, { keyId: "trail-pass", held: true }),
      ).toEqual({ success: true, message: "Trail Pass is already in the van." })
      expect(h.signs).toEqual([])

      expect(
        await plugin.executeAction("setKeyItem", ADMIN, { keyId: "trail-pass", held: false }),
      ).toEqual({ success: true, message: "Trail Pass left the van." })
      expect(lastTrip(h).vanSheet.keyItems).toBeUndefined()
    })

    it("refuses unknown ids and an ended trip", async () => {
      const { plugin } = await setup()
      await plugin.executeAction("loadMap", ADMIN, { mapJson: JSON.stringify(SAMPLE_BRANCH_MAP) })
      expect(
        await plugin.executeAction("setLayer", ADMIN, { layerId: "nope", unlocked: true }),
      ).toEqual({ success: false, message: "That layer isn't on this map." })
      expect(
        await plugin.executeAction("setKeyItem", ADMIN, { keyId: "nope", held: true }),
      ).toEqual({ success: false, message: "That key item isn't on this map." })

      await plugin.executeAction("depart", ADMIN)
      await plugin.executeAction("endTrip", ADMIN)
      expect(
        await plugin.executeAction("setLayer", ADMIN, { layerId: "local-tips", unlocked: true }),
      ).toEqual({
        success: false,
        message: "Layers can only change while the trip is loaded or driving.",
      })
      expect(
        await plugin.executeAction("setKeyItem", ADMIN, { keyId: "trail-pass", held: true }),
      ).toEqual({
        success: false,
        message: "Key items can only change while the trip is loaded or driving.",
      })
      const board = await plugin.executeAction("hostBoard", ADMIN)
      expect(board).toMatchObject({ success: true, data: { canEdit: false } })
    })
  })

  it("won't depart without a game session (D7)", async () => {
    const { plugin, h } = await setup()
    await plugin.executeAction("loadMap", ADMIN, { mapJson: BASE_MAP_JSON })
    h.setSession(null)
    expect(await plugin.executeAction("depart", ADMIN)).toEqual({
      success: false,
      message: "Start a game session before the van can leave.",
    })
  })

  describe("key item shops (ADR 0230)", () => {
    const TRAIL_PASS = "road-trip:key-trail-pass"
    const FOUND =
      "On the way out, a ranger tears off a trail pass and hands it through the window. Someone tucks it in the visor."

    function shopMap(
      offers: { definitionId: string; basePrice?: number; when?: { has: string } }[],
    ) {
      const branch = structuredClone(SAMPLE_BRANCH_MAP)
      const gas = mapSites(branch).find((site) => site.id === "gas-stop")!
      gas.mandatory = true
      gas.shop = { offers }
      return JSON.stringify(branch)
    }

    const offers = [
      { definitionId: "road-trip:map-local" },
      { definitionId: TRAIL_PASS, basePrice: 12 },
      { definitionId: "road-trip:trip-guide", basePrice: 5, when: { has: "trail-pass" } },
    ]

    async function buyKey(h: ReturnType<typeof createHarness>, userId = "ada") {
      await h.fire("INVENTORY_ITEM_ACQUIRED", {
        roomId: "room-1",
        sessionId: "game-1",
        userId,
        item: { itemId: "stack-key", definitionId: TRAIL_PASS, quantity: 1 },
        source: "shop",
      })
    }

    it("omits an offer whose when fails and still lists a key the van does not hold", async () => {
      const { plugin, h } = await setup()
      const mapJson = shopMap(offers)
      let registeredAtValidate: string[] = []
      h.api.requestCapability.mockImplementation(async (...args: unknown[]) => {
        if (args[2] === "validateShop" && registeredAtValidate.length === 0) {
          registeredAtValidate = h.registeredItems.map((d) => d.shortId)
        }
        h.shopCalls.push(args)
        return { ok: true, value: { ok: true } as unknown, provider: "item-shops" }
      })
      expect((await plugin.executeAction("loadMap", ADMIN, { mapJson })).success).toBe(true)
      expect(registeredAtValidate).toContain("key-trail-pass")
      expect(h.shopCalls.find((c) => c[2] === "validateShop")?.[3]).toMatchObject({
        offers: [
          { definitionId: "road-trip:map-local" },
          { definitionId: TRAIL_PASS, basePrice: 12 },
          { definitionId: "road-trip:trip-guide", basePrice: 5 },
        ],
      })

      await plugin.executeAction("depart", ADMIN)
      await runUntil(plugin, h, T0 + 25 * MIN)
      const opened = h.shopCalls.filter((c) => c[2] === "openRoomShop")
      expect(opened.map((c) => (c[3] as { scopeId: string }).scopeId)).toEqual([
        expect.stringContaining(":site:gas-stop"),
      ])
      expect(opened[0]?.[3]).toMatchObject({
        offers: [
          { definitionId: "road-trip:map-local" },
          { definitionId: TRAIL_PASS, basePrice: 12 },
        ],
      })
    })

    it("omits a key the van already holds and lists the offer that key unlocks", async () => {
      const { plugin, h } = await setup()
      await plugin.executeAction("loadMap", ADMIN, { mapJson: shopMap(offers) })
      await buyKey(h)
      await plugin.executeAction("depart", ADMIN)
      await runUntil(plugin, h, T0 + 25 * MIN)
      const opened = h.shopCalls.filter((c) => c[2] === "openRoomShop")
      expect(opened[0]?.[3]).toMatchObject({
        offers: [
          { definitionId: "road-trip:map-local" },
          { definitionId: "road-trip:trip-guide", basePrice: 5 },
        ],
      })
    })

    it("moves a bought key into the van and posts its found narrative", async () => {
      const { plugin, h } = await setup()
      await plugin.executeAction("loadMap", ADMIN, { mapJson: JSON.stringify(SAMPLE_BRANCH_MAP) })
      await buyKey(h)
      expect(h.context.inventory.removeItem).toHaveBeenCalledWith("ada", "stack-key", 1)
      expect(lastTrip(h).vanSheet.keyItems).toEqual([
        expect.objectContaining({
          id: "trail-pass",
          name: "Trail Pass",
          icon: "🎟️",
          givenBy: "ADA",
        }),
      ])
      expect(h.signs).toContainEqual(expect.objectContaining({ type: "prose", body: FOUND }))

      h.signs.length = 0
      await buyKey(h)
      expect(h.signs).toEqual([])
      expect(lastTrip(h).vanSheet.keyItems).toHaveLength(1)
    })

    it("leaves the key in inventory when no trip is running", async () => {
      const { h } = await setup()
      await buyKey(h)
      expect(h.context.inventory.removeItem).not.toHaveBeenCalled()
    })

    it("leaves an unknown key, and a key whose remove failed, with the buyer", async () => {
      const { plugin, h } = await setup()
      await plugin.executeAction("loadMap", ADMIN, { mapJson: JSON.stringify(SAMPLE_BRANCH_MAP) })
      await h.fire("INVENTORY_ITEM_ACQUIRED", {
        roomId: "room-1",
        sessionId: "game-1",
        userId: "ada",
        item: { itemId: "stack-other", definitionId: "road-trip:key-not-on-this-map", quantity: 1 },
        source: "shop",
      })
      expect(h.context.inventory.removeItem).not.toHaveBeenCalled()
      ;(h.context.inventory.removeItem as Mock).mockResolvedValueOnce(false)
      await buyKey(h)
      expect(h.context.inventory.removeItem).toHaveBeenCalledWith("ada", "stack-key", 1)
      expect(lastTrip(h).vanSheet.keyItems).toBeUndefined()
      expect(h.signs.some((sign) => sign.body === FOUND)).toBe(false)
    })

    it("refuses to use a key item", async () => {
      const { plugin } = await setup()
      expect(
        await plugin.onItemUsed(
          "ada",
          { itemId: "stack-key", definitionId: TRAIL_PASS } as never,
          { id: TRAIL_PASS, shortId: "key-trail-pass", name: "Trail Pass" } as never,
        ),
      ).toEqual({ success: false, consumed: false, message: "That rides in the van." })
    })
  })

  it("hands a give-item outcome to every online traveler and registers key items (ADR 0230)", async () => {
    const { plugin, h } = await setup()
    const branch = structuredClone(SAMPLE_BRANCH_MAP)
    mapSites(branch)[0]!.beats!.push({
      at: "arrival",
      outcomes: [{ kind: "give-item", item: "road-trip:fix-a-flat", to: "everyone" }],
    })
    await plugin.executeAction("loadMap", ADMIN, { mapJson: JSON.stringify(branch) })
    expect(h.registeredItems.map((d) => d.shortId)).toContain("key-trail-pass")
    await plugin.executeAction("depart", ADMIN)
    await runUntil(plugin, h, T0 + 4 * MIN)
    const giveItem = h.context.inventory.giveItem as Mock
    expect(giveItem.mock.calls).toEqual([
      ["host", "road-trip:fix-a-flat", 1, undefined, "plugin"],
      ["ada", "road-trip:fix-a-flat", 1, undefined, "plugin"],
    ])
    expect(h.signs).toContainEqual(
      expect.objectContaining({ title: "Everyone got Fix-a-Flat", icon: "🛞", theme: "road-trip" }),
    )
  })

  it("credits give-coin to every online traveler from a story beat (ADR 0255)", async () => {
    const { plugin, h } = await setup()
    const branch = structuredClone(SAMPLE_BRANCH_MAP)
    mapSites(branch)[0]!.beats!.push({
      at: "arrival",
      outcomes: [{ kind: "give-coin", amount: 50, to: "everyone" }],
    })
    await plugin.executeAction("loadMap", ADMIN, { mapJson: JSON.stringify(branch) })
    await plugin.executeAction("depart", ADMIN)
    await runUntil(plugin, h, T0 + 4 * MIN)
    const addScore = h.context.game.addScore as Mock
    expect(addScore.mock.calls).toEqual(
      expect.arrayContaining([
        ["host", "coin", 50, "road-trip:give-coin"],
        ["ada", "coin", 50, "road-trip:give-coin"],
      ]),
    )
    expect(addScore).toHaveBeenCalledTimes(2)
    expect(h.signs).toContainEqual(
      expect.objectContaining({
        title: "Everyone got 50 coins",
        icon: "🪙",
        theme: "road-trip",
      }),
    )
  })

  it("credits give-coin to one random online traveler (ADR 0255)", async () => {
    const { plugin, h } = await setup()
    const branch = structuredClone(SAMPLE_BRANCH_MAP)
    mapSites(branch)[0]!.beats!.push({
      at: "arrival",
      outcomes: [{ kind: "give-coin", amount: 25, to: "random" }],
    })
    await plugin.executeAction("loadMap", ADMIN, { mapJson: JSON.stringify(branch) })
    await plugin.executeAction("depart", ADMIN)
    await runUntil(plugin, h, T0 + 4 * MIN)
    const addScore = h.context.game.addScore as Mock
    expect(addScore).toHaveBeenCalledTimes(1)
    expect(addScore.mock.calls[0]).toEqual([
      expect.stringMatching(/^(host|ada)$/),
      "coin",
      25,
      "road-trip:give-coin",
    ])
    expect(h.signs).toContainEqual(
      expect.objectContaining({
        title: expect.stringMatching(/got 25 coins$/),
        icon: "🪙",
        theme: "road-trip",
      }),
    )
  })

  it("applies ambient interface-blur stacks to every online traveler from a story beat (ADR 0247)", async () => {
    const { plugin, h } = await setup()
    const branch = structuredClone(SAMPLE_BRANCH_MAP)
    mapSites(branch)[0]!.beats!.push({
      at: "arrival",
      outcomes: [
        { kind: "apply-effect", effect: "interface-blur", minutes: 2, stacks: 4, to: "everyone" },
      ],
    })
    await plugin.executeAction("loadMap", ADMIN, { mapJson: JSON.stringify(branch) })
    await plugin.executeAction("depart", ADMIN)
    await runUntil(plugin, h, T0 + 4 * MIN)
    const applyAmbient = h.context.game.applyAmbientModifier as Mock
    expect(applyAmbient).toHaveBeenCalledTimes(2)
    for (const userId of ["host", "ada"]) {
      expect(applyAmbient).toHaveBeenCalledWith(
        userId,
        2 * MIN,
        expect.objectContaining({
          name: "trip-interface-blur",
          stackBehavior: "stack",
          effects: [
            expect.objectContaining({
              type: "flag",
              name: "interface_blur",
              value: true,
              intent: "negative",
            }),
          ],
        }),
        { count: 4 },
      )
    }
    expect(h.signs).toContainEqual(
      expect.objectContaining({ title: "Interface blur (2 min)", icon: "🌫️", theme: "road-trip" }),
    )
  })

  it("applies item text effects with the item's flag and the effect's default stacks (ADR 0249)", async () => {
    const { plugin, h } = await setup()
    const branch = structuredClone(SAMPLE_BRANCH_MAP)
    mapSites(branch)[0]!.beats!.push({
      at: "arrival",
      outcomes: [{ kind: "apply-effect", effect: "text-caps", minutes: 1, to: "everyone" }],
    })
    await plugin.executeAction("loadMap", ADMIN, { mapJson: JSON.stringify(branch) })
    await plugin.executeAction("depart", ADMIN)
    await runUntil(plugin, h, T0 + 4 * MIN)
    const applyAmbient = h.context.game.applyAmbientModifier as Mock
    expect(applyAmbient).toHaveBeenCalledWith(
      "ada",
      MIN,
      expect.objectContaining({
        name: "trip-text-caps",
        effects: [expect.objectContaining({ type: "flag", name: "coffee_caps", value: true })],
      }),
      { count: 1 },
    )
    expect(h.signs).toContainEqual(
      expect.objectContaining({
        title: "ALL CAPS (1 min)",
        body: "Everyone's chat messages are affected.",
      }),
    )
  })

  it("uses the shared interface flags for every interface effect (ADR 0249)", () => {
    const flags: Record<string, string> = {
      "interface-blur": INTERFACE_BLUR_FLAG,
      "interface-saturate": INTERFACE_SATURATE_FLAG,
      "interface-groove": INTERFACE_GROOVE_FLAG,
      "interface-dark": INTERFACE_DARK_FLAG,
    }
    const interfaceKinds = USER_EFFECT_KINDS.filter(
      (k) => USER_EFFECT_CATALOG[k].group === "interface",
    )
    expect(interfaceKinds.sort()).toEqual(Object.keys(flags).sort())
    for (const kind of interfaceKinds) expect(USER_EFFECT_CATALOG[kind].flag).toBe(flags[kind])
  })

  it("hands physicalMedia give-item outcomes (distinct library records with condition metadata, ADR 0246)", async () => {
    const { plugin, h } = await setup()
    const baseRequest = h.context.api.requestCapability as Mock
    baseRequest.mockImplementation(async (roomId: string, cap: string, method: string) => {
      if (roomId === "room-1" && cap === "shopAccess" && method === "resolvePhysicalMediaGive") {
        return {
          ok: true,
          provider: "item-shops",
          value: {
            ok: true,
            candidates: [
              { definitionId: "item-shops:pm-lp-a", name: "Album A", icon: "💿" },
              { definitionId: "item-shops:pm-lp-b", name: "Album B", icon: "💿" },
            ],
          },
        }
      }
      return { ok: true, provider: "item-shops", value: { ok: true } }
    })
    const branch = structuredClone(SAMPLE_BRANCH_MAP)
    mapSites(branch)[0]!.beats = [
      {
        at: "arrival",
        outcomes: [
          {
            kind: "give-item",
            to: "everyone",
            physicalMedia: {
              mode: "library",
              library: { formats: ["LP"] },
              distinct: true,
              condition: "good",
            },
          },
        ],
      },
    ]
    await plugin.executeAction("loadMap", ADMIN, { mapJson: JSON.stringify(branch) })
    await plugin.executeAction("depart", ADMIN)
    await runUntil(plugin, h, T0 + 4 * MIN)
    expect(baseRequest).toHaveBeenCalledWith("room-1", "shopAccess", "resolvePhysicalMediaGive", {
      mode: "library",
      library: { formats: ["LP"] },
    })
    const giveItem = h.context.inventory.giveItem as Mock
    expect(giveItem.mock.calls).toHaveLength(2)
    const givenIds = giveItem.mock.calls.map((c) => c[1])
    expect(new Set(givenIds).size).toBe(2)
    expect(giveItem.mock.calls[0]![3]).toEqual({
      pluginData: { "item-shops": { physicalMediaFrame: { condition: "good" } } },
    })
    expect(h.signs).toContainEqual(expect.objectContaining({ title: "Everyone got a record" }))
  })

  it("hands a physicalMedia pick to every online traveler (ADR 0246)", async () => {
    const { plugin, h } = await setup()
    const pick = {
      source: "local" as const,
      id: "0uRIApYrHrk7xyyCvCSUzw",
      title: "Kmart October 1989",
      artist: "Kmart",
      year: 2013,
      trackCount: 57,
      format: "LP" as const,
    }
    const baseRequest = h.context.api.requestCapability as Mock
    baseRequest.mockImplementation(async (roomId: string, cap: string, method: string) => {
      if (roomId === "room-1" && cap === "shopAccess" && method === "resolvePhysicalMediaGive") {
        return {
          ok: true,
          provider: "item-shops",
          value: {
            ok: true,
            candidates: [
              {
                definitionId: "item-shops:pm-local-lp-0uRIApYrHrk7xyyCvCSUzw",
                name: "LP: Kmart October 1989",
                icon: "Disc3",
              },
            ],
          },
        }
      }
      return { ok: true, provider: "item-shops", value: { ok: true } }
    })
    const branch = structuredClone(SAMPLE_BRANCH_MAP)
    mapSites(branch)[0]!.beats = [
      {
        at: "arrival",
        outcomes: [
          {
            kind: "give-item",
            to: "everyone",
            qty: 1,
            physicalMedia: { mode: "pick", pick, condition: "poor" },
          },
        ],
      },
    ]
    await plugin.executeAction("loadMap", ADMIN, { mapJson: JSON.stringify(branch) })
    await plugin.executeAction("depart", ADMIN)
    await runUntil(plugin, h, T0 + 4 * MIN)
    expect(baseRequest).toHaveBeenCalledWith("room-1", "shopAccess", "resolvePhysicalMediaGive", {
      mode: "pick",
      pick,
    })
    const giveItem = h.context.inventory.giveItem as Mock
    expect(giveItem.mock.calls).toEqual([
      [
        "host",
        "item-shops:pm-local-lp-0uRIApYrHrk7xyyCvCSUzw",
        1,
        { pluginData: { "item-shops": { physicalMediaFrame: { condition: "poor" } } } },
        "plugin",
      ],
      [
        "ada",
        "item-shops:pm-local-lp-0uRIApYrHrk7xyyCvCSUzw",
        1,
        { pluginData: { "item-shops": { physicalMediaFrame: { condition: "poor" } } } },
        "plugin",
      ],
    ])
    expect(h.signs).toContainEqual(
      expect.objectContaining({ title: "Everyone got LP: Kmart October 1989" }),
    )
  })

  it("votes on a junction and an event choice through room polls (ADR 0222)", async () => {
    const { plugin, h } = await setup()
    await plugin.executeAction("loadMap", ADMIN, { mapJson: JSON.stringify(SAMPLE_BRANCH_MAP) })
    await plugin.executeAction("depart", ADMIN)

    // The Welcome Center unlocks Local tips on the visit.
    await runUntil(plugin, h, T0 + 4 * MIN)
    expect(h.signs.some((s) => s.title === "Local tips")).toBe(true)

    // The junction poll opens a lead before the fork at mile 14; the room takes it.
    await runUntil(plugin, h, T0 + 14.5 * MIN)
    const poll = h.activePoll!
    expect(poll.question).toBe("Scenic Byway in 2 miles: take it?")
    expect(poll.presentation).toMatchObject({ eyebrow: "JUNCTION", headline: "SCENIC BYWAY" })
    expect(h.api.queueSoundEffect).toHaveBeenLastCalledWith({
      url: "https://cdn.listeningroom.club/assets/sfx/car-lock-beep.mp3",
      volume: 0.6,
      duck: true,
    })
    expect(lastTrip(h).junctions).toEqual([
      expect.objectContaining({ routeId: "scenic-byway", state: "polling" }),
    ])
    h.votes.set(poll.id, { "opt-stop": 3, "opt-skip": 1 })
    await runUntil(plugin, h, T0 + 15.5 * MIN)
    expect(lastTrip(h).routeMiles).toBe(27)

    // Past the fork: on the byway, then the road-closed choice polls the room.
    await runUntil(plugin, h, T0 + 17 * MIN)
    expect(lastTrip(h).route).toEqual({ id: "scenic-byway", name: "Scenic Byway", icon: "🌲" })
    const soundsBeforeChoice = h.api.queueSoundEffect.mock.calls.length
    await runUntil(plugin, h, T0 + 22.2 * MIN)
    expect(h.activePoll?.question).toBe("Take the detour?")
    expect(h.api.queueSoundEffect.mock.calls.length).toBe(soundsBeforeChoice + 1)

    await runUntil(plugin, h, T0 + 60 * MIN)
    expect(lastTrip(h).status).toBe("arrived")
    expect(lastTrip(h).sites.map((s) => s.id)).not.toContain("diner")
    expect(h.signs.map((s) => s.title)).toEqual(
      expect.arrayContaining([
        "Taking Scenic Byway",
        "Turning onto Scenic Byway",
        "Back on the main road",
      ]),
    )
  })

  it("plays the sample trip end to end", async () => {
    const { plugin, h } = await setup()
    await plugin.executeAction("loadMap", ADMIN, { mapJson: BASE_MAP_JSON })
    expect(await plugin.executeAction("depart", ADMIN)).toMatchObject({ success: true })
    expect(Array.from(h.schedules.keys()).sort()).toEqual([
      "arrive:concert",
      "arrive:farmers-market",
      "arrive:gas-n-go",
      "arrive:record-store",
      "fuel:empty",
      "fuel:low",
      "reveal:concert",
      "reveal:farmers-market",
      "reveal:gas-n-go",
      "reveal:record-store",
      "vote-due:farmers-market",
      "vote-due:gas-n-go",
      "vote-due:record-store",
    ])

    // Record Store poll opens at 2:30; the room votes to keep driving.
    await runUntil(plugin, h, T0 + 2.5 * MIN)
    const poll = h.activePoll!
    expect(poll.question).toBe("Dusty Boots Records in 2 miles: pull off?")
    expect(poll.presentation).toMatchObject({
      theme: "road-trip",
      eyebrow: "EXIT 4",
      headline: "DUSTY BOOTS RECORDS",
      footnote: "No votes = keep driving",
      subjectId: "record-store",
    })
    expect(h.api.queueSoundEffect).toHaveBeenCalledTimes(1)
    expect(h.api.queueSoundEffect).toHaveBeenCalledWith({
      url: "https://cdn.listeningroom.club/assets/sfx/car-lock-beep.mp3",
      volume: 0.6,
      duck: true,
    })
    h.votes.set(poll.id, { "opt-stop": 1, "opt-skip": 4 })

    // The gas poll opens at 4:30 with the van due to arrive at 10%: urgent, defaults to stop.
    await runUntil(plugin, h, T0 + 4.5 * MIN)
    expect(h.activePoll?.question).toBe(
      "⛽ 10% · last gas before the end. Gas 'n' Go in 2 miles: pull off?",
    )
    expect(h.activePoll?.presentation).toMatchObject({
      variant: "warning",
      eyebrow: "⛽ 10% · last gas before the end",
      footnote: "No votes = pull off",
      subjectId: "gas-n-go",
    })
    expect(h.api.queueSoundEffect).toHaveBeenCalledTimes(2)

    // Parks at 6:00; the automatic levy splits 108 coins by wealth (1,000 / 100).
    await runUntil(plugin, h, T0 + 6 * MIN + 1)
    expect(lastTrip(h).live).toMatchObject({ kind: "fund", mode: "automatic", cost: 108 })
    expect(h.wallets).toEqual({ host: 90, ada: 902 })
    expect(h.api.sendUserSystemMessage).not.toHaveBeenCalledWith(
      "room-1",
      expect.anything(),
      expect.stringContaining("Gas took"),
      expect.anything(),
    )

    await runUntil(plugin, h, T0 + 10 * MIN)
    expect(lastTrip(h).live).toMatchObject({
      kind: "parked",
      label: "Farmers Market",
      shopOpen: true,
    })
    const opened = h.shopCalls.filter((c) => c[2] === "openRoomShop")
    expect(opened[0]?.[3]).toEqual({
      scopeId: expect.stringContaining(":site:gas-n-go"),
      offers: mapSites(SAMPLE_TRIP_MAP).find((s) => s.id === "gas-n-go")!.shop!.offers,
      title: "Gas 'n' Go counter",
    })
    const market = mapSites(SAMPLE_TRIP_MAP).find((s) => s.id === "farmers-market")!.shop!
    expect(opened[1]).toEqual([
      "room-1",
      "shopAccess",
      "openRoomShop",
      {
        scopeId: expect.stringContaining(":site:farmers-market"),
        offers: market.offers,
        sample: market.sample,
        title: "Farmers Market",
        openingMessage: market.openingMessage,
      },
    ])

    await runUntil(plugin, h, T0 + 30 * MIN)
    const trip = lastTrip(h)
    expect(trip.status).toBe("arrived")
    expect(trip.arrivedAt).toBe(T0 + 18 * MIN)
    expect(h.signs).toContainEqual(
      expect.objectContaining({
        title: "Filled up at Gas 'n' Go",
        body: expect.stringMatching(/108 coins, 9\.8% of the van's wallets\. .+ gal in the tank\./),
        status: "success",
      }),
    )
    expect(trip.sites.find((s) => s.id === "record-store")?.state).toBe("skipped")
    expect(trip.sites.find((s) => s.id === "farmers-market")).toMatchObject({
      state: "visited",
      lore: expect.any(String),
    })
    expect(h.shopCalls.map((c) => c[2]).filter((m) => m !== "setSharedPlayback")).toEqual([
      "validateShop",
      "validateShop",
      "validateShop",
      "openRoomShop",
      "closeRoomShop",
      "openRoomShop",
      "closeRoomShop",
    ])
    expect(
      h.signs
        .filter((s) => s.type !== "prose" && s.type !== "site")
        .every((s) => s.theme === "road-trip"),
    ).toBe(true)
    expect(h.api.sendUserSystemMessage).toHaveBeenCalledWith(
      "room-1",
      "host",
      expect.stringContaining("Arrived at The Concert"),
      expect.objectContaining({ theme: "road-trip" }),
    )
    expect(h.emitted.at(-1)?.tripWarnings).toBe("Arrived at The Concert: activate the next segment")
    expect(h.schedules.size).toBe(0)

    const exported = await plugin.augmentRoomExport({
      polls: [
        {
          poll: {
            id: "exit-poll",
            options: [
              { id: "stop", label: "Pull off" },
              { id: "skip", label: "Keep driving" },
            ],
            presentation: { theme: "road-trip", footnote: "No votes = keep driving" },
          },
        },
        {
          poll: {
            id: "story-poll",
            options: [
              { id: "yes", label: "Yes" },
              { id: "no", label: "No" },
            ],
            presentation: { theme: "road-trip", eyebrow: "STORY", footnote: "No votes = Yes" },
          },
        },
      ],
    } as never)
    expect(exported.omitPollIds).toEqual(["exit-poll"])
    expect(exported.markdownSections?.[0]).toContain("Dusty Boots Records: skipped (4–1)")
    expect(exported.markdownSections?.[0]).toContain(
      "⛽ Gas 'n' Go: 108 coins from 2 travelers, filled 13.5 gal",
    )
    expect(exported.markdownSections?.[0]).toContain("| ADA | 98 |")
    expect((exported.data as { summary: { status: string } }).summary.status).toBe("arrived")
  })

  it("posts a stop's narrative as a site message, without the road-trip theme", async () => {
    const narrative =
      "In 1960, Alex Jordan opened his dream house built atop a chimney of rock to the public."
    const map = JSON.parse(BASE_MAP_JSON) as typeof SAMPLE_TRIP_MAP
    const record = mapSites(map).find((site) => site.id === "record-store")!
    record.beats = [
      ...(record.beats ?? []).filter((b) => b.at !== "arrival"),
      { at: "arrival", narrative, narrativeVariant: "site" },
    ]
    const { plugin, h } = await setup()
    await plugin.executeAction("loadMap", ADMIN, { mapJson: JSON.stringify(map) })
    expect(await plugin.executeAction("depart", ADMIN)).toMatchObject({ success: true })

    await runUntil(plugin, h, T0 + 2.5 * MIN)
    const poll = h.activePoll!
    h.votes.set(poll.id, { "opt-stop": 1, "opt-skip": 0 })
    await runUntil(plugin, h, T0 + 4 * MIN + 1)

    expect(h.signs).toContainEqual(
      expect.objectContaining({
        type: "site",
        body: narrative,
        status: undefined,
        icon: "📀",
        theme: undefined,
      }),
    )
    expect(
      h.signs
        .filter((sign) => sign.type !== "prose" && sign.type !== "site")
        .every((sign) => sign.theme === "road-trip"),
    ).toBe(true)
  })

  it("queues narrative sounds room-wide with ducking (ADR 0240)", async () => {
    const go = "https://cdn.listeningroom.club/assets/maps/sounds/go.mp3"
    const arrive = "https://cdn.listeningroom.club/assets/maps/sounds/arrive.mp3"
    const map = JSON.parse(BASE_MAP_JSON) as typeof SAMPLE_TRIP_MAP
    map.narrativeSounds = [{ trigger: "departure", url: go }]
    mapSites(map).find((site) => site.id === "record-store")!.narrativeSounds = [
      { trigger: "arrival", url: arrive },
    ]
    const { plugin, h } = await setup()
    await plugin.executeAction("loadMap", ADMIN, { mapJson: JSON.stringify(map) })
    h.api.queueSoundEffect.mockClear()
    expect(await plugin.executeAction("depart", ADMIN)).toMatchObject({ success: true })
    expect(h.api.queueSoundEffect).toHaveBeenCalledWith({
      url: go,
      volume: 0.6,
      duck: true,
    })

    await runUntil(plugin, h, T0 + 2.5 * MIN)
    h.votes.set(h.activePoll!.id, { "opt-stop": 1, "opt-skip": 0 })
    h.api.queueSoundEffect.mockClear()
    await runUntil(plugin, h, T0 + 4 * MIN + 1)
    expect(h.api.queueSoundEffect).toHaveBeenCalledWith({
      url: arrive,
      volume: 0.6,
      duck: true,
    })
  })

  it("voluntary mode: anyone chips in, and meeting the goal fills up early", async () => {
    const { plugin, h } = await setup()
    await plugin.executeAction("loadMap", ADMIN, { mapJson: BASE_MAP_JSON })
    expect(await plugin.executeAction("switchFundsMode", ADMIN)).toMatchObject({ success: true })
    expect(h.emitted.at(-1)?.tripFuel).toBe("Gas 100% · Funds: voluntary (chip in)")
    await plugin.executeAction("depart", ADMIN)
    expect((await plugin.executeAction("switchFundsMode", ADMIN)).success).toBe(false)

    await runUntil(plugin, h, T0 + 6 * MIN + 1)
    expect(h.emitted.at(-1)).toMatchObject({
      tripPoolOpen: true,
      tripPool: { title: "Gas at Gas 'n' Go", goal: 108, raised: 0, open: true },
    })
    // Pledging isn't an admin action.
    h.api.isRoomAdmin.mockResolvedValue(false)
    const ada = { userId: "ada", username: "Ada" }
    expect(await plugin.executeAction("chipIn", ada, { amount: 100 })).toEqual({
      success: true,
      message: "Thanks! 100 / 108 coins.",
    })
    expect(h.emitted.at(-1)).toMatchObject({ tripPool: { raised: 100 } })
    expect(await plugin.executeAction("chipIn", ada, { amount: 8 })).toEqual({
      success: true,
      message: "That covers it. Filling up!",
    })
    expect(h.wallets.ada).toBe(892)
    expect(h.emitted.at(-1)).toMatchObject({ tripPoolOpen: false, tripPool: null })
    expect(lastTrip(h).fuel.anchorGallons).toBe(15)
    expect(await plugin.executeAction("chipIn", ada, { amount: 1 })).toMatchObject({
      success: false,
    })
  })

  it("defers a skip poll around another poll, then applies the default", async () => {
    const { plugin, h } = await setup()
    await plugin.executeAction("loadMap", ADMIN, { mapJson: BASE_MAP_JSON })
    await plugin.executeAction("depart", ADMIN)
    // Someone else's poll holds the slot for the whole approach.
    await h.api.createPoll({
      question: "Host poll",
      options: [{ label: "a" }, { label: "b" }],
      closesAt: T0 + 60 * MIN,
    })
    await runUntil(plugin, h, T0 + 4 * MIN + 1)
    expect(lastTrip(h).sites.find((s) => s.id === "record-store")?.state).toBe("skipped")
    expect(
      h.api.createPoll.mock.calls.filter((c) => c[0].question !== "Host poll").length,
    ).toBeGreaterThan(1)
    // The pull-off never got the slot, so the chirp stays quiet.
    expect(h.api.queueSoundEffect).not.toHaveBeenCalled()
  })

  it("keeps asking a busy room for a story poll without publishing each try", async () => {
    const map = structuredClone(JSON.parse(BASE_MAP_JSON)) as typeof SAMPLE_TRIP_MAP
    map.stops.push({
      kind: "event",
      id: "donut",
      name: "Donut",
      icon: "🍩",
      mile: 0.5,
      beats: [
        {
          at: "arrival",
          outcomes: [
            {
              kind: "poll",
              id: "offer",
              question: "Offer a donut?",
              minutes: 2,
              default: "no",
              options: [
                { id: "yes", label: "Yes" },
                { id: "no", label: "No" },
              ],
            },
          ],
        },
      ],
    })
    const { plugin, h } = await setup()
    await plugin.executeAction("loadMap", ADMIN, { mapJson: JSON.stringify(map) })
    await plugin.executeAction("depart", ADMIN)
    const hostPoll = await h.api.createPoll({
      question: "Host poll",
      options: [{ label: "a" }, { label: "b" }],
      closesAt: T0 + 60 * MIN,
    })
    const asks = () =>
      h.api.createPoll.mock.calls.filter((c) => c[0].question === "Offer a donut?").length

    for (let at = T0; asks() === 0 && at < T0 + 2 * MIN; at += 1_000) await runUntil(plugin, h, at)
    expect(asks()).toBe(1)
    const published = h.emitted.length
    await runUntil(plugin, h, Date.now() + 21_000)
    expect(asks()).toBeGreaterThanOrEqual(4)
    expect(h.emitted.length).toBe(published)

    // Once the room is free the next try opens it, and players hear about that.
    await h.api.closePoll({ pollId: hostPoll.poll!.id })
    await runUntil(plugin, h, Date.now() + 6_000)
    expect(h.activePoll?.question).toBe("Offer a donut?")
    expect(h.emitted.length).toBeGreaterThan(published)
  })

  it("holds the next site's sign and poll while pulling off just before it", async () => {
    const map = JSON.parse(BASE_MAP_JSON) as typeof SAMPLE_TRIP_MAP
    // Gas 'n' Go (mile 6) is 2 mi past the Record Store; sign it only 0.5 mi out.
    mapSites(map).find((site) => site.id === "gas-n-go")!.revealMiles = 0.5
    const { plugin, h } = await setup()
    await plugin.executeAction("loadMap", ADMIN, { mapJson: JSON.stringify(map) })
    await plugin.executeAction("depart", ADMIN)
    const staleGasPoll = h.schedules.get("vote-due:gas-n-go")!

    await runUntil(plugin, h, T0 + 2.5 * MIN)
    h.votes.set(h.activePoll!.id, { "opt-stop": 3, "opt-skip": 0 })
    await runUntil(plugin, h, T0 + 3.5 * MIN)
    expect(h.schedules.has("reveal:gas-n-go")).toBe(false)
    expect(h.schedules.has("vote-due:gas-n-go")).toBe(false)

    // A stale schedule firing anyway opens no poll and re-arms nothing.
    const pollsBefore = h.api.createPoll.mock.calls.length
    await plugin.handleScheduled(staleGasPoll.kind, staleGasPoll.payload, staleGasPoll.id)
    expect(h.api.createPoll.mock.calls.length).toBe(pollsBefore)
    expect(h.schedules.has("vote-due:gas-n-go")).toBe(false)

    // Parked at 4:00 for 4 min; nothing about Gas 'n' Go until the van leaves.
    await runUntil(plugin, h, T0 + 8 * MIN - 1)
    expect(lastTrip(h).sites.find((s) => s.id === "gas-n-go")).toBeUndefined()
    expect(h.signs.some((sign) => sign.title?.includes("Gas 'n' Go"))).toBe(false)

    // Back on the road at 8:00: its poll opens on its usual lead (1.5 min before 10:00).
    await runUntil(plugin, h, T0 + 8.5 * MIN + 5_000)
    expect(h.activePoll?.question).toContain("Gas 'n' Go")
    expect(h.signs.some((sign) => sign.title === "Coming up: Gas 'n' Go")).toBe(true)
  })

  it("locks the map after departure and supports new trip / unload", async () => {
    const { plugin, h } = await setup()
    await plugin.executeAction("loadMap", ADMIN, { mapJson: BASE_MAP_JSON })
    await plugin.executeAction("depart", ADMIN)
    expect((await plugin.executeAction("loadMap", ADMIN, { mapJson: BASE_MAP_JSON })).success).toBe(
      false,
    )
    expect((await plugin.executeAction("newTrip", ADMIN)).message).toBe("End the trip first.")
    expect((await plugin.executeAction("endTrip", ADMIN)).success).toBe(true)
    expect(lastTrip(h).status).toBe("stranded")
    expect(h.schedules.size).toBe(0)
    expect((await plugin.executeAction("newTrip", ADMIN)).success).toBe(true)
    expect(lastTrip(h).status).toBe("loaded")
    expect((await plugin.executeAction("unloadMap", ADMIN)).success).toBe(true)
    expect(h.emitted.at(-1)).toMatchObject({ tripActive: false, trip: null })
  })

  it("pauses when the game session ends and resumes when one starts", async () => {
    const { plugin, h } = await setup()
    await plugin.executeAction("loadMap", ADMIN, { mapJson: BASE_MAP_JSON })
    await plugin.executeAction("depart", ADMIN)
    vi.setSystemTime(T0 + MIN)
    await h.fire("GAME_SESSION_ENDED", {})
    expect(lastTrip(h).live).toEqual({ kind: "paused", label: "No game session" })
    expect(Array.from(h.schedules.keys()).some((id) => id.startsWith("arrive:"))).toBe(false)
    await h.fire("GAME_SESSION_STARTED", {})
    expect(lastTrip(h).van.mph).toBe(60)
  })

  it("declares schedulesIgnoreEnabled so a replace activation can't stop a trip (D2)", () => {
    expect(new RoadTripPlugin().schedulesIgnoreEnabled).toBe(true)
  })

  it("reads costScale once, then follows economy change events", async () => {
    const { plugin, h } = await setup()
    const game = (h.context as unknown as { game: { getEconomyScale: Mock } }).game
    await plugin.executeAction("loadMap", ADMIN, { mapJson: BASE_MAP_JSON })
    await plugin.executeAction("depart", ADMIN)
    await plugin.executeAction("pause", ADMIN)
    await plugin.executeAction("resume", ADMIN)
    expect(game.getEconomyScale).toHaveBeenCalledTimes(1)

    await h.fire("GAME_ECONOMY_SCALE_CHANGED", {
      roomId: "room-1",
      sessionId: "game-1",
      costScale: 2,
      earnScale: 1,
      previous: { costScale: 1, earnScale: 1 },
      updatedBy: "plugin",
    })
    await plugin.executeAction("pause", ADMIN)
    expect(lastTrip(h).costScale).toBe(2)
    expect(game.getEconomyScale).toHaveBeenCalledTimes(1)
  })

  it("keeps one ledger when mutations overlap (leg commits inside the CAS)", async () => {
    const { plugin, h } = await setup()
    await plugin.executeAction("loadMap", ADMIN, { mapJson: BASE_MAP_JSON })
    await plugin.executeAction("depart", ADMIN)
    vi.setSystemTime(T0 + 2 * MIN)
    // Pause and a session end land together; both stop the van, so exactly one stop leg.
    await Promise.all([
      plugin.executeAction("pause", ADMIN),
      h.fire("GAME_SESSION_ENDED", { roomId: "room-1" }),
    ])
    const legs = (await h.context.storage.lrange("trip:legs", 0, -1)).map((l) => JSON.parse(l))
    expect(legs.map((l: { mph: number }) => l.mph)).toEqual([0, 60])
    const state = (
      await h.context.storage.getJson<{ leg: unknown; blockers: unknown[] }>("trip:state")
    ).value!
    expect(state.leg).toEqual(legs[0])
    expect(state.blockers).toHaveLength(2)
  })

  it("re-arms a threshold that fired without changing anything", async () => {
    const { plugin, h } = await setup()
    await plugin.executeAction("loadMap", ADMIN, { mapJson: BASE_MAP_JSON })
    await plugin.executeAction("depart", ADMIN)
    const arrive = h.schedules.get("arrive:concert")!
    // Fires early (stale schedule): the van isn't there yet, so it's a no-op...
    h.schedules.delete(arrive.id)
    await plugin.handleScheduled(arrive.kind, arrive.payload, arrive.id)
    // ...and the arrival is armed again at the same time.
    expect(h.schedules.get("arrive:concert")?.at).toBe(arrive.at)
  })

  it("doesn't rewrite unchanged schedules on every change", async () => {
    const { plugin, h } = await setup()
    await plugin.executeAction("loadMap", ADMIN, { mapJson: BASE_MAP_JSON })
    await plugin.executeAction("depart", ADMIN)
    h.api.schedule.mockClear()
    h.api.scheduleMany.mockClear()
    // Revealing a site changes state but no fire times.
    const reveal = Array.from(h.schedules.values()).find((s) => s.kind === "reveal")!
    vi.setSystemTime(reveal.at)
    h.schedules.delete(reveal.id)
    await plugin.handleScheduled(reveal.kind, reveal.payload, reveal.id)
    expect(h.api.schedule).not.toHaveBeenCalled()
    expect(h.api.scheduleMany).not.toHaveBeenCalled()
  })

  describe("van and incidents (Phase 3)", () => {
    const FULL_MAP_JSON = JSON.stringify(SAMPLE_TRIP_MAP)
    const use = (plugin: RoadTripPlugin, userId: string, shortId: string) =>
      plugin.onItemUsed(
        userId,
        { itemId: "stack-1", definitionId: `road-trip:${shortId}` } as never,
        { id: `road-trip:${shortId}`, shortId, name: shortId } as never,
      )

    it("registers parts and consumables as items", async () => {
      const { h } = await setup()
      expect(h.registeredItems.map((d) => d.shortId)).toEqual([
        "aero-spoiler",
        "turbocharger",
        "road-grip-tires",
        "obnoxious-horn",
        "aaa-card",
        "fix-a-flat",
        "cb-radio",
        "trip-guide",
        "gas-canister",
        "investment-advice",
        "negotiating-for-dummies",
        "defensive-driving",
        "basics-of-automobile-mechanics",
        "advanced-automobile-mechanics",
      ])
      expect(h.registeredItems.find((d) => d.shortId === "defensive-driving")?.useLabel).toBe(
        "Read",
      )
    })

    it("registers the trip's maps before checking site shops, and a map unlocks its layers (ADR 0227)", async () => {
      const { plugin, h } = await setup()
      const branch = structuredClone(SAMPLE_BRANCH_MAP)
      delete mapSites(branch)[0]!.beats
      let registeredAtValidate: string[] = []
      h.api.requestCapability.mockImplementation(async (...args: unknown[]) => {
        if (args[2] === "validateShop" && registeredAtValidate.length === 0) {
          registeredAtValidate = h.registeredItems.map((d) => d.shortId)
        }
        h.shopCalls.push(args)
        return { ok: true, value: { ok: true } as unknown, provider: "item-shops" }
      })
      const loaded = await plugin.executeAction("loadMap", ADMIN, {
        mapJson: JSON.stringify(branch),
      })
      expect(loaded.success).toBe(true)
      expect(registeredAtValidate).toContain("map-local")
      expect(h.shopCalls.find((c) => c[2] === "validateShop")?.[3]).toMatchObject({
        offers: [{ definitionId: "road-trip:map-local" }],
      })

      expect(await use(plugin, "u1", "map-local")).toMatchObject({ success: true, consumed: true })
      expect(h.signs.some((s) => s.title === "Local tips")).toBe(true)
      expect(await use(plugin, "u1", "map-local")).toEqual({
        success: false,
        consumed: false,
        message: "This map has nothing more to show you.",
      })
    })

    it("installs a part on use and keeps items it can't use", async () => {
      const { plugin, h } = await setup()
      expect(await use(plugin, "ada", "turbocharger")).toMatchObject({
        success: false,
        consumed: false,
      })
      await plugin.executeAction("loadMap", ADMIN, { mapJson: FULL_MAP_JSON })
      expect(await use(plugin, "ada", "turbocharger")).toMatchObject({
        success: true,
        consumed: true,
      })
      expect(await use(plugin, "ada", "turbocharger")).toEqual({
        success: false,
        consumed: false,
        message: "The van already has a Turbocharger.",
      })
      expect(await use(plugin, "ada", "fix-a-flat")).toEqual({
        success: false,
        consumed: false,
        message: "Save it for a blown tire.",
      })
      expect(h.signs.map((s) => s.title)).toContain("ADA bolted on a turbocharger")
      expect(lastTrip(h).vanSheet.parts).toEqual([
        expect.objectContaining({ slot: "engine", partId: "turbocharger", installedBy: "ADA" }),
      ])
    })

    it("reads books for the trip and forgets reader buffs when it ends (ADR 0228)", async () => {
      const { plugin, h } = await setup()
      expect(await use(plugin, "ada", "investment-advice")).toEqual({
        success: false,
        consumed: false,
        message: "Save it for a trip.",
      })
      await plugin.executeAction("loadMap", ADMIN, { mapJson: FULL_MAP_JSON })

      expect(await use(plugin, "ada", "investment-advice")).toMatchObject({
        success: true,
        consumed: true,
      })
      expect(h.modifiers.ada).toEqual([
        expect.objectContaining({
          name: "road-trip-book:investment",
          effects: [{ type: "multiplier", target: "coin", value: 1.1, intent: "positive" }],
          stackBehavior: "replace",
          itemDefinitionId: "road-trip:investment-advice",
        }),
      ])
      expect(await use(plugin, "ada", "investment-advice")).toEqual({
        success: false,
        consumed: false,
        message: "You already know this stuff.",
      })
      expect(await use(plugin, "ada", "advanced-automobile-mechanics")).toEqual({
        success: true,
        consumed: true,
        message: "All of this stuff kind of went over your head.",
      })
      expect(await use(plugin, "ada", "basics-of-automobile-mechanics")).toMatchObject({
        success: true,
      })
      expect(h.modifiers.ada).toHaveLength(1)
      expect(h.signs.map((s) => s.title)).toContain("ADA read The Basics of Automobile Mechanics")

      await plugin.executeAction("depart", ADMIN)
      expect((await plugin.executeAction("endTrip", ADMIN)).success).toBe(true)
      expect(h.modifiers.ada).toEqual([])
    })

    it("pours a Gas Canister only while driving (ADR 0228)", async () => {
      const { plugin, h } = await setup()
      await plugin.executeAction("loadMap", ADMIN, { mapJson: BASE_MAP_JSON })
      expect(await use(plugin, "ada", "gas-canister")).toEqual({
        success: false,
        consumed: false,
        message: "Save it for the road.",
      })
      await plugin.executeAction("depart", ADMIN)
      expect(await use(plugin, "ada", "gas-canister")).toEqual({
        success: false,
        consumed: false,
        message: "The tank's already full.",
      })
      vi.setSystemTime(T0 + 30 * MIN)
      expect(await use(plugin, "ada", "gas-canister")).toMatchObject({
        success: true,
        consumed: true,
      })
      expect(h.signs.map((s) => s.title)).toContain("ADA poured in a Gas Canister")
    })

    it("a scripted flat nudges Fix-a-Flat holders, and using one patches it", async () => {
      const { plugin, h } = await setup()
      h.holdings.ada = ["road-trip:fix-a-flat"]
      await plugin.executeAction("loadMap", ADMIN, {
        mapJson: JSON.stringify({
          ...SAMPLE_TRIP_MAP,
          route: { ...SAMPLE_TRIP_MAP.route, tanksPerTrip: 0.8 },
        }),
      })
      await plugin.executeAction("depart", ADMIN)
      await runUntil(plugin, h, T0 + 13 * MIN + 5_000)
      expect(lastTrip(h).live).toMatchObject({
        kind: "incident",
        incident: "flat-at-9",
        icon: "🛞",
      })
      expect(h.schedules.has("expire:challenge:event:flat-at-9:flat")).toBe(true)
      expect(h.api.sendUserSystemMessage).toHaveBeenCalledWith(
        "room-1",
        "ada",
        expect.stringContaining("Fix-a-Flat"),
        expect.objectContaining({ theme: "road-trip" }),
      )
      expect(h.api.sendUserSystemMessage).not.toHaveBeenCalledWith(
        "room-1",
        "host",
        expect.stringContaining("Fix-a-Flat"),
        expect.anything(),
      )
      expect(await use(plugin, "ada", "fix-a-flat")).toMatchObject({
        success: true,
        consumed: true,
      })
      expect(lastTrip(h).live).toBeUndefined()
      expect(h.schedules.has("expire:challenge:event:flat-at-9:flat")).toBe(false)
    })

    it("host triggers an engine failure; skipping the tow fee refunds the levy; the tow can't be skipped", async () => {
      const { plugin, h } = await setup()
      await plugin.executeAction("loadMap", ADMIN, { mapJson: FULL_MAP_JSON })
      expect(
        (await plugin.executeAction("triggerIncident", ADMIN, { incident: "engine-failure" }))
          .success,
      ).toBe(false)
      await plugin.executeAction("depart", ADMIN)
      vi.setSystemTime(T0 + MIN)
      expect(
        await plugin.executeAction("triggerIncident", ADMIN, { incident: "out-of-gas" }),
      ).toMatchObject({ success: false })
      expect(
        await plugin.executeAction("triggerIncident", ADMIN, { incident: "engine-failure" }),
      ).toEqual({ success: true, message: "Engine failure!" })
      expect(lastTrip(h).live).toMatchObject({ kind: "fund", purpose: "tow", cost: 60 })
      expect(h.wallets).toEqual({ host: 95, ada: 945 })

      expect(await plugin.executeAction("skipIncidentStep", ADMIN)).toEqual({
        success: true,
        message: "Tow waived and refunded.",
      })
      expect(h.wallets).toEqual({ host: 100, ada: 1_000 })
      expect(lastTrip(h).vanSheet.incident).toMatchObject({ stepKind: "wait" })

      expect(await plugin.executeAction("skipIncidentStep", ADMIN)).toMatchObject({ success: true })
      expect(lastTrip(h).vanSheet.incident).toMatchObject({ stepKind: "tow" })
      expect(lastTrip(h).van.mph).toBe(45)
      expect(await plugin.executeAction("skipIncidentStep", ADMIN)).toEqual({
        success: false,
        message: "The tow can't be skipped.",
      })
      expect(Array.from(h.schedules.keys()).filter((id) => !id.startsWith("expire:"))).toEqual([
        "incident:incident-1:2",
      ])
    })

    it("never settles an automatic levy as 0 while it's still debiting", async () => {
      const { plugin, h } = await setup()
      await plugin.executeAction("loadMap", ADMIN, { mapJson: FULL_MAP_JSON })
      await plugin.executeAction("depart", ADMIN)
      vi.setSystemTime(T0 + MIN)
      type AddScore = (...args: unknown[]) => Promise<number>
      const game = (h.context as unknown as { game: { addScore: Mock<AddScore> } }).game
      const real = game.addScore.getMockImplementation()!
      let release!: () => void
      const gate = new Promise<void>((resolve) => (release = resolve))
      game.addScore.mockImplementationOnce(async (...args: unknown[]) => {
        await gate
        return real(...args)
      })
      const readFund = async () =>
        (await h.context.storage.getJson<{ fund?: Record<string, unknown> }>("trip:state")).value
          ?.fund
      const trigger = plugin.executeAction("triggerIncident", ADMIN, { incident: "engine-failure" })
      for (let i = 0; i < 200 && (await readFund())?.levyStartedAt === undefined; i++) {
        await Promise.resolve()
      }
      expect((await readFund())?.levyStartedAt).toBeDefined()

      // The session ends (and the hold runs out) while the first debit is still in flight.
      vi.setSystemTime(T0 + MIN + 30_000)
      await h.fire("GAME_SESSION_ENDED", { roomId: "room-1" })
      expect(await readFund()).toMatchObject({ purpose: "tow" })
      expect((await readFund())?.collected).toBeUndefined()

      release()
      await trigger
      expect(await readFund()).toMatchObject({ collected: 60 })
      expect(h.wallets).toEqual({ host: 95, ada: 945 })

      await runUntil(plugin, h, T0 + 2 * MIN)
      const log = (await h.context.storage.lrange("trip:log", 0, -1)).map((l) => JSON.parse(l))
      expect(log.find((e: { kind: string }) => e.kind === "fund")).toMatchObject({
        purpose: "tow",
        collected: 60,
      })
    })

    it("a host waive racing the pool deadline moves each coin exactly once", async () => {
      const { plugin, h } = await setup()
      await plugin.executeAction("loadMap", ADMIN, { mapJson: FULL_MAP_JSON })
      await plugin.executeAction("switchFundsMode", ADMIN)
      await plugin.executeAction("depart", ADMIN)
      vi.setSystemTime(T0 + MIN)
      await plugin.executeAction("triggerIncident", ADMIN, { incident: "engine-failure" })
      h.api.isRoomAdmin.mockResolvedValue(false)
      await plugin.executeAction("chipIn", { userId: "ada", username: "Ada" }, { amount: 30 })
      h.api.isRoomAdmin.mockResolvedValue(true)
      expect(h.wallets.ada).toBe(970)

      const expire = Array.from(h.schedules.values()).find((s) => s.id.startsWith("expire:fund"))!
      vi.setSystemTime(expire.at)
      h.schedules.delete(expire.id)
      const [waive] = await Promise.all([
        plugin.executeAction("skipIncidentStep", ADMIN),
        plugin.handleScheduled(expire.kind, expire.payload, expire.id),
      ])
      const log = (await h.context.storage.lrange("trip:log", 0, -1)).map((l) => JSON.parse(l))
      const fund = log.find((e: { kind: string }) => e.kind === "fund")
      if (waive.success) {
        expect(h.wallets.ada).toBe(1_000)
        expect(fund).toMatchObject({ waived: true })
      } else {
        expect(h.wallets.ada).toBe(970)
        expect(fund).toMatchObject({ collected: 30 })
      }
    })
  })

  describe("stop challenges", () => {
    const GATED_MAP_JSON = JSON.stringify({
      ...SAMPLE_TRIP_MAP,
      stops: mapSites(SAMPLE_TRIP_MAP)
        .filter((site) => !site.services?.mechanic && !site.services?.gas)
        .map((site) =>
          site.id === "farmers-market"
            ? {
                ...site,
                mandatory: true,
                parkMinutes: 2,
                beats: [
                  {
                    at: "arrival",
                    narrative: "A troll blocks the road.",
                    outcomes: [
                      {
                        kind: "challenge",
                        id: "troll-song",
                        prompt: "Name the song stuck in my head",
                        resolutions: [{ kind: "answer", acceptedAnswers: ["Space Oddity"] }],
                        onSolve: {
                          narrative: "The troll steps aside.",
                          outcomes: [
                            {
                              kind: "enqueue",
                              at: "next",
                              track: {
                                source: "spotify",
                                id: "abc",
                                title: "Space Oddity",
                                artist: "David Bowie",
                              },
                            },
                          ],
                        },
                      },
                    ],
                  },
                ],
              }
            : site,
        ),
      route: { ...SAMPLE_TRIP_MAP.route, tanksPerTrip: 0.8 },
    })

    async function parkAtChallenge() {
      const { plugin, h } = await setup()
      await plugin.executeAction("loadMap", ADMIN, { mapJson: GATED_MAP_JSON })
      await plugin.executeAction("depart", ADMIN)
      await runUntil(plugin, h, T0 + 8 * MIN)
      expect(lastTrip(h).live).toMatchObject({ kind: "parked", siteId: "farmers-market" })
      return { plugin, h }
    }

    it("does no storage read when no challenge is open", async () => {
      const { plugin, h } = await setup()
      await plugin.executeAction("loadMap", ADMIN, { mapJson: BASE_MAP_JSON })
      h.storage.getJson.mockClear()
      const result = await plugin.transformChatMessage("room-1", {
        content: "Space Oddity",
        user: { userId: "ada", username: "Ada" },
      } as never)
      expect(result).toBeNull()
      expect(h.context.storage.getJson).not.toHaveBeenCalled()
    })

    it("drops a correct guess, enqueues the pick, and leaves", async () => {
      const { plugin, h } = await parkAtChallenge()
      await runUntil(plugin, h, T0 + 10 * MIN)
      expect(lastTrip(h).live).toMatchObject({ kind: "challenge", siteId: "farmers-market" })
      expect(JSON.stringify(lastTrip(h))).not.toContain("acceptedAnswers")

      const miss = await plugin.transformChatMessage("room-1", {
        content: "Heroes",
        user: { userId: "ada", username: "Ada" },
      } as never)
      expect(miss).toBeNull()
      expect(h.queue.enqueueTracks).not.toHaveBeenCalled()

      const hit = await plugin.transformChatMessage("room-1", {
        content: "space oddity!",
        user: { userId: "ada", username: "Ada" },
      } as never)
      expect(hit).toEqual({ drop: true, reason: "road-trip-challenge" })
      expect(h.queue.enqueueTracks).toHaveBeenCalledWith(
        "room-1",
        [{ trackId: "abc", mediaSourceType: "spotify" }],
        expect.objectContaining({
          at: "next",
          addedBy: { type: "user", userId: "ada", username: "ADA" },
        }),
      )
      expect(lastTrip(h).sites.find((site) => site.id === "farmers-market")?.state).toBe("visited")
    })

    it("Leave now leaves without enqueueing", async () => {
      const { plugin, h } = await parkAtChallenge()
      const left = await plugin.executeAction("leaveNow", ADMIN)
      expect(left.success).toBe(true)
      expect(h.queue.enqueueTracks).not.toHaveBeenCalled()
      expect(lastTrip(h).sites.find((site) => site.id === "farmers-market")?.state).toBe("visited")
    })

    /** Nothing on the road but a cop at mile 2 (ADR 0295). */
    const COP_MAP_JSON = JSON.stringify({
      ...SAMPLE_TRIP_MAP,
      stops: [
        ...mapSites(SAMPLE_TRIP_MAP).filter((site) => site.role === "destination"),
        {
          kind: "event",
          id: "pulled-over",
          name: "Pulled over",
          icon: "🚓",
          mile: 2,
          beats: [
            {
              at: "arrival",
              outcomes: [
                {
                  kind: "challenge",
                  id: "papers",
                  resolutions: [{ kind: "answer", acceptedAnswers: ["glovebox"] }],
                },
              ],
            },
          ],
        },
      ],
      route: { ...SAMPLE_TRIP_MAP.route, tanksPerTrip: 0.5 },
    })

    async function pulledOver() {
      const { plugin, h } = await setup()
      const loaded = await plugin.executeAction("loadMap", ADMIN, { mapJson: COP_MAP_JSON })
      expect(loaded).toMatchObject({ success: true })
      await plugin.executeAction("depart", ADMIN)
      await runUntil(plugin, h, T0 + 5 * MIN)
      expect(lastTrip(h).live).toMatchObject({ kind: "incident", eventName: "Pulled over" })
      return { plugin, h }
    }

    it("a chat answer gets the van out of an event's challenge", async () => {
      const { plugin, h } = await pulledOver()
      const hit = await plugin.transformChatMessage("room-1", {
        content: "Glovebox",
        user: { userId: "ada", username: "Ada" },
      } as never)
      expect(hit).toEqual({ drop: true, reason: "road-trip-challenge" })
      expect(lastTrip(h).live).toBeUndefined()
      const after = await plugin.transformChatMessage("room-1", {
        content: "Glovebox",
        user: { userId: "bo", username: "Bo" },
      } as never)
      expect(after).toBeNull()
    })

    it.each(["leaveNow", "markSolved"])("%s releases an event's challenge", async (action) => {
      const { plugin, h } = await pulledOver()
      expect(await plugin.executeAction(action, ADMIN)).toMatchObject({ success: true })
      expect(lastTrip(h).live).toBeUndefined()
    })

    it("refuses a map in the old format with one clear message", async () => {
      const { plugin } = await setup()
      const { stops: _stops, ...rest } = SAMPLE_TRIP_MAP
      const result = await plugin.executeAction("loadMap", ADMIN, {
        mapJson: JSON.stringify({ ...rest, schemaVersion: 1, sites: [], events: [] }),
      })
      expect(result).toMatchObject({ success: false })
      expect(result.message).toContain("older format")
    })

    it("falls back to catalog search when the authored id fails to queue", async () => {
      const { plugin, h } = await parkAtChallenge()
      h.queue.enqueueTracks.mockResolvedValueOnce({ success: false, message: "missing" })
      const hit = await plugin.transformChatMessage("room-1", {
        content: "Space Oddity",
        user: { userId: "bo", username: "Bo" },
      } as never)
      expect(hit).toMatchObject({ drop: true })
      expect(h.catalog.searchTracks).toHaveBeenCalled()
      expect(h.queue.enqueueTracks).toHaveBeenCalledTimes(2)
      expect(h.queue.enqueueTracks.mock.calls.map((call) => call[2])).toEqual([
        expect.objectContaining({ at: "next" }),
        expect.objectContaining({ at: "next" }),
      ])
      expect(h.queue.enqueueTracks.mock.calls[1]?.[1]).toEqual([
        { trackId: "found-1", mediaSourceType: "spotify" },
      ])
    })

    it("warns and still leaves when nothing can be queued", async () => {
      const { plugin, h } = await parkAtChallenge()
      h.queue.enqueueTracks.mockResolvedValue({ success: false, message: "missing" })
      await plugin.transformChatMessage("room-1", {
        content: "Space Oddity",
        user: { userId: "bo", username: "Bo" },
      } as never)
      expect(h.signs.some((sign) => sign.title === "Couldn't queue the track")).toBe(true)
      await runUntil(plugin, h, T0 + 10 * MIN)
      expect(lastTrip(h).sites.find((site) => site.id === "farmers-market")?.state).toBe("visited")
    })

    it("queues at the end in a room that isn't app-controlled", async () => {
      const { plugin, h } = await parkAtChallenge()
      h.room.playbackMode = "spotify-controlled"
      await plugin.transformChatMessage("room-1", {
        content: "Space Oddity",
        user: { userId: "bo", username: "Bo" },
      } as never)
      expect(h.queue.enqueueTracks).toHaveBeenCalledTimes(1)
      expect(h.queue.enqueueTracks.mock.calls[0]?.[2]).toMatchObject({ at: "end" })
      expect(h.signs.some((sign) => sign.title === "Queued at the end")).toBe(true)
    })
  })
})
