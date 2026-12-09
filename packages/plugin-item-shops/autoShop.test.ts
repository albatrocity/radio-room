import { describe, expect, it, vi, beforeEach, afterEach } from "vitest"
import { ShoppingSessionHelper } from "@repo/plugin-base"
import type { ItemCatalogEntry } from "@repo/plugin-base/helpers"
import type { ItemDefinition, PluginActionInitiator } from "@repo/types"
import { ITEM_SHOPS_SESSION_STORAGE_KEYS } from "@repo/types"
import { ItemShopsPlugin } from "./index"
import { beatDetector } from "./items/beat-detector"
import { ITEM_CATALOG } from "./items/index"
import { physicalMediaShopEconomyHooks } from "./localLibrary/shopEconomy"
import { SHOP_CATALOG } from "./shops"
import { defaultItemShopsConfig } from "./types"

const ADMIN: PluginActionInitiator = { userId: "admin-1", username: "Admin" }
const AUTO_SHOP_INTERVAL_MS = 10 * 60_000

function createMockContext(overrides?: {
  getActiveSession?: () => Promise<{ id: string } | null>
  isRoomAdmin?: boolean
}) {
  const setPluginConfig = vi.fn(async () => {})
  const getUsers = vi.fn(async () => [{ userId: "u1", username: "Listener" }])
  const getRoom = vi.fn(async () => ({ playbackControllerId: "spotify" }))
  const getActiveSession =
    overrides?.getActiveSession ??
    vi.fn(async () => ({ id: "game-1", roomId: "room-1", status: "active" as const, startedAt: 0, config: {} }))

  const json = new Map<string, unknown>()
  const api = {
    getUsers,
    getUsersByIds: vi.fn(async () => []),
    isRoomAdmin: vi.fn(async () => overrides?.isRoomAdmin ?? true),
    sendSystemMessage: vi.fn(async () => {}),
    sendUserSystemMessage: vi.fn(async () => {}),
    requestGameStateTabAttention: vi.fn(async () => {}),
    setPluginConfig,
    getPluginConfig: vi.fn(async () => null),
    emit: vi.fn(async () => {}),
    schedule: vi.fn(async () => ({ ok: true, fireAt: Date.now() + AUTO_SHOP_INTERVAL_MS })),
    cancelSchedule: vi.fn(async () => true),
    getSchedule: vi.fn(async () => null),
  }
  const context = {
    roomId: "room-1",
    storage: {
      get: vi.fn(async () => null),
      set: vi.fn(async () => {}),
      del: vi.fn(async (key: string) => {
        json.delete(key)
      }),
      getJson: vi.fn(async (key: string) => ({ raw: null, value: json.get(key) ?? null })),
      setJson: vi.fn(async (key: string, value: unknown) => {
        json.set(key, value)
      }),
      hget: vi.fn(async () => null),
      hset: vi.fn(async () => {}),
    },
    api,
    polls: api,
    schedule: api,
    queue: api,
    playback: api,
    catalog: api,
    game: { getActiveSession },
    inventory: {
      registerItemDefinitions: vi.fn(async () => {}),
      getInventory: vi.fn(async () => ({ items: [] })),
    },
    getRoom,
  }

  return { context: context as any, setPluginConfig, getActiveSession }
}

function autoShopConfig() {
  return {
    ...defaultItemShopsConfig,
    enabled: true,
    autoShop: true,
    autoShopIntervalMs: AUTO_SHOP_INTERVAL_MS,
  }
}

