import { describe, expect, it, vi } from "vitest"
import type { InventoryItem, ItemDefinition, PluginContext, ShopOffer } from "@repo/types"
import { ShoppingSessionHelper } from "./ShoppingSessionHelper"
import {
  type ItemCatalogEntry,
  type ShopCatalogEntry,
  type ShopEconomyHooks,
} from "./shoppingSessionCatalog"

const PM: ItemCatalogEntry = {
  definition: {
    shortId: "pm-loveless",
    name: "LP: Loveless",
    description: "A LP",
    icon: "Disc3",
    artworkFrame: "record-jacket",
    mediaFormat: "LP",
    stackable: false,
    maxStack: 1,
    tradeable: true,
    consumable: false,
    coinValue: 20,
    rarity: "uncommon",
    slotPool: "collection",
  },
  localLibraryGrant: { scope: "playlist", playlistKey: "pm-loveless", redemption: "durable" },
}

const PEDAL: ItemCatalogEntry = {
  definition: {
    shortId: "fuzz-pedal",
    name: "Fuzz Pedal",
    description: "Blur",
    stackable: true,
    maxStack: 3,
    tradeable: true,
    consumable: true,
    coinValue: 25,
  },
}

const SHOP: ShopCatalogEntry = {
  shopId: "record-store",
  name: "Record Store",
  availableItems: [
    { shortId: "pm-loveless", coinValue: 20 },
    { shortId: "fuzz-pedal", coinValue: 25 },
  ],
  listedBuybackRate: 0.5,
  unlistedBuybackRate: 0,
}

function makeContext(params?: {
  giveItem?: ReturnType<typeof vi.fn>
  removeItem?: ReturnType<typeof vi.fn>
  instance?: { shopId: string; offers: ShopOffer[] }
}) {
  const instance = params?.instance ?? {
    shopId: "record-store",
    offers: [
      {
        offerId: 0,
        shortId: "pm-loveless",
        name: "LP: Loveless",
        description: "A LP",
        icon: "Disc3",
        price: 9,
        available: true,
        rarity: "uncommon" as const,
        condition: "poor" as const,
        mediaFormat: "LP" as const,
      },
    ],
  }
  const giveItem = params?.giveItem ?? vi.fn(async () => ({ itemId: "new-1" }))
  const removeItem = params?.removeItem ?? vi.fn(async () => true)
  const addScore = vi.fn(async () => {})
  const context = {
    roomId: "room-1",
    storage: {
      get: vi.fn(async () => "true"),
      del: vi.fn(async () => {}),
      set: vi.fn(async () => {}),
      hget: vi.fn(async () => JSON.stringify(instance)),
      hset: vi.fn(async () => {}),
    },
    api: {
      sendUserSystemMessage: vi.fn(async () => {}),
    },
    game: {
      getActiveSession: vi.fn(async () => ({ id: "s1", config: {} })),
      getUserState: vi.fn(async () => ({ attributes: { coin: 100 } })),
      addScore,
    },
    inventory: { giveItem, removeItem },
    getRoom: vi.fn(async () => null),
  } as unknown as PluginContext
  return { context, giveItem, removeItem, addScore }
}

