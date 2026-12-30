import { departEvent } from "../incidents"
import { endParkedStay } from "../stops"
import { absorb, type FlowHandler } from "./dispatch"

/**
 * DEPART_SITE: end the parked stay the way the park timer does (ADR 0253).
 * On an event, skip the rest of it (ADR 0295); whoever applied the outcome settles it.
 * A gas fund still holding this stop is left alone; authoring rejects that case.
 */
export const departSiteHandler: FlowHandler = (acc, event, ctx) => {
  if (event.type !== "DEPART_SITE") return acc
  if (event.by.kind === "event") return departEvent(acc, event.by.id)
  if (event.by.kind !== "site") return acc
  const siteId = event.by.id
  if (acc.next.sites[siteId]?.phase !== "parked") return acc
  if (acc.next.fund?.siteId === siteId && acc.next.fund.purpose === "gas") return acc
  // No park timer left: the stay is already ending (it closed the poll that sent this), or
  // whoever closed the challenge that outlasted it ends it next.
  if (!acc.next.blockers.some((b) => b.kind === "parked" && b.siteId === siteId)) return acc
  const left = endParkedStay(acc.next, ctx, siteId)
  if (!left) return acc
  return absorb(acc, left)
}
