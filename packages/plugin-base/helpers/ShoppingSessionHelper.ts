import type {
  ChatMessageAction,
  InventoryItem,
  ItemDefinition,
  ItemRarity,
  PluginActionInitiator,
  PluginContext,
  RoomShopSample,
  ShoppingSessionInstance,
  ShopOffer,
  User,
} from "@repo/types"
import {
  DEFAULT_PHYSICAL_MEDIA_OFFER_COUNT,
  ITEM_SHOPS_SESSION_STORAGE_KEYS,
  resolveSlotPool,
  slotPoolFullMessage,
} from "@repo/types"
import type { ShopTransactionResult } from "./ShopHelper"
import {
  DEFAULT_RARITY_WEIGHTS,
  type ItemCatalogEntry,
  type ShopCatalogEntry,
  appendExtraOffers,
  applyLiveCostScale,
  buildItemCatalogMap,
  buildShoppingInstance,
  pickWeightedShortIds,
  pickWeightedDistinctShortIds,
  pickWeightedShop,
  resolveItemRarity,
  resolveShopItemPrice,
  resolveUnlistedSellBasePrice,
  retainComposableExtras,
  isShopListedItem,
  type WeightedCandidate,
} from "./shoppingSessionCatalog"
import type { ShopEconomyHooks, ShoppingExtraOffer } from "./shoppingSessionCatalog"
import { resolveEconomy, scalePrice, shopPriceScale } from "@repo/game-logic"

const KEYS = ITEM_SHOPS_SESSION_STORAGE_KEYS

/** Shop id prefix for a composed room shop: custom offers and/or a record bin (ADR 0222). */
export const ROOM_SHOP_ID_PREFIX = "room-shop:"

/**
 * How many catalog items to put on a visit from `availableItems` (ADR 0267).
 * Physical-media stock may set a sample size or `"all"`; omitted stays 3.
 */
function resolveCatalogOfferCount(shop: ShopCatalogEntry): number | "all" {
  const count = shop.physicalMedia?.count
  if (count === "all") return "all"
  if (typeof count === "number") return count
  return DEFAULT_PHYSICAL_MEDIA_OFFER_COUNT
}

/**
 * Per-user ephemeral shopping rounds + weighted offers.
 * See ADR 0049.
 */
export class ShoppingSessionHelper {
  private catalogMap: Map<string, ItemCatalogEntry>
  private itemCatalog: readonly ItemCatalogEntry[]
  private shopCatalog: readonly ShopCatalogEntry[]
  private readonly rarityWeights: Record<ItemRarity, number>
  private readonly hooks?: ShopEconomyHooks
  private readonly openingAction?: ChatMessageAction
  /** Absolute buy-price scale for the open room-shop round (ADR 0262). */
  private readonly readRoundPriceScale?: () => Promise<number>

  constructor(
    private readonly pluginName: string,
    private readonly context: PluginContext,
    itemCatalog: readonly ItemCatalogEntry[],
    shopCatalog: readonly ShopCatalogEntry[],
    options?: {
      rarityWeights?: Record<ItemRarity, number>
      hooks?: ShopEconomyHooks
      /** Button on every private opening message (e.g. open the shop tab). */
      openingAction?: ChatMessageAction
      /**
       * Room-shop round scale (ADR 0262). Defaults to 1 when omitted.
       * Must use `?? 1` so a free round (`0`) is not treated as missing.
       */
      readRoundPriceScale?: () => Promise<number>
    },
  ) {
    this.itemCatalog = itemCatalog
    this.shopCatalog = shopCatalog
    this.catalogMap = buildItemCatalogMap(itemCatalog)
    this.rarityWeights = options?.rarityWeights ?? DEFAULT_RARITY_WEIGHTS
    this.hooks = options?.hooks
    this.openingAction = options?.openingAction
    this.readRoundPriceScale = options?.readRoundPriceScale
  }

  /**
   * Replace in-memory item and/or shop catalogs (e.g. after config-driven grant SKUs change).
   */
  replaceCatalogs(params: {
    itemCatalog?: readonly ItemCatalogEntry[]
    shopCatalog?: readonly ShopCatalogEntry[]
  }): void {
    if (params.itemCatalog) {
      this.itemCatalog = params.itemCatalog
      this.catalogMap = buildItemCatalogMap(params.itemCatalog)
    }
    if (params.shopCatalog) {
      this.shopCatalog = params.shopCatalog
    }
  }

  getDefinitionId(shortId: string): string {
    return `${this.pluginName}:${shortId}`
  }