describe("ShoppingSessionHelper purchase / sell hooks", () => {
  const hooks: ShopEconomyHooks = {
    decorateOffer(entry, basePrice) {
      if (!entry.localLibraryGrant) return {}
      return { condition: "poor", price: Math.round(basePrice * 0.45) }
    },
    adjustSellBase(_item, definition, base) {
      if (!definition.mediaFormat) return base
      return Math.round(base * 0.45)
    },
  }

  it("forwards offer.condition as giveItem metadata", async () => {
    const { context, giveItem } = makeContext()
    const helper = new ShoppingSessionHelper("item-shops", context, [PM, PEDAL], [SHOP], { hooks })
    const result = await helper.purchase({ userId: "u1", username: "U" }, 0)
    expect(result.success).toBe(true)
    expect(giveItem).toHaveBeenCalledWith(
      "u1",
      "item-shops:pm-loveless",
      1,
      { condition: "poor" },
      "purchase",
    )
  })

  it("scales sell refunds through adjustSellBase", async () => {
    const item: InventoryItem = {
      itemId: "pm-1",
      definitionId: "item-shops:pm-loveless",
      sourcePlugin: "item-shops",
      quantity: 1,
      acquiredAt: 1,
      metadata: { condition: "poor" },
    }
    const definition: ItemDefinition = {
      id: "item-shops:pm-loveless",
      sourcePlugin: "item-shops",
      ...PM.definition,
    }
    const { context } = makeContext()
    const helper = new ShoppingSessionHelper("item-shops", context, [PM, PEDAL], [SHOP], { hooks })
    const result = await helper.sell("u1", item, definition)
    expect(result.success).toBe(true)
    // listed price 20 * 0.45 condition * 0.5 buyback = 4
    expect(result.refund).toBe(4)
  })

  it("charges the live scaled price and refunds that exact debit", async () => {
    const { context, addScore } = makeContext({
      giveItem: vi.fn(async () => null),
    })
    context.game.getActiveSession = vi.fn(async () => ({
      id: "s1",
      config: {
        economy: {
          costScale: 2,
          earnScale: 1,
          scaledAttributes: ["coin"],
          priceRounding: 1,
          updatedAt: 1,
        },
      },
    })) as PluginContext["game"]["getActiveSession"]
    const helper = new ShoppingSessionHelper("item-shops", context, [PM, PEDAL], [SHOP])
    const result = await helper.purchase({ userId: "u1", username: "U" }, 0)
    expect(result.success).toBe(false)
    // persisted offer price 9, no basePrice → treat 9 as base → scalePrice(9, 2) = 18
    expect(addScore).toHaveBeenNthCalledWith(1, "u1", "coin", -18, "item-shops:purchase", {
      intent: "exact",
    })
    expect(addScore).toHaveBeenNthCalledWith(2, "u1", "coin", 18, "item-shops:refund", {
      intent: "exact",
    })
  })

  it("shows and charges the reader's shop:price discount (Negotiating for Dummies)", async () => {
    const { context, addScore } = makeContext({
      instance: {
        shopId: "record-store",
        offers: [
          {
            offerId: 0,
            shortId: "fuzz-pedal",
            name: "Fuzz Pedal",
            description: "Blur",
            price: 20,
            available: true,
            rarity: "common",
          },
        ],
      },
    })
    context.game.getUserState = vi.fn(async () => ({
      attributes: { coin: 100 },
      modifiers: [
        {
          id: "book",
          name: "road-trip-book:negotiating",
          source: "road-trip",
          effects: [{ type: "multiplier", target: "shop:price", value: 0.9, intent: "positive" }],
          startAt: 0,
          endAt: Date.now() + 60_000,
          stackBehavior: "replace",
        },
      ],
    })) as unknown as PluginContext["game"]["getUserState"]
    const helper = new ShoppingSessionHelper("item-shops", context, [PM, PEDAL], [SHOP])
    expect((await helper.getInstance("u1"))?.offers[0]).toMatchObject({ basePrice: 20, price: 18 })
    const result = await helper.purchase({ userId: "u1", username: "U" }, 0)
    expect(result).toMatchObject({ success: true, message: "Bought Fuzz Pedal for 18 coins." })
    expect(addScore).toHaveBeenCalledWith("u1", "coin", -18, "item-shops:purchase", {
      intent: "exact",
    })
  })

  it("multiplies a room-shop round scale with the shopper's discount (ADR 0262)", async () => {
    const { context, addScore } = makeContext({
      instance: {
        shopId: "room-shop:s",
        offers: [
          {
            offerId: 0,
            shortId: "fuzz-pedal",
            name: "Fuzz Pedal",
            description: "Blur",
            price: 100,
            available: true,
            rarity: "common",
          },
        ],
      },
    })
    context.game.getUserState = vi.fn(async () => ({
      attributes: { coin: 100 },
      modifiers: [
        {
          id: "book",
          name: "road-trip-book:negotiating",
          source: "road-trip",
          effects: [{ type: "multiplier", target: "shop:price", value: 0.9, intent: "positive" }],
          startAt: 0,
          endAt: Date.now() + 60_000,
          stackBehavior: "replace",
        },
      ],
    })) as unknown as PluginContext["game"]["getUserState"]
    const helper = new ShoppingSessionHelper("item-shops", context, [PM, PEDAL], [SHOP], {
      readRoundPriceScale: async () => 0.75,
    })
    expect((await helper.getInstance("u1"))?.offers[0]).toMatchObject({ basePrice: 100, price: 68 })
    const result = await helper.purchase({ userId: "u1", username: "U" }, 0)
    expect(result).toMatchObject({ success: true, message: "Bought Fuzz Pedal for 68 coins." })
    expect(addScore).toHaveBeenCalledWith("u1", "coin", -68, "item-shops:purchase", {
      intent: "exact",
    })
  })

  it("charges nothing when the room-shop round scale is free", async () => {
    const { context, addScore } = makeContext({
      instance: {
        shopId: "room-shop:s",
        offers: [
          {
            offerId: 0,
            shortId: "fuzz-pedal",
            name: "Fuzz Pedal",
            description: "Blur",
            price: 100,
            available: true,
            rarity: "common",
          },
        ],
      },
    })
    const helper = new ShoppingSessionHelper("item-shops", context, [PM, PEDAL], [SHOP], {
      readRoundPriceScale: async () => 0,
    })
    expect((await helper.getInstance("u1"))?.offers[0]).toMatchObject({ basePrice: 100, price: 0 })
    const result = await helper.purchase({ userId: "u1", username: "U" }, 0)
    expect(result).toMatchObject({ success: true, message: "Bought Fuzz Pedal for 0 coins." })
    expect(addScore).toHaveBeenCalledWith("u1", "coin", -0, "item-shops:purchase", {
      intent: "exact",
    })
  })

  it("scales sell proceeds once from the catalog base", async () => {
    const item: InventoryItem = {
      itemId: "fuzz-1",
      definitionId: "item-shops:fuzz-pedal",
      sourcePlugin: "item-shops",
      quantity: 1,
      acquiredAt: 1,
    }
    const definition: ItemDefinition = {
      id: "item-shops:fuzz-pedal",
      sourcePlugin: "item-shops",
      ...PEDAL.definition,
    }
    const { context, addScore } = makeContext()
    context.game.getActiveSession = vi.fn(async () => ({
      id: "s1",
      config: {
        economy: {
          costScale: 2,
          earnScale: 4,
          scaledAttributes: ["coin"],
          priceRounding: 1,
          updatedAt: 1,
        },
      },
    })) as PluginContext["game"]["getActiveSession"]
    const helper = new ShoppingSessionHelper("item-shops", context, [PM, PEDAL], [SHOP])
    const result = await helper.sell("u1", item, definition)
    expect(result.success).toBe(true)
    // listed 25 * 2 costScale = 50, * 0.5 buyback = 25. Must not also apply earnScale.
    expect(result.refund).toBe(25)
    expect(addScore).toHaveBeenCalledWith("u1", "coin", 25, "item-shops:sale", { intent: "exact" })
  })

  it("names the full slot pool when giveItem fails", async () => {
    const deck: ItemCatalogEntry = {
      definition: {
        shortId: "cassette-deck",
        name: "Cassette Deck",
        description: "A deck",
        icon: "Disc3",
        stackable: false,
        maxStack: 1,
        tradeable: true,
        consumable: false,
        coinValue: 80,
        rarity: "uncommon",
        slotPool: "playback",
      },
    }

    async function buy(entry: ItemCatalogEntry) {
      const { context } = makeContext({
        giveItem: vi.fn(async () => null),
        instance: {
          shopId: "record-store",
          offers: [
            {
              offerId: 0,
              shortId: entry.definition.shortId,
              name: entry.definition.name,
              description: entry.definition.description,
              icon: entry.definition.icon ?? "Disc3",
              price: 10,
              available: true,
              rarity: entry.definition.rarity ?? "common",
            },
          ],
        },
      })
      const helper = new ShoppingSessionHelper(
        "item-shops",
        context,
        [entry],
        [
          {
            ...SHOP,
            availableItems: [{ shortId: entry.definition.shortId, coinValue: 10 }],
          },
        ],
      )
      return helper.purchase({ userId: "u1", username: "U" }, 0)
    }

    await expect(buy(PEDAL)).resolves.toMatchObject({
      success: false,
      message: "Inventory is full — could not add Fuzz Pedal.",
    })
    await expect(buy(PM)).resolves.toMatchObject({
      success: false,
      message: "Collection is full — could not add LP: Loveless.",
    })
    await expect(buy(deck)).resolves.toMatchObject({
      success: false,
      message: "Playback Devices are full — could not add Cassette Deck.",
    })
  })
})

