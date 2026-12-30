import {
  GENERIC_SITE_PRESETS,
  EVENT_STARTERS,
  TRIP_MAP_SCHEMA_VERSION,
  SAMPLE_TRIP_MAP,
  TRIP_BOOKS,
  TRIP_GUIDE_ITEMS,
  VAN_CONSUMABLES,
  VAN_FUEL_ITEMS,
  VAN_PARTS,
  fuelPlan,
  gasCost,
  formatShare,
  eventCostEstimate,
  eventFromStarter,
  eventTrigger,
  levyRate,
  isOtherVersion,
  mapEvents,
  mapSites,
  sortStops,
  isDestination,
  linearize,
  MAIN_ROUTE_ID,
  parkPlan,
  parseTripMap,
  startView,
  roadTripItemId,
  routeMiles,
  SITE_SHOP_POOL_CAP,
  SITE_SHOP_SHELF_CAP,
  siteFromPreset,
  TRIP_MAP_DEFAULT_COIN_VALUE,
  TRIP_MAP_DEFAULT_ICON,
  TRIP_KEY_ITEM_DEFAULT_ICON,
  tripKeyItemDefinitionId,
  tripMapItemShortId,
  tripMapSchema,
  type IncidentCostLine,
  type ParseTripMapResult,
  type SiteShopRequest,
  type SitePreset,
  type TripMap,
  type TripMapInput,
  type TripSite,
} from "@repo/road-trip-map"
import {
  ITEM_CATALOG,
  pickKey,
  SHOP_CATALOG,
  validateRoomShopRequest,
} from "@repo/plugin-item-shops"
import { sampleComposableOffers } from "@repo/game-logic"
import {
  isPhysicalMediaDefinition,
  ITEM_SHOPS_PLUGIN_NAME,
  type ItemRarity,
  PHYSICAL_MEDIA_FORMAT_LABELS,
  type PhysicalMediaFormat,
  type PickableRecordSource,
} from "@repo/types"
import type { SiteShopSample } from "@repo/road-trip-map"

const DRAFT_STORAGE_KEY = "game-studio:trip-map-draft"
const OLD_DRAFT_STORAGE_KEY = "game-studio:trip-map-draft-old"

export type TripStopDraft = TripMapInput["stops"][number]
export type TripSiteDraft = Extract<TripStopDraft, { kind: "site" }>
export type TripEventDraft = Extract<TripStopDraft, { kind: "event" }>

/** `draft` with every site run through `change`; events keep their place in the list. */
export function changeSites(
  draft: TripMapInput,
  change: (site: TripSiteDraft) => TripSiteDraft,
): TripMapInput {
  return {
    ...draft,
    stops: draft.stops.map((stop) => (stop.kind === "site" ? change(stop) : stop)),
  }
}

/** Checkbox label for a format: "CDs", "Cassettes". */
export function formatCheckLabel(format: PhysicalMediaFormat): string {
  const label = PHYSICAL_MEDIA_FORMAT_LABELS[format]
  return label.charAt(0).toUpperCase() + label.slice(1)
}

/** The badge on a picked album; travelers never see where a record came from. */
export const PICK_SOURCE_LABEL: Record<PickableRecordSource, string> = {
  spotify: "Spotify",
  local: "Library",
}

export { pickKey }

/** studio-bridge base URL (`VITE_STUDIO_BRIDGE_URL`). */
export { studioBridgeUrl } from "../studio/studioMode"

export type ReadDraftResult = { ok: true; draft: TripMapInput } | { ok: false; error: string }

/** JSON as an editable draft. Only the current format opens (ADR 0295); lint judges the rest. */
export function readDraft(raw: unknown): ReadDraftResult {
  if (isOtherVersion(raw)) {
    return {
      ok: false,
      error: `This map is in an older format. The editor opens version ${TRIP_MAP_SCHEMA_VERSION}.`,
    }
  }
  const map = raw as Partial<TripMapInput> | null
  if (!map || typeof map !== "object" || !map.route || !Array.isArray(map.stops)) {
    return { ok: false, error: "That isn't a trip map." }
  }
  return { ok: true, draft: raw as TripMapInput }
}

