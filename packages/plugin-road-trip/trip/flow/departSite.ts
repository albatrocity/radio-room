import { endParkedStay } from "../stops"
import { absorb, type FlowHandler } from "./dispatch"

/**
 * DEPART_SITE: end the parked stay the way the park timer does (ADR 0253).
 * A gas fund still holding this stop is left alone; authoring rejects that case.
 */
export const departSiteHandler: FlowHandler = (acc, event, ctx) => {
  if (event.type !== "DEPART_SITE") return acc
  if (event.by.kind !== "site") return acc
  const siteId = event.by.id
  if (acc.next.sites[siteId]?.phase !== "parked") return acc
  if (acc.next.fund?.siteId === siteId && acc.next.fund.purpose === "gas") return acc
  const left = endParkedStay(acc.next, ctx, siteId)
  if (!left) return acc
  return absorb(acc, left)
}
