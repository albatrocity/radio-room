import { siteShopTitle } from "@repo/road-trip-map"
import { findSite, siteShopScopeId, withSite } from "../helpers"
import type { FlowAcc, FlowHandler } from "./dispatch"

/**
 * ADJUST_PRICE: multiply the parked site's shop buy-price scale for the rest
 * of the stay (ADR 0262). Off a parked shop this is a no-op.
 */
export const adjustPriceHandler: FlowHandler = (acc, event, ctx) => {
  if (event.type !== "ADJUST_PRICE") return acc
  const parked = Object.entries(acc.next.sites).find(([, runtime]) => runtime.phase === "parked")
  if (!parked) return acc
  const [siteId, runtime] = parked
  const site = findSite(ctx.map, siteId)
  const expectedScope = siteShopScopeId(acc.next.tripId, siteId)
  if (!site || acc.next.shopScopeId !== expectedScope) return acc

  const priceScale = (runtime.shopPriceScale ?? 1) * ((100 + event.percent) / 100)
  const next: FlowAcc = {
    ...acc,
    next: withSite(acc.next, siteId, { shopPriceScale: priceScale }),
    effects: [
      ...acc.effects,
      {
        type: "adjust-price",
        siteId,
        scopeId: expectedScope,
        priceScale,
        percent: event.percent,
        title: siteShopTitle(site),
      },
    ],
  }
  return next
}