/** The saved draft, or the sample. A draft in an older format is set aside, not opened. */
export function loadDraft(): TripMapInput {
  try {
    const text = localStorage.getItem(DRAFT_STORAGE_KEY)
    const raw: unknown = text ? JSON.parse(text) : null
    const read = readDraft(raw)
    if (read.ok) return read.draft
    if (text && isOtherVersion(raw)) {
      localStorage.setItem(OLD_DRAFT_STORAGE_KEY, text)
      localStorage.removeItem(DRAFT_STORAGE_KEY)
    }
  } catch {
    // Corrupt draft: start from the sample.
  }
  return structuredClone(SAMPLE_TRIP_MAP)
}

/** The JSON of a draft `loadDraft` set aside, until the designer dismisses it. */
export function oldDraft(): string | null {
  try {
    return localStorage.getItem(OLD_DRAFT_STORAGE_KEY)
  } catch {
    return null
  }
}

export function forgetOldDraft(): void {
  try {
    localStorage.removeItem(OLD_DRAFT_STORAGE_KEY)
  } catch {
    // Storage disabled: there was nothing to forget.
  }
}

export function saveDraft(draft: TripMapInput): void {
  try {
    localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(draft))
  } catch {
    // Storage full or disabled: the draft just isn't remembered.
  }
}

/** Offers on one site. A sampled pool uses the higher cap. */
export const OFFER_SHELF_CAP = SITE_SHOP_SHELF_CAP
export const OFFER_POOL_CAP = SITE_SHOP_POOL_CAP

export const TRIP_ROOM_TYPES = ["jukebox", "radio", "live"] as const
export type TripRoomType = (typeof TRIP_ROOM_TYPES)[number]
/** The editor's lint assumes a radio room until the designer picks another. */
export const DEFAULT_TRIP_ROOM_TYPE: TripRoomType = "radio"

export type OfferOption = {
  definitionId: string
  name: string
  icon: string
  description?: string
  coinValue: number
  plugin: "item-shops" | "road-trip"
  rarity: ItemRarity
  /** From `availableInRoomTypes`. Omitted when the item sells in every room type. */
  roomTypes?: TripRoomType[]
  /** Physical Media: the price is the rolled condition price, not `coinValue`. */
  decorated?: "condition"
  /**
   * Shop-level purchase effects that do not follow the item into a composed shop.
   * Sweetwater's sales-rep follow-up and the Green Room's end-of-round confiscation.
   */
  outsideShopNote?: string
}

/**
 * Shops whose `onBuy` changes the visit, not the item. Farmers Market's handler
 * is a no-op, so its produce is not listed.
 */
const OUTSIDE_HOME_SHOP: Record<string, string> = {
  sweetwater: "behaves differently outside Sweetwater",
  "green-room": "behaves differently outside Green Room",
}

function outsideShopNote(shortId: string): string | undefined {
  for (const shop of SHOP_CATALOG) {
    const note = OUTSIDE_HOME_SHOP[shop.shopId]
    if (!note) continue
    if (shop.availableItems.some((item) => item.shortId === shortId)) return note
  }
  return undefined
}

type OfferSourceItem = Omit<OfferOption, "plugin">

/** Catalogs the studio can sell. A future item-registering plugin is one entry. */
const ITEM_SOURCES: { plugin: OfferOption["plugin"]; items: OfferSourceItem[] }[] = [
  {
    plugin: "item-shops",
    items: ITEM_CATALOG.map((entry) => {
      const note = outsideShopNote(entry.definition.shortId)
      const roomTypes = entry.availableInRoomTypes
      return {
        definitionId: `${ITEM_SHOPS_PLUGIN_NAME}:${entry.definition.shortId}`,
        name: entry.definition.name,
        icon: entry.definition.icon ?? "package",
        ...(entry.definition.description ? { description: entry.definition.description } : {}),
        coinValue: entry.definition.coinValue ?? 0,
        rarity: entry.definition.rarity ?? "common",
        ...(roomTypes && roomTypes.length > 0 ? { roomTypes: [...roomTypes] } : {}),
        ...(isPhysicalMediaDefinition(entry.definition) ? { decorated: "condition" as const } : {}),
        ...(note ? { outsideShopNote: note } : {}),
      }
    }),
  },
  {
    plugin: "road-trip",
    items: [
      ...[...VAN_PARTS, ...VAN_CONSUMABLES, ...TRIP_GUIDE_ITEMS, ...VAN_FUEL_ITEMS].map((item) => ({
        definitionId: roadTripItemId(item.shortId),
        name: item.name,
        icon: item.emoji,
        description: item.description,
        coinValue: item.coinValue,
        rarity: "common" as const,
      })),
      ...TRIP_BOOKS.map((book) => ({
        definitionId: roadTripItemId(book.shortId),
        name: book.name,
        icon: book.emoji,
        description: book.description,
        coinValue: book.coinValue,
        rarity: book.rarity,
      })),
    ],
  },
]

