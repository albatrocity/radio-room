import { applyLiveCostScale, shopPriceScale } from "@repo/game-logic"
import {
  ITEM_SHOPS_PLUGIN_NAME,
  ITEM_SHOPS_SESSION_STORAGE_KEYS,
  type ShoppingSessionInstance,
} from "@repo/types"
import type { StudioRoom } from "./studioRoom"

/** Same key Item Shops uses for the open room-shop round (ADR 0214 / 0262). */
const ROOM_SHOP_SCOPE_KEY = "room-shop:scope"

export function isShoppingRoundActive(room: StudioRoom): boolean {
  const store = room.ensurePluginStore(ITEM_SHOPS_PLUGIN_NAME)
  return store.kv.get(ITEM_SHOPS_SESSION_STORAGE_KEYS.ACTIVE) === "true"
}

/** Absolute buy-price scale on the open room-shop round (ADR 0262). `0` is free. */
export function readRoomShopPriceScale(room: StudioRoom): number {
  const store = room.ensurePluginStore(ITEM_SHOPS_PLUGIN_NAME)
  const raw = store.kv.get(ROOM_SHOP_SCOPE_KEY)
  if (!raw) return 1
  try {
    const scope = JSON.parse(raw) as { priceScale?: number }
    return scope.priceScale ?? 1
  } catch {
    return 1
  }
}

/**
 * The caller's shop shelf with live pricing: session `costScale`, the shopper's
 * `shop:price` discount, and any room-shop round scale (ADR 0262).
 */
export function readShoppingInstance(
  room: StudioRoom,
  userId: string,
): ShoppingSessionInstance | null {
  const store = room.ensurePluginStore(ITEM_SHOPS_PLUGIN_NAME)
  const raw = store.hashes.get(ITEM_SHOPS_SESSION_STORAGE_KEYS.INSTANCES)?.get(userId)
  if (!raw) return null
  let parsed: ShoppingSessionInstance
  try {
    parsed = JSON.parse(raw) as ShoppingSessionInstance
  } catch {
    return null
  }
  const state = room.userStates.get(userId)
  return applyLiveCostScale(
    parsed,
    room.activeSession?.config?.economy,
    shopPriceScale(state?.modifiers, Date.now()) * readRoomShopPriceScale(room),
  )
}