describe("ShoppingSessionHelper custom offers", () => {
  const FLAT: ItemDefinition = {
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

  it("appends extras after the sampled offers with their own definition id", async () => {
    const { context } = makeContext()
    const helper = new ShoppingSessionHelper("item-shops", context, [PM, PEDAL], [SHOP])
    await helper.assignInstanceForUserId("u1", 1, undefined, [{ definition: FLAT, basePrice: 25, stock: 2 }])
    const [, , raw] = (context.storage.hset as ReturnType<typeof vi.fn>).mock.calls[0] as [string, string, string]
    const offers = (JSON.parse(raw) as { offers: ShopOffer[] }).offers
    expect(offers).toHaveLength(4)
    expect(offers[3]).toMatchObject({
      offerId: 3,
      shortId: "fix-a-flat",
      definitionId: "road-trip:fix-a-flat",
      basePrice: 25,
      price: 25,
      remaining: 2,
      available: true,
    })
  })

  it("gives the foreign definition and sells out after the stocked units", async () => {
    const offer: ShopOffer = {
      offerId: 0,
      shortId: "fix-a-flat",
      definitionId: "road-trip:fix-a-flat",
      name: "Fix-a-Flat",
      description: "Patch",
      icon: "package",
      price: 25,
      basePrice: 25,
      available: true,
      remaining: 2,
      rarity: "common",
    }
    const { context, giveItem } = makeContext({ instance: { shopId: "room-shop:trip", offers: [offer] } })
    const hset = context.storage.hset as ReturnType<typeof vi.fn>
    const helper = new ShoppingSessionHelper("item-shops", context, [PM, PEDAL], [SHOP])
    await expect(helper.purchase({ userId: "u1", username: "U" }, 0)).resolves.toMatchObject({ success: true })
    expect(giveItem).toHaveBeenCalledWith("u1", "road-trip:fix-a-flat", 1, undefined, "purchase")
    const afterOne = JSON.parse(hset.mock.calls[0]![2] as string) as { offers: ShopOffer[] }
    expect(afterOne.offers[0]).toMatchObject({ available: true, remaining: 1 })
    context.storage.hget = vi.fn(async () => JSON.stringify(afterOne)) as PluginContext["storage"]["hget"]
    await helper.purchase({ userId: "u1", username: "U" }, 0)
    const afterTwo = JSON.parse(hset.mock.calls[1]![2] as string) as { offers: ShopOffer[] }
    expect(afterTwo.offers[0]).toMatchObject({ available: false, remaining: 0 })
  })

  it("buys listed and unlisted items back at the offers-only buyback rate", async () => {
    const pedal: ItemDefinition = {
      id: "item-shops:fuzz-pedal",
      sourcePlugin: "item-shops",
      ...PEDAL.definition,
    }
    const other: ItemDefinition = {
      id: "item-shops:pm-loveless",
      sourcePlugin: "item-shops",
      ...PM.definition,
    }
    const { context, addScore } = makeContext()
    const helper = new ShoppingSessionHelper("item-shops", context, [PM, PEDAL], [SHOP])
    const stand = {
      shopId: "room-shop:stand",
      name: "Stand",
      availableItems: [],
      listedBuybackRate: 0.5,
      unlistedBuybackRate: 0.5,
    }
    await helper.assignInstanceForUserId("u1", 1, [stand], [{ definition: pedal, basePrice: 40 }])
    const raw = (context.storage.hset as ReturnType<typeof vi.fn>).mock.calls[0]![2] as string
    context.storage.hget = vi.fn(async () => raw) as PluginContext["storage"]["hget"]

    const held = (definition: ItemDefinition): InventoryItem => ({
      itemId: definition.shortId,
      definitionId: definition.id,
      sourcePlugin: definition.sourcePlugin,
      quantity: 1,
      acquiredAt: 1,
    })
    await expect(helper.sell("u1", held(pedal), pedal)).resolves.toMatchObject({ success: true, refund: 20 })
    await expect(helper.sell("u1", held(other), other)).resolves.toMatchObject({ success: true, refund: 10 })
    expect(addScore).toHaveBeenCalledWith("u1", "coin", 20, "item-shops:sale", { intent: "exact" })
    expect(addScore).toHaveBeenCalledWith("u1", "coin", 10, "item-shops:sale", { intent: "exact" })
  })

  it("buys nothing back at an offers-only shop when the rate is left at 0", async () => {
    const pedal: ItemDefinition = {
      id: "item-shops:fuzz-pedal",
      sourcePlugin: "item-shops",
      ...PEDAL.definition,
    }
    const { context } = makeContext()
    const helper = new ShoppingSessionHelper("item-shops", context, [PM, PEDAL], [SHOP])
    const stand = {
      shopId: "room-shop:stand",
      name: "Stand",
      availableItems: [],
      listedBuybackRate: 0,
      unlistedBuybackRate: 0,
    }
    await helper.assignInstanceForUserId("u1", 1, [stand], [{ definition: pedal, basePrice: 40 }])
    const raw = (context.storage.hset as ReturnType<typeof vi.fn>).mock.calls[0]![2] as string
    context.storage.hget = vi.fn(async () => raw) as PluginContext["storage"]["hget"]
    const item: InventoryItem = {
      itemId: "fuzz-1",
      definitionId: pedal.id,
      sourcePlugin: "item-shops",
      quantity: 1,
      acquiredAt: 1,
    }
    await expect(helper.sell("u1", item, pedal)).resolves.toMatchObject({ success: true, refund: 0 })
  })

  it("buys back on an offers-only room shop at the instance's rates", async () => {
    const { context, removeItem } = makeContext({ instance: { shopId: "room-shop:trip", offers: [] } })
    const helper = new ShoppingSessionHelper("item-shops", context, [PM, PEDAL], [SHOP])
    const item: InventoryItem = {
      itemId: "f-1",
      definitionId: FLAT.id,
      sourcePlugin: "road-trip",
      quantity: 1,
      acquiredAt: 1,
    }
    await expect(helper.sell("u1", item, FLAT)).resolves.toMatchObject({ success: true, refund: 0 })
    expect(removeItem).toHaveBeenCalled()
  })
})

describe("ShoppingSessionHelper physical media offer count (ADR 0267)", () => {
  const R1: ItemCatalogEntry = {
    definition: { ...PM.definition, shortId: "pm-a", name: "LP: A", coinValue: 10 },
  }
  const R2: ItemCatalogEntry = {
    definition: { ...PM.definition, shortId: "pm-b", name: "LP: B", coinValue: 10 },
  }
  const R3: ItemCatalogEntry = {
    definition: { ...PM.definition, shortId: "pm-c", name: "LP: C", coinValue: 10 },
  }
  const R4: ItemCatalogEntry = {
    definition: { ...PM.definition, shortId: "pm-d", name: "LP: D", coinValue: 10 },
  }
  const catalog = [R1, R2, R3, R4]
  const availableItems = catalog.map((e) => ({
    shortId: e.definition.shortId,
    coinValue: e.definition.coinValue ?? 10,
  }))

  async function assignedShortIds(shop: ShopCatalogEntry): Promise<string[]> {
    const { context } = makeContext()
    const helper = new ShoppingSessionHelper("item-shops", context, catalog, [shop])
    await helper.assignInstanceForUserId("u1")
    const raw = (context.storage.hset as ReturnType<typeof vi.fn>).mock.calls[0]![2] as string
    return (JSON.parse(raw) as { offers: ShopOffer[] }).offers.map((o) => o.shortId)
  }

  it("draws one record when physicalMedia.count is 1", async () => {
    const shop: ShopCatalogEntry = {
      ...SHOP,
      availableItems,
      distinctOffers: true,
      physicalMedia: { library: {}, count: 1 },
    }
    expect(await assignedShortIds(shop)).toHaveLength(1)
  })

  it("still draws three when count is omitted", async () => {
    const shop: ShopCatalogEntry = {
      ...SHOP,
      availableItems,
      distinctOffers: true,
      physicalMedia: { library: {} },
    }
    expect(await assignedShortIds(shop)).toHaveLength(3)
  })

  it("lists every available record in shelf order when count is all", async () => {
    const shop: ShopCatalogEntry = {
      ...SHOP,
      availableItems,
      distinctOffers: true,
      physicalMedia: { library: {}, count: "all" },
    }
    expect(await assignedShortIds(shop)).toEqual(["pm-a", "pm-b", "pm-c", "pm-d"])
  })

  it("builds an all-shelf once for the round and keeps purchases per user", async () => {
    const decorateOffer = vi.fn((entry: ItemCatalogEntry, basePrice: number) => ({
      price: basePrice,
      condition: "mint" as const,
    }))
    const shop: ShopCatalogEntry = {
      ...SHOP,
      availableItems,
      distinctOffers: true,
      physicalMedia: { library: {}, count: "all" },
      postOpeningMessage: false,
    }
    const { context } = makeContext()
    const helper = new ShoppingSessionHelper("item-shops", context, catalog, [shop], {
      hooks: { decorateOffer },
    })
    await helper.startSession([{ userId: "u1" }, { userId: "u2" }], [shop])
    // One catalog build → decorate once per shelf row, not once per user.
    expect(decorateOffer).toHaveBeenCalledTimes(4)
    expect((context.storage.hset as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(2)

    const rawByUser = Object.fromEntries(
      (context.storage.hset as ReturnType<typeof vi.fn>).mock.calls.map(
        ([, userId, raw]) => [userId as string, raw as string],
      ),
    )
    context.storage.hget = vi.fn(async (_key: string, userId: string) => rawByUser[userId] ?? null)

    const buy = await helper.purchase({ userId: "u1", username: "U" }, 0)
    expect(buy.success).toBe(true)
    // Persist after purchase updates u1's field.
    const last = (context.storage.hset as ReturnType<typeof vi.fn>).mock.calls.at(-1) as [
      string,
      string,
      string,
    ]
    rawByUser[last[1]] = last[2]

    const u1 = JSON.parse(rawByUser.u1!) as { offers: ShopOffer[] }
    const u2 = JSON.parse(rawByUser.u2!) as { offers: ShopOffer[] }
    expect(u1.offers[0]?.available).toBe(false)
    expect(u2.offers[0]?.available).toBe(true)
  })
})

describe("ShoppingSessionHelper opening DMs", () => {
  it("forwards openingMessageMeta on the private system message", async () => {
    const { context } = makeContext()
    const sendUserSystemMessage = context.api.sendUserSystemMessage
    const shop: ShopCatalogEntry = {
      ...SHOP,
      openingMessage: "Hi from {{shopName}}!",
      openingMessageMeta: { type: "alert", status: "info", title: "Message from your Sweetwater Rep" },
    }
    const helper = new ShoppingSessionHelper("item-shops", context, [PM, PEDAL], [shop])
    await helper.assignInstanceForUserId("u1")

    expect(sendUserSystemMessage).toHaveBeenCalledWith(
      "room-1",
      "u1",
      "Hi from Record Store!",
      { type: "alert", status: "info", title: "Message from your Sweetwater Rep" },
    )
  })

  it("keeps an authored opening line on the visit without DMing it", async () => {
    const { context } = makeContext()
    const sendUserSystemMessage = context.api.sendUserSystemMessage
    const shop: ShopCatalogEntry = {
      ...SHOP,
      openingMessage: "Flip through and find something.",
      postOpeningMessage: false,
    }
    const helper = new ShoppingSessionHelper("item-shops", context, [PM, PEDAL], [shop])
    await helper.assignInstanceForUserId("u1")

    expect(sendUserSystemMessage).not.toHaveBeenCalled()
    const stored = JSON.parse(
      (context.storage.hset as ReturnType<typeof vi.fn>).mock.calls[0]![2] as string,
    ) as { openingMessage?: string }
    expect(stored.openingMessage).toBe("Flip through and find something.")
  })

  it("omits opening meta when the shop does not set it", async () => {
    const { context } = makeContext()
    const sendUserSystemMessage = context.api.sendUserSystemMessage
    const helper = new ShoppingSessionHelper("item-shops", context, [PM, PEDAL], [SHOP])
    await helper.assignInstanceForUserId("u1")

    expect(sendUserSystemMessage).toHaveBeenCalledWith("room-1", "u1", expect.any(String), undefined)
  })

  it("adds the opening action alongside the shop's meta", async () => {
    const { context } = makeContext()
    const sendUserSystemMessage = context.api.sendUserSystemMessage
    const action = {
      label: "Open shop",
      target: { surface: "gameState" as const, tabId: "item-shops:item-shops-tab" },
    }
    const shop: ShopCatalogEntry = {
      ...SHOP,
      openingMessageMeta: { type: "alert", status: "info" },
    }
    const helper = new ShoppingSessionHelper("item-shops", context, [PM, PEDAL], [shop], {
      openingAction: action,
    })
    await helper.assignInstanceForUserId("u1")

    expect(sendUserSystemMessage).toHaveBeenCalledWith("room-1", "u1", expect.any(String), {
      type: "alert",
      status: "info",
      action,
    })
  })
})