export const OFFER_CATALOG: OfferOption[] = ITEM_SOURCES.flatMap((source) =>
  source.items.map((item) => ({ ...item, plugin: source.plugin })),
)

const OFFER_BY_ID = new Map(OFFER_CATALOG.map((option) => [option.definitionId, option]))

/** This draft's own maps as offers (ADR 0227), so a site can sell them. */
export function tripMapOffers(draft: Pick<TripMapInput, "maps">): OfferOption[] {
  return (draft.maps ?? []).map((item) => ({
    definitionId: roadTripItemId(tripMapItemShortId(item.id)),
    name: item.name,
    icon: item.icon ?? TRIP_MAP_DEFAULT_ICON,
    ...(item.description ? { description: item.description } : {}),
    coinValue: item.coinValue ?? TRIP_MAP_DEFAULT_COIN_VALUE,
    plugin: "road-trip",
    rarity: "common",
  }))
}

/** This draft's key items as offers (ADR 0230). A purchase moves the key into the van. */
export function tripKeyItemOffers(draft: Pick<TripMapInput, "keyItems">): OfferOption[] {
  return (draft.keyItems ?? []).map((item) => ({
    definitionId: tripKeyItemDefinitionId(item.id),
    name: item.name,
    icon: item.icon ?? TRIP_KEY_ITEM_DEFAULT_ICON,
    ...(item.description ? { description: item.description } : {}),
    coinValue: item.coinValue ?? 0,
    plugin: "road-trip",
    rarity: "common",
    outsideShopNote: "Buying it moves the key into the van.",
  }))
}

/** Every offer the editor can pick for this draft: the shared catalog, its maps, and its key items. */
export function offerCatalogFor(draft: Pick<TripMapInput, "maps" | "keyItems">): OfferOption[] {
  return [...OFFER_CATALOG, ...tripMapOffers(draft), ...tripKeyItemOffers(draft)]
}

/**
 * Names a seeded roll would put on one traveler's shelf. The whole pool when
 * `count` covers it. Uses the runtime's `sampleComposableOffers`, so the preview
 * dedupes (by `shortId`) and weights exactly like a live stop. Unknown ids are
 * skipped; sampling isn't gated by the editor's room type.
 */
export function previewOfferSample(
  offers: { definitionId: string }[],
  sample: { count: number; weights?: SiteShopSample["weights"] },
  random: () => number,
  catalog: OfferOption[] = OFFER_CATALOG,
): string[] {
  const byId =
    catalog === OFFER_CATALOG ? OFFER_BY_ID : new Map(catalog.map((o) => [o.definitionId, o]))
  const pool = offers.flatMap((offer) => {
    const option = byId.get(offer.definitionId)
    return option ? [{ ...option, shortId: shortIdOf(option.definitionId) }] : []
  })
  return sampleComposableOffers(pool, sample, random).map((option) => option.name)
}

/** `item-shops:vu-meter` → `vu-meter`. */
function shortIdOf(definitionId: string): string {
  return definitionId.slice(definitionId.indexOf(":") + 1)
}

const KNOWN_DEFINITION_IDS = new Set(OFFER_CATALOG.map((option) => option.definitionId))

function offerRoomWarnings(
  offers: { definitionId: string }[] | undefined,
  roomType: TripRoomType,
): string[] {
  if (!offers) return []
  const warnings: string[] = []
  for (const offer of offers) {
    const option = OFFER_BY_ID.get(offer.definitionId)
    if (!option?.roomTypes?.length || option.roomTypes.includes(roomType)) continue
    const where =
      option.roomTypes.length === 1 ? `${option.roomTypes[0]} only` : option.roomTypes.join(", ")
    warnings.push(`${option.name} isn't sold in a ${roomType} room (${where}); the van still stops`)
  }
  return warnings
}