  async isActive(): Promise<boolean> {
    const v = await this.context.storage.get(KEYS.ACTIVE)
    return v === "true"
  }

  async setActive(active: boolean): Promise<void> {
    if (active) {
      await this.context.storage.set(KEYS.ACTIVE, "true")
    } else {
      await this.context.storage.del(KEYS.ACTIVE)
    }
  }

  async getInstance(userId: string): Promise<ShoppingSessionInstance | null> {
    const raw = await this.context.storage.hget(KEYS.INSTANCES, userId)
    if (!raw) return null
    let parsed: ShoppingSessionInstance
    try {
      parsed = JSON.parse(raw) as ShoppingSessionInstance
    } catch {
      return null
    }
    const [session, state, roundScale] = await Promise.all([
      this.context.game.getActiveSession(),
      this.context.game.getUserState(userId),
      this.readRoundPriceScale ? this.readRoundPriceScale() : Promise.resolve(1),
    ])
    return applyLiveCostScale(
      parsed,
      session?.config?.economy,
      shopPriceScale(state?.modifiers, Date.now()) * roundScale,
    )
  }

  async persistInstance(userId: string, instance: ShoppingSessionInstance): Promise<void> {
    await this.context.storage.hset(KEYS.INSTANCES, userId, JSON.stringify(instance))
  }

  /**
   * Clears the instances hash and active flag (does not touch inventory).
   */
  async clearSessionRound(): Promise<void> {
    await this.context.storage.del(KEYS.INSTANCES)
    await this.context.storage.del(KEYS.ACTIVE)
  }

  /**
   * Starts a new shopping round for every user in `users`.
   *
   * @param eligibleShops - Subset of the constructor `shopCatalog` to pick from (rarity-weighted).
   *   When omitted, uses the full catalog. When provided as a non-empty array, only those shops
   *   are eligible. An explicit empty array falls back to the full catalog (backward compatibility).
   */
  async startSession(
    users: readonly Pick<User, "userId">[],
    eligibleShops?: readonly ShopCatalogEntry[],
    extraOffers: readonly ShoppingExtraOffer[] = [],
    sample?: RoomShopSample,
  ): Promise<void> {
    await this.context.storage.del(KEYS.INSTANCES)
    await this.setActive(true)
    const now = Date.now()
    const pool = this.resolveAssignmentPool(eligibleShops)
    // One full shelf for everyone (ADR 0267): build the catalog half once, clone
    // per user so purchases stay independent (ADR 0049).
    const sharedShop =
      pool.length === 1 && resolveCatalogOfferCount(pool[0]!) === "all" ? pool[0]! : null
    const sharedCatalog = sharedShop
      ? await this.buildCatalogInstance(sharedShop, now)
      : null
    for (const u of users) {
      if (sharedShop && sharedCatalog) {
        await this.finishAssignFromCatalogTemplate(
          u.userId,
          sharedShop,
          sharedCatalog,
          extraOffers,
          sample,
        )
      } else {
        await this.assignInstanceForUserId(u.userId, now, eligibleShops, extraOffers, sample)
      }
    }
  }

  /**
   * Picks a rarity-weighted shop, samples catalog offers, appends any
   * `extraOffers`, persists, DMs the user.
   *
   * @param eligibleShops - Same semantics as {@link startSession}.
   */
  async assignInstanceForUserId(
    userId: string,
    openedAt = Date.now(),
    eligibleShops?: readonly ShopCatalogEntry[],
    extraOffers: readonly ShoppingExtraOffer[] = [],
    sample?: RoomShopSample,
  ): Promise<void> {
    const pool = this.resolveAssignmentPool(eligibleShops)
    if (pool.length === 0) {
      throw new Error(`[${this.pluginName}] No shops defined.`)
    }
    const shop = pickWeightedShop(pool, this.rarityWeights)
    if (!shop) {
      throw new Error(`[${this.pluginName}] No shops defined.`)
    }
    const catalog = await this.buildCatalogInstance(shop, openedAt)
    await this.finishAssignFromCatalogTemplate(userId, shop, catalog, extraOffers, sample)
  }