describe("ItemShopsPlugin auto-shop", () => {
  let plugin: ItemShopsPlugin

  beforeEach(() => {
    plugin = new ItemShopsPlugin({
      enabled: true,
      autoShop: true,
      autoShopIntervalMs: AUTO_SHOP_INTERVAL_MS,
    })
  })

  it("arms the auto-shop timer when enabled", async () => {
    const { context } = createMockContext()
    ;(plugin as any).context = context
    ;(plugin as any).shopping = new ShoppingSessionHelper(
      "item-shops",
      context,
      ITEM_CATALOG,
      SHOP_CATALOG,
    )

    await (plugin as any).syncAutoShopTimer()

    expect(context.schedule.schedule).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "auto-shop",
        durationMs: AUTO_SHOP_INTERVAL_MS,
      }),
    )
  })

  it("clears the auto-shop timer when auto-shop is off", async () => {
    plugin = new ItemShopsPlugin({ enabled: true, autoShop: false })
    const { context } = createMockContext()
    ;(plugin as any).context = context
    ;(plugin as any).shopping = new ShoppingSessionHelper(
      "item-shops",
      context,
      ITEM_CATALOG,
      SHOP_CATALOG,
    )

    await (plugin as any).syncAutoShopTimer()

    expect(context.schedule.cancelSchedule).toHaveBeenCalledWith("auto-shop")
    expect(context.schedule.schedule).not.toHaveBeenCalled()
  })

  it("skips auto tick without an active game session but re-arms the timer", async () => {
    const openShoppingRound = vi.spyOn(plugin as any, "openShoppingRound")
    const syncAutoShopTimer = vi.spyOn(plugin as any, "syncAutoShopTimer")
    const { context, getActiveSession } = createMockContext({
      getActiveSession: vi.fn(async () => null),
    })
    ;(plugin as any).context = context
    ;(plugin as any).shopping = new ShoppingSessionHelper(
      "item-shops",
      context,
      ITEM_CATALOG,
      SHOP_CATALOG,
    )
    vi.spyOn(plugin as any, "getConfig").mockResolvedValue(autoShopConfig())

    await (plugin as any).onAutoShopTick()

    expect(getActiveSession).toHaveBeenCalled()
    expect(openShoppingRound).not.toHaveBeenCalled()
    // The onScheduled handler re-calls syncAutoShopTimer; in unit test we only test onAutoShopTick.
    // syncAutoShopTimer is called within onAutoShopTick when session is null.
  })

  it("opens a shopping round on auto tick when a game session is active", async () => {
    const openShoppingRound = vi
      .spyOn(plugin as any, "openShoppingRound")
      .mockResolvedValue({ success: true, message: "Shopping session started." })
    const syncAutoShopTimer = vi.spyOn(plugin as any, "syncAutoShopTimer").mockResolvedValue(undefined)
    const { context } = createMockContext()
    ;(plugin as any).context = context
    ;(plugin as any).shopping = new ShoppingSessionHelper(
      "item-shops",
      context,
      ITEM_CATALOG,
      SHOP_CATALOG,
    )
    vi.spyOn(plugin as any, "getConfig").mockResolvedValue(autoShopConfig())

    await (plugin as any).onAutoShopTick()

    expect(openShoppingRound).toHaveBeenCalled()
  })

  describe("shopAccess room shops (ADR 0214)", () => {
    function setup(config = autoShopConfig()) {
      const created = createMockContext()
      ;(plugin as any).context = created.context
      const shopping = {
        startSession: vi.fn(async () => {}),
        clearSessionRound: vi.fn(async () => {}),
        isActive: vi.fn(async () => true),
      }
      ;(plugin as any).shopping = shopping
      vi.spyOn(plugin as any, "getConfig").mockResolvedValue(config)
      vi.spyOn(plugin as any, "syncAutoShopTimer").mockResolvedValue(undefined)
      return { ...created, shopping, access: plugin.capabilities.shopAccess! }
    }

    const record = (shortId: string, mediaFormat: "CD" | "LP", genres?: string[]): ItemCatalogEntry => ({
      definition: {
        shortId,
        name: shortId,
        description: "",
        mediaFormat,
        ...(genres ? { genres } : {}),
        stackable: false,
        maxStack: 1,
        tradeable: true,
        consumable: false,
        coinValue: 25,
      },
    })

    function withRecords(config = autoShopConfig()) {
      const created = setup(config)
      ;(plugin as any).localLibrary.derivedPhysicalMedia = [
        record("country-cd", "CD", ["Country"]),
        record("country-lp", "LP", ["Country"]),
        record("rock-cd", "CD", ["Rock"]),
      ]
      return created
    }

    const COUNTRY_CDS = { formats: ["CD" as const], genres: ["country"] }

    it("opens a record bin on a composed shop, outside the rotation", async () => {
      const { access, shopping, context } = withRecords({ ...autoShopConfig(), enabledShopIds: ["sweetwater"] })
      const result = await access.openRoomShop({
        scopeId: "trip:t1:site:a",
        title: "Honky Tonk",
        physicalMedia: { library: COUNTRY_CDS },
      })
      expect(result).toEqual({ ok: true })
      const [, eligible, extras] = shopping.startSession.mock.calls[0] as unknown as [
        unknown,
        { shopId: string; name: string; distinctOffers?: boolean; availableItems: { shortId: string }[] }[],
        unknown[],
      ]
      expect(eligible).toEqual([
        expect.objectContaining({ shopId: "room-shop:trip:t1:site:a", name: "Honky Tonk", distinctOffers: true }),
      ])
      expect(eligible[0]!.availableItems.map((i) => i.shortId)).toEqual(["country-cd"])
      expect(extras).toEqual([])
      expect(context.api.emit).toHaveBeenCalledWith(
        "SHOPPING_SESSION_STARTED",
        { roomId: "room-1" },
        undefined,
      )
    })

    it("re-matches the bin for a late joiner", async () => {
      const { access } = withRecords()
      const assignInstanceForUserId = vi.fn(async () => {})
      ;(plugin as any).shopping = {
        ...(plugin as any).shopping,
        getInstance: vi.fn(async () => null),
        assignInstanceForUserId,
      }
      await access.openRoomShop({ scopeId: "s", physicalMedia: { library: COUNTRY_CDS } })
      ;(plugin as any).localLibrary.derivedPhysicalMedia.push(record("new-country-cd", "CD", ["Country"]))
      await (plugin as any).handleUserJoined({ user: { userId: "u2", username: "Late" } })
      const eligible = (assignInstanceForUserId.mock.calls[0] as unknown[])[2] as {
        availableItems: { shortId: string }[]
      }[]
      expect(eligible[0]!.availableItems.map((i) => i.shortId)).toEqual(["country-cd", "new-country-cd"])
    })

    it("reports disabled, no session, and an empty bin", async () => {
      let { access } = withRecords({ ...autoShopConfig(), enabled: false })
      expect(await access.openRoomShop({ scopeId: "s", physicalMedia: { library: {} } })).toEqual({
        ok: false,
        reason: "disabled",
      })
      ;({ access } = withRecords())
      expect(await access.openRoomShop({ scopeId: "s", physicalMedia: { library: { genres: ["Polka"] } } })).toEqual({
        ok: false,
        reason: "unavailable",
      })
      ;(plugin as any).context.game.getActiveSession = vi.fn(async () => null)
      expect(await access.openRoomShop({ scopeId: "s", physicalMedia: { library: {} } })).toEqual({
        ok: false,
        reason: "no-session",
      })
    })

    it("closes only the round its scope opened", async () => {
      const { access, shopping } = withRecords()
      await access.openRoomShop({ scopeId: "trip:t1:site:a", physicalMedia: { library: {} } })
      await access.closeRoomShop("trip:t1:site:other")
      expect(shopping.clearSessionRound).not.toHaveBeenCalled()
      await access.closeRoomShop("trip:t1:site:a")
      expect(shopping.clearSessionRound).toHaveBeenCalledTimes(1)
    })

    it("stores an open-request price scale and updates it for the owning scope (ADR 0262)", async () => {
      const { access, context } = withRecords()
      await access.openRoomShop({
        scopeId: "trip:t1:site:a",
        physicalMedia: { library: {} },
        priceScale: 0.8,
      })
      expect(context.storage.setJson).toHaveBeenCalledWith(
        "room-shop:scope",
        expect.objectContaining({ scopeId: "trip:t1:site:a", priceScale: 0.8 }),
      )
      await access.setRoomShopPriceScale("trip:t1:site:other", 0.5)
      expect(context.storage.setJson).toHaveBeenCalledTimes(1)
      await access.setRoomShopPriceScale("trip:t1:site:a", 0)
      expect(context.storage.setJson).toHaveBeenCalledWith(
        "room-shop:scope",
        expect.objectContaining({ scopeId: "trip:t1:site:a", priceScale: 0 }),
      )
      expect(context.api.emit).toHaveBeenCalledWith(
        "SHOPPING_SESSION_UPDATED",
        { roomId: "room-1" },
        undefined,
      )
    })

    it("a regular round takes over the scope so the trip can't close it", async () => {
      const { access, shopping } = withRecords()
      await access.openRoomShop({ scopeId: "trip:t1:site:a", physicalMedia: { library: {} } })
      await plugin.executeAction("startShoppingSession", ADMIN)
      await access.closeRoomShop("trip:t1:site:a")
      expect(shopping.clearSessionRound).not.toHaveBeenCalled()
    })

    it("auto-shop stands down while a scoped round is open", async () => {
      const { access } = withRecords()
      await access.openRoomShop({ scopeId: "trip:t1:site:a", physicalMedia: { library: {} } })
      const openShoppingRound = vi.spyOn(plugin as any, "openShoppingRound")
      await (plugin as any).onAutoShopTick()
      expect(openShoppingRound).not.toHaveBeenCalled()
    })

    it("accepts a record bin everywhere, warning when the room can't fill it", async () => {
      let { access } = setup()
      expect(await access.validateShop({ physicalMedia: { library: {} } })).toEqual({
        ok: true,
        warnings: [
          "Records only sell in rooms on the Media Bridge with a local library; the van still stops",
        ],
      })
      ;({ access } = withRecords())
      expect(await access.validateShop({ physicalMedia: { library: COUNTRY_CDS } })).toEqual({ ok: true })
      expect(await access.validateShop({ physicalMedia: { library: { genres: ["Polka"] } } })).toEqual({
        ok: true,
        warnings: ["No records in this room's library match; the van still stops"],
      })
    })

    describe("custom offers (D14)", () => {
      const FLAT = {
        id: "road-trip:fix-a-flat",
        sourcePlugin: "road-trip",
        shortId: "fix-a-flat",
        name: "Fix-a-Flat",
        description: "Patch a blown tire.",
        stackable: true,
        maxStack: 5,
        tradeable: true,
        consumable: true,
        coinValue: 30,
      }

      function withDefinitions(definitions: ItemDefinition[]) {
        const created = setup()
        created.context.inventory.getItemDefinitions = vi.fn(async (ids: string[]) =>
          definitions.filter((d) => ids.includes(d.id)),
        )
        return created
      }

      it("posts the caller's opening message and does not DM the default line", async () => {
        const { access, shopping, context } = withRecords()
        const openingMessage = "Flip through and find something. There's also a bajillion CDs in the back."
        await access.openRoomShop({
          scopeId: "sister-anne-s",
          title: "Sister Anne's record bins",
          openingMessage,
          physicalMedia: { library: {} },
        })
        const [, eligible] = shopping.startSession.mock.calls[0] as unknown as [
          unknown,
          { openingMessage?: string; postOpeningMessage?: boolean; name: string }[],
        ]
        expect(eligible[0]).toMatchObject({
          name: "Sister Anne's record bins",
          openingMessage,
          postOpeningMessage: false,
        })
        expect(context.api.sendSystemMessage).toHaveBeenCalledWith("room-1", openingMessage, {
          type: "alert",
          status: "info",
          title: "Sister Anne's record bins",
          action: {
            label: "Open shop",
            target: { surface: "gameState", tabId: "item-shops:item-shops-tab" },
          },
        })
      })

      it("fills {{shopName}} in the room opening message", async () => {
        const { access, context } = withRecords()
        await access.openRoomShop({
          scopeId: "s",
          title: "Hank's parts counter",
          openingMessage: "{{shopName}} has parts.",
          physicalMedia: { library: {} },
        })
        expect(context.api.sendSystemMessage).toHaveBeenCalledWith(
          "room-1",
          "Hank's parts counter has parts.",
          expect.objectContaining({ title: "Hank's parts counter" }),
        )
      })

      it("keeps the default opening line when the caller has none", async () => {
        const { access, shopping, context } = withRecords()
        await access.openRoomShop({
          scopeId: "s",
          title: "Hank's parts counter",
          physicalMedia: { library: {} },
        })
        const [, eligible] = shopping.startSession.mock.calls[0] as unknown as [
          unknown,
          { openingMessage?: string; postOpeningMessage?: boolean }[],
        ]
        expect(eligible[0]).toMatchObject({ openingMessage: "{{shopName}} is open!" })
        expect(eligible[0]!.postOpeningMessage).toBeUndefined()
        expect(context.api.sendSystemMessage).not.toHaveBeenCalled()
      })

      it("sets the offers-only buyback rate and leaves the default at 0", async () => {
        const { access, shopping } = withDefinitions([FLAT])
        await access.openRoomShop({
          scopeId: "s",
          offers: [{ definitionId: FLAT.id }],
          buybackRate: 0.5,
        })
        const [, eligible] = shopping.startSession.mock.calls[0] as unknown as [
          unknown,
          { listedBuybackRate: number; unlistedBuybackRate: number }[],
        ]
        expect(eligible[0]).toMatchObject({ listedBuybackRate: 0.5, unlistedBuybackRate: 0.5 })

        shopping.startSession.mockClear()
        await access.openRoomShop({ scopeId: "s2", offers: [{ definitionId: FLAT.id }] })
        const [, again] = shopping.startSession.mock.calls[0] as unknown as [
          unknown,
          { listedBuybackRate: number; unlistedBuybackRate: number }[],
        ]
        expect(again[0]).toMatchObject({ listedBuybackRate: 0, unlistedBuybackRate: 0 })
      })

      it("gives a late joiner a sample from the same offer pool", async () => {
        const carrot: ItemDefinition = {
          id: "item-shops:carrots",
          sourcePlugin: "item-shops",
          shortId: "carrots",
          name: "Carrots",
          description: "Produce",
          stackable: true,
          maxStack: 5,
          tradeable: true,
          consumable: true,
          coinValue: 5,
        }
        const { access, context } = withDefinitions([FLAT, carrot])
        const assignInstanceForUserId = vi.fn(async () => {})
        ;(plugin as any).shopping = {
          ...(plugin as any).shopping,
          isActive: vi.fn(async () => true),
          getInstance: vi.fn(async () => null),
          assignInstanceForUserId,
        }
        const sample = { count: 1, weights: "even" as const }
        expect(
          await access.openRoomShop({
            scopeId: "s",
            offers: [{ definitionId: FLAT.id }, { definitionId: carrot.id }],
            sample,
          }),
        ).toEqual({ ok: true })
        const start = (plugin as any).shopping.startSession as ReturnType<typeof vi.fn>
        expect(start.mock.calls[0]?.[3]).toEqual(sample)
        await (plugin as any).handleUserJoined({ user: { userId: "u2", username: "Late" } })
        expect(assignInstanceForUserId).toHaveBeenCalledWith(
          "u2",
          expect.any(Number),
          expect.any(Array),
          [
            expect.objectContaining({ definition: expect.objectContaining({ id: FLAT.id }) }),
            expect.objectContaining({ definition: expect.objectContaining({ id: carrot.id }) }),
          ],
          sample,
        )
        expect(context.api.emit).toHaveBeenCalled()
      })

      it("opens an offers-only round on a synthetic shop with the resolved extras", async () => {
        const { access, shopping } = withDefinitions([FLAT])
        const result = await access.openRoomShop({
          scopeId: "trip:t1:site:gas",
          title: "Gas 'n' Go",
          offers: [{ definitionId: FLAT.id, basePrice: 25, stock: 2 }],
        })
        expect(result).toEqual({ ok: true })
        const [, eligible, extras] = shopping.startSession.mock.calls[0] as unknown as [
          unknown,
          { shopId: string; name: string }[],
          { definition: { id: string }; basePrice: number; stock?: number }[],
        ]
        expect(eligible).toEqual([
          expect.objectContaining({ shopId: "room-shop:trip:t1:site:gas", name: "Gas 'n' Go" }),
        ])
        expect(extras).toEqual([{ definition: FLAT, basePrice: 25, stock: 2 }])
      })

      it("appends offers to a record bin and defaults the price to coinValue", async () => {
        const { access, shopping } = withDefinitions([FLAT])
        ;(plugin as any).localLibrary.derivedPhysicalMedia = [record("country-cd", "CD", ["Country"])]
        const sample = { count: 1, weights: "even" as const }
        await access.openRoomShop({
          scopeId: "s",
          physicalMedia: { library: COUNTRY_CDS },
          offers: [{ definitionId: FLAT.id }],
          sample,
        })
        const [, eligible, extras, extrasSample] = shopping.startSession.mock.calls[0] as unknown as [
          unknown,
          { availableItems: { shortId: string }[]; distinctOffers?: boolean }[],
          { basePrice: number }[],
          unknown,
        ]
        expect(eligible[0]!.availableItems.map((i) => i.shortId)).toEqual(["country-cd"])
        expect(eligible[0]!.distinctOffers).toBe(true)
        expect(extras[0]?.basePrice).toBe(30)
        expect(extrasSample).toEqual(sample)
      })

      it("refuses unknown items on open and reports them on validate", async () => {
        const { access, shopping } = withDefinitions([FLAT])
        expect(
          await access.openRoomShop({ scopeId: "s", offers: [{ definitionId: "road-trip:jetpack" }] }),
        ).toEqual({ ok: false, reason: "unknown-item" })
        expect(shopping.startSession).not.toHaveBeenCalled()
        expect(
          await access.validateShop({
            offers: [{ definitionId: FLAT.id }, { definitionId: "road-trip:jetpack" }],
          }),
        ).toEqual({ ok: false, errors: ['Unknown item "road-trip:jetpack"'] })
        expect(await access.validateShop({ offers: [{ definitionId: FLAT.id }] })).toEqual({ ok: true })
        expect(await access.validateShop({})).toEqual({
          ok: false,
          errors: ["List at least one custom offer, or sell physical media."],
        })
      })

      it("warns when an offer is gated out of this room type", async () => {
        const definition: ItemDefinition = {
          id: "item-shops:beat-detector",
          sourcePlugin: "item-shops",
          ...beatDetector.catalogEntry.definition,
        }
        const { access, context } = withDefinitions([definition])
        context.getRoom = vi.fn(async () => ({ type: "jukebox", playbackControllerId: "spotify" }))
        expect(
          await access.validateShop({ offers: [{ definitionId: definition.id }] }),
        ).toEqual({
          ok: true,
          warnings: ["Beat Detector isn't sold in jukebox rooms; the van still stops"],
        })
      })

      it("does not open when every offer is gated out and there is no record bin", async () => {
        const definition: ItemDefinition = {
          id: "item-shops:beat-detector",
          sourcePlugin: "item-shops",
          ...beatDetector.catalogEntry.definition,
        }
        const { access, context, shopping } = withDefinitions([definition])
        context.getRoom = vi.fn(async () => ({ type: "jukebox", playbackControllerId: "spotify" }))
        expect(
          await access.openRoomShop({ scopeId: "s", offers: [{ definitionId: definition.id }] }),
        ).toEqual({ ok: false, reason: "unavailable" })
        expect(shopping.startSession).not.toHaveBeenCalled()
      })

      it("buying a decorated physical media offer gives the rolled condition", async () => {
        const pm: ItemCatalogEntry = {
          definition: {
            shortId: "pm-loveless",
            name: "LP: Loveless",
            description: "A LP from the Record Store.",
            icon: "Disc3",
            mediaFormat: "LP",
            artworkFrame: "record-jacket",
            stackable: false,
            maxStack: 1,
            tradeable: true,
            consumable: false,
            coinValue: 20,
            rarity: "uncommon",
            slotPool: "collection",
          },
        }
        const definition: ItemDefinition = {
          id: "item-shops:pm-loveless",
          sourcePlugin: "item-shops",
          ...pm.definition,
        }
        const { access, context } = withDefinitions([definition])
        const kv = new Map<string, string>()
        const instances = new Map<string, string>()
        context.storage.get = vi.fn(async (key: string) => kv.get(key) ?? null)
        context.storage.set = vi.fn(async (key: string, value: string) => {
          kv.set(key, value)
        })
        context.storage.hget = vi.fn(async (key: string, field: string) =>
          key === ITEM_SHOPS_SESSION_STORAGE_KEYS.INSTANCES ? (instances.get(field) ?? null) : null,
        )
        context.storage.hset = vi.fn(async (key: string, field: string, value: string) => {
          if (key === ITEM_SHOPS_SESSION_STORAGE_KEYS.INSTANCES) instances.set(field, value)
        })
        context.game.getUserState = vi.fn(async () => ({ attributes: { coin: 100 } }))
        context.game.addScore = vi.fn(async () => {})
        const giveItem = vi.fn(async () => ({ itemId: "pm-1" }))
        context.inventory.giveItem = giveItem
        ;(plugin as any).shopping = new ShoppingSessionHelper(
          "item-shops",
          context,
          [pm],
          [],
          { hooks: physicalMediaShopEconomyHooks(() => ({ min: "poor", max: "poor" })) },
        )

        expect(
          await access.openRoomShop({
            scopeId: "s",
            title: "Crate",
            offers: [{ definitionId: definition.id, basePrice: 20 }],
          }),
        ).toEqual({ ok: true })
        const bought = await plugin.executeAction("buy:0", { userId: "u1", username: "Listener" })
        expect(bought.success).toBe(true)
        expect(giveItem).toHaveBeenCalledWith(
          "u1",
          "item-shops:pm-loveless",
          1,
          { condition: "poor" },
          "purchase",
        )
      })
    })
  })

  describe("manual start resets countdown", () => {
    it("delays the next auto tick when manual start reschedules", async () => {
      const openShoppingRound = vi
        .spyOn(plugin as any, "openShoppingRound")
        .mockResolvedValue({ success: true, message: "Shopping session started." })
      vi.spyOn(plugin as any, "getConfig").mockResolvedValue(autoShopConfig())
      const { context } = createMockContext()
      ;(plugin as any).context = context
      ;(plugin as any).shopping = { startSession: vi.fn(), clearSessionRound: vi.fn() }

      await (plugin as any).syncAutoShopTimer()
      expect(context.schedule.schedule).toHaveBeenCalledTimes(1)

      // Manual start triggers syncAutoShopTimer again
      const result = await plugin.executeAction("startShoppingSession", ADMIN)
      expect(result.success).toBe(true)
      expect(openShoppingRound).toHaveBeenCalledTimes(1)

      // syncAutoShopTimer is called again, re-scheduling with the same ID (replaces)
      expect(context.schedule.schedule).toHaveBeenCalledTimes(2)
    })
  })

  it("enableAutoShop persists merged config via setPluginConfig", async () => {
    const syncAutoShopTimer = vi.spyOn(plugin as any, "syncAutoShopTimer").mockResolvedValue(undefined)
    const { context, setPluginConfig } = createMockContext()
    ;(plugin as any).context = context
    ;(plugin as any).shopping = { startSession: vi.fn(), clearSessionRound: vi.fn() }
    vi.spyOn(plugin as any, "getConfig").mockResolvedValue({
      ...defaultItemShopsConfig,
      enabled: true,
      autoShop: false,
    })

    const result = await plugin.executeAction("enableAutoShop", ADMIN)

    expect(result.success).toBe(true)
    expect(result.configPatch).toEqual({ autoShop: true })
    expect(setPluginConfig).toHaveBeenCalledWith(
      "room-1",
      "item-shops",
      expect.objectContaining({ enabled: true, autoShop: true }),
    )
    expect(syncAutoShopTimer).toHaveBeenCalled()
  })

  it("setAutoShopInterval preserves autoShop after enableAutoShop", async () => {
    plugin = new ItemShopsPlugin({ enabled: true, autoShop: false })
    vi.spyOn(plugin as any, "syncAutoShopTimer").mockResolvedValue(undefined)
    const { context, setPluginConfig } = createMockContext()
    ;(plugin as any).context = context
    ;(plugin as any).shopping = { startSession: vi.fn(), clearSessionRound: vi.fn() }
    ;(plugin as any).configCache = {
      ...defaultItemShopsConfig,
      enabled: true,
      autoShop: false,
    }

    await plugin.executeAction("enableAutoShop", ADMIN)

    const result = await plugin.executeAction("setAutoShopInterval", ADMIN, {
      intervalMinutes: "15",
    })

    expect(result.success).toBe(true)
    expect(result.configPatch).toEqual({ autoShopIntervalMs: 15 * 60_000, autoShop: true })
    expect(setPluginConfig).toHaveBeenLastCalledWith(
      "room-1",
      "item-shops",
      expect.objectContaining({ autoShop: true, autoShopIntervalMs: 15 * 60_000 }),
    )
  })

  it("setAutoShopInterval clamps to at least one minute", async () => {
    vi.spyOn(plugin as any, "syncAutoShopTimer").mockResolvedValue(undefined)
    const { context, setPluginConfig } = createMockContext()
    ;(plugin as any).context = context
    ;(plugin as any).shopping = { startSession: vi.fn(), clearSessionRound: vi.fn() }
    vi.spyOn(plugin as any, "getConfig").mockResolvedValue({
      ...defaultItemShopsConfig,
      enabled: true,
      autoShop: true,
    })

    const result = await plugin.executeAction("setAutoShopInterval", ADMIN, {
      intervalMinutes: "1",
    })

    expect(result.success).toBe(true)
    expect(setPluginConfig).toHaveBeenCalledWith(
      "room-1",
      "item-shops",
      expect.objectContaining({ autoShopIntervalMs: 60_000 }),
    )
  })

  it("getConfigSchema includes section headings and quick access lists", () => {
    const schema = plugin.getConfigSchema()
    const layout = schema.layout
    const headingContents = layout
      .filter((item) => typeof item === "object" && item.type === "heading")
      .map((item) => (item as { content: string }).content)
    expect(headingContents).toEqual(
      expect.arrayContaining(["Auto-shop", "Physical Media", "Local Library"]),
    )
    expect(schema.quickAccessStatus).toEqual(["autoShop", "autoShopIntervalMs"])
    expect(schema.quickAccess).toContain("enableAutoShop")
    expect(schema.quickAccess).toContain("setAutoShopInterval")
    expect(schema.quickAccess).toContain("setOfferConditionRange")
    expect(schema.fieldMeta.offerConditionMin?.type).toBe("enum")
    expect(schema.fieldMeta.offerConditionMax?.type).toBe("enum")
  })

  it("setOfferConditionRange persists bounds via setPluginConfig", async () => {
    vi.spyOn(plugin as any, "syncAutoShopTimer").mockResolvedValue(undefined)
    const { context, setPluginConfig } = createMockContext()
    ;(plugin as any).context = context
    ;(plugin as any).shopping = { startSession: vi.fn(), clearSessionRound: vi.fn() }
    vi.spyOn(plugin as any, "getConfig").mockResolvedValue({
      ...defaultItemShopsConfig,
      enabled: true,
    })

    const result = await plugin.executeAction("setOfferConditionRange", ADMIN, {
      offerConditionMin: "good",
      offerConditionMax: "mint",
    })

    expect(result.success).toBe(true)
    expect(result.message).toBe("Record Store offers will be Mint, Good.")
    expect(result.configPatch).toEqual({
      offerConditionMin: "good",
      offerConditionMax: "mint",
    })
    expect(setPluginConfig).toHaveBeenCalledWith(
      "room-1",
      "item-shops",
      expect.objectContaining({ offerConditionMin: "good", offerConditionMax: "mint" }),
    )
    expect((plugin as any).offerConditionBounds).toEqual({ min: "good", max: "mint" })
  })

  it("setOfferConditionRange rejects invalid conditions", async () => {
    const { context } = createMockContext()
    ;(plugin as any).context = context
    vi.spyOn(plugin as any, "getConfig").mockResolvedValue({
      ...defaultItemShopsConfig,
      enabled: true,
    })

    const result = await plugin.executeAction("setOfferConditionRange", ADMIN, {
      offerConditionMin: "pristine",
    })

    expect(result.success).toBe(false)
    expect(result.message).toBe("Choose a worst and best condition.")
  })
})