/**
 * Item Shops' own check, plus a warning for an offer the chosen room type
 * doesn't sell. A record bin is never warned about here.
 */
export function validateCatalogShop(
  req: SiteShopRequest,
  roomType: TripRoomType = DEFAULT_TRIP_ROOM_TYPE,
  draftOffers: OfferOption[] = [],
) {
  const definitionIds =
    draftOffers.length > 0
      ? new Set([...KNOWN_DEFINITION_IDS, ...draftOffers.map((o) => o.definitionId)])
      : KNOWN_DEFINITION_IDS
  const result = validateRoomShopRequest(req, { definitionIds })
  if (!result.ok) return result
  const warnings = [...(result.warnings ?? []), ...offerRoomWarnings(req.offers, roomType)]
  return warnings.length > 0 ? { ok: true as const, warnings } : { ok: true as const }
}

export function parseDraft(
  draft: TripMapInput,
  departAt: number,
  roomType: TripRoomType = DEFAULT_TRIP_ROOM_TYPE,
): ParseTripMapResult {
  const draftOffers = [...tripMapOffers(draft), ...tripKeyItemOffers(draft)]
  return parseTripMap(draft, {
    validateShop: (req) => validateCatalogShop(req, roomType, draftOffers),
    departAt,
    assetBaseUrl: import.meta.env.VITE_ASSET_CDN_BASE_URL || undefined,
  })
}

/** Schema defaults applied, or null while the draft doesn't parse. */
export function resolvedMap(draft: TripMapInput): TripMap | null {
  const parsed = tripMapSchema.safeParse(draft)
  return parsed.success ? parsed.data : null
}

export function draftRouteMiles(draft: TripMapInput): number {
  return routeMiles({
    driveMinutes: draft.route.driveMinutes,
    baseMph: draft.route.baseMph ?? 55,
    tanksPerTrip: draft.route.tanksPerTrip ?? 1.6,
  })
}

function roundMile(mile: number): number {
  return Math.round(mile * 10) / 10
}

/** Keep the destination pinned to the end of the route after route edits. */
export function pinDestination(draft: TripMapInput): TripMapInput {
  const end = roundMile(draftRouteMiles(draft))
  return changeSites(draft, (site) => (isDestination(site) ? { ...site, mile: end } : site))
}

export function updateRoute(
  draft: TripMapInput,
  patch: Partial<TripMapInput["route"]>,
): TripMapInput {
  return pinDestination({ ...draft, route: { ...draft.route, ...patch } })
}

export type TripTuningDraft = NonNullable<TripMapInput["tuning"]>

export function updateTuning(draft: TripMapInput, patch: Partial<TripTuningDraft>): TripMapInput {
  return { ...draft, tuning: { ...draft.tuning, ...patch } }
}

export function updateFunds(
  draft: TripMapInput,
  patch: Partial<NonNullable<TripTuningDraft["funds"]>>,
): TripMapInput {
  return updateTuning(draft, { funds: { ...draft.tuning?.funds, ...patch } })
}

export function updateVanPlayback(
  draft: TripMapInput,
  patch: Partial<NonNullable<TripTuningDraft["vanPlayback"]>>,
): TripMapInput {
  return updateTuning(draft, { vanPlayback: { ...draft.tuning?.vanPlayback, ...patch } })
}

export function updateSite(
  draft: TripMapInput,
  siteId: string,
  patch: Partial<TripSiteDraft>,
): TripMapInput {
  return changeSites(draft, (site) => (site.id === siteId ? { ...site, ...patch } : site))
}

/** A route's length in miles: the main road's, or an alternate's drive minutes at base speed (ADR 0222). */
export function routeLengthOf(draft: TripMapInput, routeId: string | undefined): number {
  const route = routeId ? draft.routes?.find((r) => r.id === routeId) : undefined
  return route ? ((draft.route.baseMph ?? 55) * route.driveMinutes) / 60 : draftRouteMiles(draft)
}