  /** Catalog half of a visit: sampled or full-shelf offers, before custom extras. */
  private async buildCatalogInstance(
    shop: ShopCatalogEntry,
    openedAt: number,
  ): Promise<ShoppingSessionInstance> {
    const shortIds = this.sampleOfferShortIds(shop, resolveCatalogOfferCount(shop))
    const session = await this.context.game.getActiveSession()
    const instance = buildShoppingInstance(
      shop,
      shortIds,
      this.catalogMap,
      openedAt,
      this.hooks,
      session?.config?.economy,
    )
    const displayMessage = (
      shop.openingMessage ?? "{{shopName}} is now open for business!"
    ).replace(/\{\{shopName\}\}/g, shop.name)
    instance.openingMessage = displayMessage
    return instance
  }

  /**
   * Clone a catalog template, append extras, persist, and DM. Cloning keeps
   * per-user sold-out flags when several travelers share one `"all"` shelf.
   */
  private async finishAssignFromCatalogTemplate(
    userId: string,
    shop: ShopCatalogEntry,
    catalogTemplate: ShoppingSessionInstance,
    extraOffers: readonly ShoppingExtraOffer[],
    sample?: RoomShopSample,
  ): Promise<void> {
    const session = await this.context.game.getActiveSession()
    const room = await this.context.getRoom()
    const offerOpts = {
      catalogByShortId: this.catalogMap,
      hooks: this.hooks,
      roomType: room?.type,
      ownerPlugin: this.pluginName,
      ...(sample ? { sample } : {}),
    }
    const instance = appendExtraOffers(
      structuredClone(catalogTemplate),
      extraOffers,
      session?.config?.economy,
      offerOpts,
    )
    if (shop.shopId.startsWith(ROOM_SHOP_ID_PREFIX)) {
      const listed = retainComposableExtras(extraOffers, offerOpts)
      instance.listedShortIds = listed.map((extra) => extra.definition.shortId)
      const overrides: Record<string, number> = {}
      for (const extra of listed) overrides[extra.definition.shortId] = extra.basePrice
      if (Object.keys(overrides).length > 0) instance.listedPriceOverrides = overrides
    }
    const displayMessage = instance.openingMessage ?? shop.name
    await this.persistInstance(userId, instance)
    if (shop.postOpeningMessage === false) return
    await this.context.api.sendUserSystemMessage(
      this.context.roomId,
      userId,
      displayMessage,
      this.openingAction
        ? { ...shop.openingMessageMeta, action: this.openingAction }
        : shop.openingMessageMeta,
    )
  }

  /**
   * When `eligibleShops` is omitted, use the full catalog. When provided empty, fall back to the
   * full catalog so older callers keep working; callers that need strict empty handling should
   * guard before calling.
   */
  private resolveAssignmentPool(
    eligibleShops?: readonly ShopCatalogEntry[],
  ): readonly ShopCatalogEntry[] {
    if (eligibleShops === undefined) {
      return this.shopCatalog
    }
    if (eligibleShops.length > 0) {
      return eligibleShops
    }
    return this.shopCatalog
  }

  private sampleOfferShortIds(
    shop: ShopCatalogEntry,
    count: number | "all",
  ): string[] {
    const candidates: WeightedCandidate[] = shop.availableItems.map((ai) => {
      const entry = this.catalogMap.get(ai.shortId)
      if (!entry) {
        throw new Error(`[${this.pluginName}] Shop ${shop.shopId} lists unknown item ${ai.shortId}`)
      }
      const r = resolveItemRarity(entry.definition)
      const w = this.rarityWeights[r] ?? this.rarityWeights.common
      return { shortId: ai.shortId, weight: w }
    })
    if (candidates.length === 0) {
      return []
    }
    // Full shelf, authored order — every traveler sees the same list (ADR 0267).
    if (count === "all") {
      return candidates.map((c) => c.shortId)
    }
    if (shop.distinctOffers) {
      return pickWeightedDistinctShortIds(candidates, count)
    }
    return pickWeightedShortIds(candidates, count)
  }

  private getShopById(shopId: string): ShopCatalogEntry | undefined {
    return this.shopCatalog.find((s) => s.shopId === shopId)
  }

