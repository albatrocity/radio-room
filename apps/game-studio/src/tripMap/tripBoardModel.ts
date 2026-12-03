import {
  eventTrigger,
  MAIN_ROUTE_ID,
  MIN_SITE_SPACING_MILES,
  siteRoute,
  type TripEvent,
  type TripMap,
  type TripMapInput,
  type TripSite,
} from "@repo/road-trip-map"
import type { TrackRow, TripRouteDraft } from "./branchesDraft"
import type { TripEventDraft, TripSiteDraft } from "./tripMapDraft"

export type BoardMapLike = {
  sites: readonly (TripSite | TripSiteDraft)[]
  events?: readonly (TripEvent | TripEventDraft)[]
  routes?: readonly (NonNullable<TripMap["routes"]>[number] | TripRouteDraft)[]
}

export type BoardEntry<
  TSite = TripSiteDraft,
  TEvent = TripEventDraft,
  TRoute = TripRouteDraft,
> =
  | { kind: "site"; mile: number; site: TSite }
  | { kind: "event"; mile: number; event: TEvent }
  | { kind: "fork"; mile: number; route: TRoute }

/**
 * Sorted entries (sites, mile-events, and fork markers) on a single route lane.
 * Shared by the interactive roads board and the standalone HTML overview export.
 */
export function boardEntriesForLane<TMap extends TripMap | TripMapInput>(
  map: TMap,
  routeId: string,
): BoardEntry<
  TMap["sites"][number],
  NonNullable<TMap["events"]>[number],
  NonNullable<TMap["routes"]>[number]
>[] {
  type SiteT = TMap["sites"][number]
  type EventT = NonNullable<TMap["events"]>[number]
  type RouteT = NonNullable<TMap["routes"]>[number]

  const entries: BoardEntry<SiteT, EventT, RouteT>[] = [
    ...map.sites
      .filter((s) => siteRoute(s) === routeId)
      .map((site) => ({ kind: "site" as const, mile: site.mile, site })),
    ...(map.events ?? [])
      .filter((e) => eventTrigger(e) === "mile" && e.mile !== undefined && siteRoute(e) === routeId)
      .map((event) => ({ kind: "event" as const, mile: event.mile!, event })),
    ...(map.routes ?? [])
      .filter((r) => (r.from.route ?? MAIN_ROUTE_ID) === routeId)
      .map((route) => ({ kind: "fork" as const, mile: route.from.mile, route })),
  ]
  return entries.sort((a, b) => a.mile - b.mile)
}

/** Proportional vertical spacer height in pixels for a mile gap on the spine. */
export function segmentHeightPx(deltaMiles: number, mainLength: number): number {
  const safeMain = Math.max(1, mainLength)
  const pxPerMile = Math.max(6, Math.min(28, 900 / safeMain))
  return Math.round(Math.max(28, Math.min(420, Math.max(0, deltaMiles) * pxPerMile)))
}

/** Global mile coordinate where an alternate route rejoins its target, or null if it has its own destination. */
export function rejoinMileForRow(rows: readonly TrackRow[], row: TrackRow): number | null {
  if (row.route === MAIN_ROUTE_ID) return null
  if (!row.end || !("route" in row.end)) return null
  const end = row.end
  return (rows.find((r) => r.route === end.route)?.x ?? 0) + end.mile
}

function roundMile(mile: number): number {
  return Math.round(mile * 10) / 10
}

export type GapInsertInfo = {
  mile: number
  canInsertSite: boolean
  siteBlockedReason?: string
}

/**
 * Compute placement for inserting a site or event between two consecutive content cards
 * on `routeId`. Events always use the midpoint; sites require at least
 * `MIN_SITE_SPACING_MILES` (0.1 mi) from every existing site on that route.
 */
export function gapInsertInfo(
  map: BoardMapLike,
  routeId: string,
  prevMile: number,
  nextMile: number,
): GapInsertInfo {
  const low = Math.min(prevMile, nextMile)
  const high = Math.max(prevMile, nextMile)
  const midpoint = roundMile((low + high) / 2)

  const routeSites = map.sites.filter((s) => siteRoute(s) === routeId)
  const fitsAt = (candidate: number) =>
    routeSites.every((s) => Math.abs(s.mile - candidate) >= MIN_SITE_SPACING_MILES - 1e-9)

  if (fitsAt(midpoint)) {
    return { mile: midpoint, canInsertSite: true }
  }

  return {
    mile: midpoint,
    canInsertSite: false,
    siteBlockedReason: `Too close to an adjacent site (minimum ${MIN_SITE_SPACING_MILES} mi spacing).`,
  }
}

export type SiteSectionPresence = {
  arrivalNarrative: boolean
  departureNarrative: boolean
  onVisit: boolean
  onDepart: boolean
  lore: boolean
  look: boolean
  audio: boolean
  shop: boolean
  services: boolean
}

export function siteSectionPresence(
  site: TripSite | TripSiteDraft,
  opts?: { hasPendingArt?: boolean; hasPendingSounds?: boolean },
): SiteSectionPresence {
  const hasGas = Boolean(site.services?.gas)
  const hasMechanic = Boolean(site.services?.mechanic)
  const hasRecords = Boolean(site.services?.physicalMedia)
  return {
    arrivalNarrative: Boolean(site.narrative || (site.narrativeCases && site.narrativeCases.length > 0)),
    departureNarrative: Boolean(
      site.departNarrative || (site.departNarrativeCases && site.departNarrativeCases.length > 0),
    ),
    onVisit: Boolean(site.onVisit && site.onVisit.length > 0),
    onDepart: Boolean(site.onDepart && site.onDepart.length > 0),
    lore: Boolean(site.lore),
    look: Boolean(site.imageUrl || site.model?.url || opts?.hasPendingArt),
    audio: Boolean(
      (site.narrativeSounds && site.narrativeSounds.length > 0) || opts?.hasPendingSounds,
    ),
    shop: Boolean(site.shop || hasRecords),
    services: hasGas || hasMechanic,
  }
}

export type EventSectionPresence = {
  effect: boolean
  resolution: boolean
  beats: boolean
  outcomes: boolean
  clearedNarrative: boolean
}

export function eventSectionPresence(event: TripEvent | TripEventDraft): EventSectionPresence {
  return {
    effect: Boolean(event.effect),
    resolution: Boolean(event.resolution && event.resolution.length > 0),
    beats: Boolean(event.beats && event.beats.length > 0),
    outcomes: Boolean(event.outcomes && event.outcomes.length > 0),
    clearedNarrative: Boolean(event.clearedNarrative),
  }
}