/** Move a pin along its own route (miles are local to the route). */
export function moveSite(draft: TripMapInput, siteId: string, mile: number): TripMapInput {
  const site = mapSites(draft).find((s) => s.id === siteId)
  if (!site || isDestination(site)) return draft
  const end = routeLengthOf(draft, site.route)
  return updateSite(draft, siteId, { mile: roundMile(Math.min(Math.max(0.1, mile), end - 0.1)) })
}

export function removeSite(draft: TripMapInput, siteId: string): TripMapInput {
  return { ...draft, stops: draft.stops.filter((s) => s.id !== siteId) }
}

const SITE_SLUG = /^[a-z0-9][a-z0-9-]*$/

/** Lowercase letters, digits, and dashes, matching `siteIdSchema`. */
export function siteSlugFromName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64)
}

/** Sites and events share one id space (ADR 0295). */
function uniqueStopId(draft: TripMapInput, base: string): string {
  const slug = siteSlugFromName(base) || "stop"
  const taken = new Set(draft.stops.map((s) => s.id))
  if (!taken.has(slug)) return slug
  for (let n = 2; ; n++) if (!taken.has(`${slug}-${n}`)) return `${slug}-${n}`
}

/** Mile in the widest gap, so a new stop doesn't land on an existing pin. */
function mileInWidestGap(draft: TripMapInput): number {
  const end = draftRouteMiles(draft)
  const stops = [0, ...mapSites(draft).map((s) => s.mile).sort((a, b) => a - b), end]
  let best = { gap: -1, at: end / 2 }
  for (let i = 1; i < stops.length; i++) {
    const gap = stops[i]! - stops[i - 1]!
    if (gap > best.gap) best = { gap, at: (stops[i]! + stops[i - 1]!) / 2 }
  }
  return roundMile(Math.min(Math.max(0.1, best.at), Math.max(0.1, end - 0.1)))
}

export type InsertPlacement = {
  mile?: number
  route?: string
  /** Put the new site or event in this layer (ADR 0222): inert until it unlocks. */
  layer?: string
}

/** `{ layer }` when the placement names one, for spreading into a new site or event. */
function layerOf(placement: InsertPlacement | undefined): { layer?: string } {
  return placement?.layer ? { layer: placement.layer } : {}
}

function normalizeRoute(route: string | undefined): string | undefined {
  return route && route !== MAIN_ROUTE_ID ? route : undefined
}

/** Add a site copied from another map (ADR 0296), in the widest gap or at `placement`. */
export function addSiteCopy(
  draft: TripMapInput,
  copy: Omit<TripSiteDraft, "kind" | "id" | "mile" | "route" | "layer">,
  placement?: InsertPlacement,
): { draft: TripMapInput; siteId: string } {
  const route = normalizeRoute(placement?.route)
  const end = routeLengthOf(draft, route)
  const id = uniqueStopId(draft, copy.name)
  const site: TripSiteDraft = {
    ...structuredClone(copy),
    kind: "site",
    id,
    mile:
      placement?.mile !== undefined
        ? roundMile(Math.min(Math.max(0, placement.mile), end))
        : mileInWidestGap(draft),
    ...(route ? { route } : {}),
    ...layerOf(placement),
  }
  return { draft: { ...draft, stops: [...draft.stops, site] }, siteId: id }
}

/** Add a library preset: destinations go at the end, other sites in the widest gap (or at `placement`). */
export function addSiteFromPreset(
  draft: TripMapInput,
  preset: SitePreset,
  placement?: InsertPlacement,
): { draft: TripMapInput; siteId: string } {
  const route = normalizeRoute(placement?.route)
  const end = routeLengthOf(draft, route)
  const id = uniqueStopId(draft, preset.site.name)
  const mile = isDestination(preset.site)
    ? roundMile(end)
    : placement?.mile !== undefined
      ? roundMile(Math.min(Math.max(0, placement.mile), end))
      : mileInWidestGap(draft)
  const base = siteFromPreset(preset, id, mile) as TripSiteDraft
  const site: TripSiteDraft = {
    ...base,
    ...(route ? { route } : {}),
    ...(isDestination(preset.site) ? {} : layerOf(placement)),
  }
  return { draft: { ...draft, stops: [...draft.stops, site] }, siteId: id }
}

export type AddBlankSiteResult =
  | { ok: true; draft: TripMapInput; siteId: string }
  | { ok: false; error: string }