  /**
   * Buy one unit of `shortId` for the initiator. Stock is per-offer `available` flag.
   */
  async purchase(
    initiator: PluginActionInitiator | undefined,
    offerId: number,
  ): Promise<ShopTransactionResult> {
    const userId = initiator?.userId
    if (!userId) {
      return { success: false, message: "You must be signed in to buy items." }
    }
    if (!(await this.isActive())) {
      return { success: false, message: "No shopping session is open right now." }
    }
    const session = await this.context.game.getActiveSession()
    if (!session) {
      return { success: false, message: "No active game session." }
    }
    const inst = await this.getInstance(userId)
    if (!inst) {
      return { success: false, message: "You don't have a shop assigned right now." }
    }
    const offer =
      inst.offers.find((o: ShopOffer) => o.offerId === offerId) ??
      (Number.isInteger(offerId) && offerId >= 0 && offerId < inst.offers.length
        ? inst.offers[offerId]
        : undefined)
    if (!offer) {
      return { success: false, message: "This item is not in your current shop." }
    }
    if (!offer.available) {
      return { success: false, message: `Sold out — no ${offer.name} remaining here.` }
    }
    const price = offer.price
    const shortId = offer.shortId
    const userState = await this.context.game.getUserState(userId)
    const currentCoins = userState?.attributes?.coin ?? 0
    if (currentCoins < price) {
      return {
        success: false,
        message: `You need ${price} coins (you have ${currentCoins}).`,
      }
    }
    await this.context.game.addScore(userId, "coin", -price, `${this.pluginName}:purchase`, {
      intent: "exact",
    })
    const awarded = await this.context.inventory.giveItem(
      userId,
      offer.definitionId ?? this.getDefinitionId(shortId),
      1,
      offer.condition ? { condition: offer.condition } : undefined,
      "purchase",
    )
    if (!awarded) {
      await this.context.game.addScore(userId, "coin", price, `${this.pluginName}:refund`, {
        intent: "exact",
      })
      const definition = offer.definitionId
        ? await this.context.inventory.getItemDefinition(offer.definitionId)
        : this.catalogMap.get(shortId)?.definition
      return {
        success: false,
        message: slotPoolFullMessage(resolveSlotPool(definition ?? undefined), `could not add ${offer.name}.`),
      }
    }
    if (offer.remaining && offer.remaining > 1) {
      offer.remaining -= 1
    } else {
      offer.available = false
      if (offer.remaining !== undefined) offer.remaining = 0
    }
    await this.persistInstance(userId, inst)
    return {
      success: true,
      message: `Bought ${offer.name} for ${price} coins.`,
    }
  }

  /**
   * Sell back from inventory when a shop instance is open for this user.
   */
  async sell(
    userId: string,
    item: InventoryItem,
    definition: ItemDefinition,
  ): Promise<ShopTransactionResult> {
    if (!(await this.isActive())) {
      return { success: false, message: "No shopping session is open right now." }
    }
    const inst = await this.getInstance(userId)
    if (!inst) {
      return { success: false, message: "You can only sell while your shop visit is open." }
    }
    const session = await this.context.game.getActiveSession()
    if (!session) {
      return { success: false, message: "No active game session." }
    }
    // A room shop built only from custom offers is not in the catalog. Its
    // instance records which offers are listed and the buyback rates.
    const shop = this.getShopById(inst.shopId)
    if (!shop && !inst.shopId.startsWith(ROOM_SHOP_ID_PREFIX)) {
      return { success: false, message: "Shop data is out of sync." }
    }
    const listed = shop
      ? isShopListedItem(shop, definition.shortId)
      : (inst.listedShortIds?.includes(definition.shortId) ?? false)
    const rate =
      (listed
        ? (shop?.listedBuybackRate ?? inst.listedBuybackRate)
        : (shop?.unlistedBuybackRate ?? inst.unlistedBuybackRate)) ?? 0
    const catalogCoin = this.catalogMap.get(definition.shortId)?.definition.coinValue
    let base = shop
      ? listed
        ? resolveShopItemPrice(shop, definition.shortId, this.catalogMap)
        : resolveUnlistedSellBasePrice(this.catalogMap, definition.shortId)
      : listed
        ? (inst.listedPriceOverrides?.[definition.shortId] ?? catalogCoin ?? definition.coinValue ?? 0)
        : (catalogCoin ?? definition.coinValue ?? 0)
    if (this.hooks?.adjustSellBase) {
      base = this.hooks.adjustSellBase(item, definition, base)
    }
    const economy = resolveEconomy(session.config?.economy)
    const scaledBase = scalePrice(base, economy.costScale, economy.priceRounding)
    const refund = Math.max(0, Math.floor(scaledBase * rate))
    const removed = await this.context.inventory.removeItem(userId, item.itemId, 1)
    if (!removed) {
      return { success: false, message: `Could not remove ${definition.name} from inventory.` }
    }
    if (refund > 0) {
      await this.context.game.addScore(userId, "coin", refund, `${this.pluginName}:sale`, {
        intent: "exact",
      })
    }
    return {
      success: true,
      message: `Sold ${definition.name} for ${refund} coins.`,
      refund,
    }
  }
}