/**
 * A site with no preset: the designer supplies the name and slug.
 * Description and icon are placeholders the inspector can replace.
 */
export function addBlankSite(
  draft: TripMapInput,
  input: { name: string; slug: string },
  placement?: InsertPlacement,
): AddBlankSiteResult {
  const name = input.name.trim()
  const slug = input.slug.trim()
  if (!name || name.length > 60)
    return { ok: false, error: "Name is required (60 characters max)." }
  if (slug.length > 64 || !SITE_SLUG.test(slug)) {
    return { ok: false, error: "Slug is lowercase letters, digits, and dashes." }
  }
  if (draft.stops.some((stop) => stop.id === slug)) {
    return { ok: false, error: "A site or event already uses that slug." }
  }
  const route = normalizeRoute(placement?.route)
  const end = routeLengthOf(draft, route)
  const mile =
    placement?.mile !== undefined
      ? roundMile(Math.min(Math.max(0, placement.mile), end))
      : mileInWidestGap(draft)
  const site: TripSiteDraft = {
    kind: "site",
    id: slug,
    name,
    description: "A stop along the route.",
    icon: "📍",
    mile,
    ...(route ? { route } : {}),
    ...layerOf(placement),
  }
  return { ok: true, draft: { ...draft, stops: [...draft.stops, site] }, siteId: slug }
}

export type TripProjection = {
  routeMiles: number
  driveMinutes: number
  /** Every optional stop skipped. */
  fastestMinutes: number
  /** Every skip poll resolves to its default. */
  defaultMinutes: number
  /** Every optional stop taken. */
  slowestMinutes: number
  /** Deadline minus planned departure, when a deadline is set. */
  deadlineMinutes: number | null
}

export type FuelProjectionStop = {
  siteId: string
  name: string
  icon: string
  mile: number
  /** 0–1 share of a tank on arrival. */
  arrivalPct: number
  stops: boolean
  gallons: number
  /** Coins at the chosen `costScale`. */
  cost: number
}

export type FuelProjection = {
  points: { mile: number; gallons: number }[]
  tankGallons: number
  lowPct: number
  stops: FuelProjectionStop[]
  totalCost: number
  lowAtMile: number | null
  emptyAtMile: number | null
}

/**
 * No-vote fuel curve and gas bill (`fuelPlan`), with costs scaled for a preview
 * economy. Runs on the main road with nothing unlocked (ADR 0222); the Flow
 * panel covers every other path.
 */
export function projectFuel(source: TripMap, costScale: number): FuelProjection {
  const map = linearize(source, startView()).map
  const plan = fuelPlan(map)
  const byId = new Map(mapSites(map).map((s) => [s.id, s]))
  const stops = plan.gasStops.map((stop) => {
    const site = byId.get(stop.siteId)!
    return {
      siteId: stop.siteId,
      name: site.name,
      icon: site.icon,
      mile: stop.mile,
      arrivalPct: plan.tankGallons > 0 ? stop.gallonsOnArrival / plan.tankGallons : 0,
      stops: stop.stops,
      gallons: stop.gallons,
      cost: stop.stops ? gasCost(stop.gallons, site.services!.gas!.pricePerGallon, costScale) : 0,
    }
  })
  return {
    points: plan.points,
    tankGallons: plan.tankGallons,
    lowPct: map.tuning.lowFuelPct,
    stops,
    totalCost: stops.reduce((sum, s) => sum + s.cost, 0),
    lowAtMile: plan.lowAtMile,
    emptyAtMile: plan.emptyAtMile,
  }
}

/** Whether the map already replaces Out of Gas; a map holds one fuel event. */
export function hasFuelEvent(draft: TripMapInput): boolean {
  return mapEvents(draft).some((e) => eventTrigger(e) === "fuel")
}

/** What `+ Add event` offers (ADR 0295), in catalog order. */
export const EVENT_STARTER_BUTTONS = EVENT_STARTERS.map(({ id, label, help, event }) => ({
  id,
  label,
  help,
  icon: event.icon,
  fuel: eventTrigger(event) === "fuel",
}))

/** Stamp a starter: mile events land mid-route (or at `placement`), the fuel event has no mile. */
export function addEventFromStarter(
  draft: TripMapInput,
  starterId: string,
  placement?: InsertPlacement,
): { draft: TripMapInput; eventId: string } {
  const starter = EVENT_STARTERS.find((s) => s.id === starterId) ?? EVENT_STARTERS[0]!
  const id = uniqueStopId(draft, starter.id)
  const route = normalizeRoute(placement?.route)
  const end = routeLengthOf(draft, route)
  const mile =
    placement?.mile !== undefined
      ? roundMile(Math.min(Math.max(0, placement.mile), end))
      : roundMile(draftRouteMiles(draft) / 2)
  const base = eventFromStarter(starter, id, mile)
  const mileEvent = eventTrigger(base) === "mile"
  const event: TripEventDraft = {
    ...base,
    ...(route && mileEvent ? { route } : {}),
    ...(mileEvent ? layerOf(placement) : {}),
  }
  return { draft: { ...draft, stops: [...draft.stops, event] }, eventId: id }
}

/** `undefined` in `patch` clears that field. */
export function updateEvent(
  draft: TripMapInput,
  eventId: string,
  patch: Partial<TripEventDraft>,
): TripMapInput {
  return {
    ...draft,
    stops: draft.stops.map((e) => {
      if (e.kind !== "event" || e.id !== eventId) return e
      const next: Record<string, unknown> = { ...e, ...patch }
      for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key]
      return next as TripEventDraft
    }),
  }
}

export function moveEvent(draft: TripMapInput, eventId: string, mile: number): TripMapInput {
  const event = mapEvents(draft).find((e) => e.id === eventId)
  const end = routeLengthOf(draft, event?.route)
  return updateEvent(draft, eventId, { mile: roundMile(Math.min(Math.max(0, mile), end)) })
}

export function removeEvent(draft: TripMapInput, eventId: string): TripMapInput {
  return { ...draft, stops: draft.stops.filter((e) => e.id !== eventId) }
}

export type EventEstimate = {
  lines: IncidentCostLine[]
  total: number
}

/**
 * What an event would charge at the preview economy (no parts). A fuel event
 * is priced where the no-vote plan runs dry, or at the end of the route.
 */
export function estimateEvent(
  source: TripMap,
  eventId: string,
  costScale: number,
): EventEstimate | null {
  // Laid along the event's own route (ADR 0222), with every layer live.
  const route = mapEvents(source).find((e) => e.id === eventId)?.route
  const map = linearize(source, {
    ...startView(),
    layersActive: new Set((source.layers ?? []).map((l) => l.id)),
    junctionDecisions: route && route !== MAIN_ROUTE_ID ? { [route]: "take" } : {},
  }).map
  const event = mapEvents(map).find((e) => e.id === eventId)
  if (!event) return null
  const mile =
    eventTrigger(event) === "fuel"
      ? (fuelPlan(map).emptyAtMile ?? routeMiles(map.route))
      : (event.mile ?? 0)
  const lines = eventCostEstimate(map, event, mile, costScale)
  return { lines, total: lines.reduce((sum, l) => sum + l.cost, 0) }
}

/**
 * Default "room wallets" estimate for cost previews: 12 travelers × 500 coins.
 * A guess by design; the designer tunes it to the room they expect.
 */
export const DEFAULT_PREVIEW_WALLETS = 12 * 500

/**
 * How a cost lands under the automatic levy (D16): the same share of every
 * wallet, as players see it in their notice ("≈ 5.8% of wallets").
 */
export function walletShareLabel(cost: number, walletsTotal: number): string {
  const rate = levyRate(cost, walletsTotal)
  if (rate >= 1) return "empties every wallet; the room can't cover it"
  return `≈ ${formatShare(rate)} of wallets`
}

/** The whole trip's costs against the room's wallets, ignoring what travelers earn on the way. */
export function tripShareLabel(totalCost: number, walletsTotal: number): string {
  const rate = levyRate(totalCost, walletsTotal)
  if (rate >= 1) return "more than the room holds, before earnings"
  return `≈ ${formatShare(rate)} of wallets over the trip, before earnings`
}

/**
 * Clock time the van reaches each site if it takes that site's road and poll
 * defaults hold. Parking at earlier stops counts; this stop's own parking, and
 * event delays, do not.
 */
export function siteArrivalEstimates(source: TripMap, departAt: number): Map<string, number> {
  const paths = new Map<string, TripMap>()
  const arrivals = new Map<string, number>()
  for (const site of mapSites(source)) {
    const path = pathReaching(source, site, paths)
    const placed = mapSites(path).find((s) => s.id === site.id)
    if (!placed) continue
    arrivals.set(site.id, clockAt(path, placed.mile, departAt))
  }
  return arrivals
}

/**
 * When each event starts, on the same terms as {@link siteArrivalEstimates}.
 * A fuel event maps to `null` when the tank never runs dry on its road.
 */
export function eventArrivalEstimates(
  source: TripMap,
  departAt: number,
): Map<string, number | null> {
  const paths = new Map<string, TripMap>()
  const arrivals = new Map<string, number | null>()
  for (const event of mapEvents(source)) {
    const path = pathReaching(source, event, paths)
    if (eventTrigger(event) === "fuel") {
      const dry = fuelPlan(path).emptyAtMile
      arrivals.set(event.id, dry === null ? null : clockAt(path, dry, departAt))
      continue
    }
    const placed = mapEvents(path).find((e) => e.id === event.id)
    if (placed?.mile === undefined) continue
    arrivals.set(event.id, clockAt(path, placed.mile, departAt))
  }
  return arrivals
}

function clockAt(path: TripMap, mile: number, departAt: number): number {
  const earlier = mapSites(path).filter((s) => s.mile < mile - 1e-9)
  const parkMs = earlier.length === 0 ? 0 : parkPlan({ ...path, stops: earlier }).expectedMs
  const driveMs = (mile / path.route.baseMph) * 3_600_000
  return Math.round((departAt + driveMs + parkMs) / 60_000) * 60_000
}

function pathReaching(
  source: TripMap,
  item: { route?: string; layer?: string },
  paths: Map<string, TripMap>,
): TripMap {
  const key = `${item.route ?? MAIN_ROUTE_ID}|${item.layer ?? ""}`
  const cached = paths.get(key)
  if (cached) return cached
  const path = linearize(source, viewReaching(source, item)).map
  paths.set(key, path)
  return path
}

/** A site's arrival as a clock time, matching the planned-departure field. */
export function arrivalClock(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
}

/** The path that reaches a site: its road taken, its layer unlocked. */
function viewReaching(map: TripMap, item: { route?: string; layer?: string }) {
  const layersActive = new Set<string>()
  if (item.layer) layersActive.add(item.layer)
  const junctionDecisions: Record<string, "take"> = {}
  const seen = new Set<string>()
  let routeId = item.route
  while (routeId && routeId !== MAIN_ROUTE_ID && !seen.has(routeId)) {
    seen.add(routeId)
    const route = map.routes?.find((r) => r.id === routeId)
    if (!route) break
    junctionDecisions[route.id] = "take"
    if (route.layer) layersActive.add(route.layer)
    routeId = route.from.route
  }
  return { ...startView(), layersActive, junctionDecisions }
}

/** ETA range at base speed from park times (`parkPlan`) on the main road; incident delays aren't forecast. */
export function projectTrip(source: TripMap, departAt: number): TripProjection {
  const map = linearize(source, startView()).map
  const plan = parkPlan(map)
  const drive = map.route.driveMinutes
  const deadline = map.route.deadlineAt ? Date.parse(map.route.deadlineAt) : NaN
  return {
    routeMiles: routeMiles(map.route),
    driveMinutes: drive,
    fastestMinutes: drive + plan.mandatoryMs / 60_000,
    defaultMinutes: drive + plan.expectedMs / 60_000,
    slowestMinutes: drive + plan.maxMs / 60_000,
    deadlineMinutes: Number.isFinite(deadline) ? Math.round((deadline - departAt) / 60_000) : null,
  }
}

export function siteById(map: TripMap | null, id: string | null): TripSite | undefined {
  return id ? (map ? mapSites(map).find((s) => s.id === id) : undefined) : undefined
}

/** The map as saved: stops in road order, so the file reads like the trip (ADR 0295). */
export function mapJson(draft: TripMapInput): string {
  const stops = sortStops(draft as TripMap)
  return `${JSON.stringify({ ...draft, stops }, null, 2)}\n`
}
