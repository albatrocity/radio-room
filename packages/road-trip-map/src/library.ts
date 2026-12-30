import type { SiteShop, StoryBeat, TripCharacter, TripMap, TripSite } from "./schema"
import { beatOutcomes, mapSites } from "./stops"
import { tripKeyIdForDefinition } from "./tripKeyItems"
import { isTripMapItemShortId } from "./tripMaps"
import { ROAD_TRIP_PLUGIN_NAME } from "./van"

/**
 * Sites and characters another trip can reuse (ADR 0296). An entry holds only
 * what belongs to the place or person: no ids, placement, or story, so it
 * means the same thing outside the map it came from.
 */

/** Everything else on a site is about one trip. A new schema field stays out until it's listed. */
const SITE_FIELDS = [
  "name",
  "icon",
  "description",
  "lore",
  "imageUrl",
  "model",
  "narrativeSounds",
  "shop",
  "services",
] as const satisfies readonly (keyof TripSite)[]

const CHARACTER_FIELDS = ["name", "icon", "imageUrl"] as const satisfies readonly (keyof TripCharacter)[]

export type LibraryCharacter = Pick<TripCharacter, (typeof CHARACTER_FIELDS)[number]>

export type LibrarySite = {
  site: Pick<TripSite, (typeof SITE_FIELDS)[number]>
  /** `isHome`: this site is their home. Otherwise they only speak here. */
  characters: (LibraryCharacter & { isHome: boolean })[]
  /** Offers left out because they depend on the source trip's keys, maps, or story. */
  droppedOffers: number
}

export type TripLibrary = { sites: LibrarySite[]; characters: LibraryCharacter[] }

/** The reusable sites and characters on a map. Copies, so callers can keep or change them. */
export function libraryFromMap(map: TripMap): TripLibrary {
  const characters = map.characters ?? []
  return {
    sites: mapSites(map).map((site) => librarySite(site, characters)),
    characters: characters.map((character) => pickDefined(character, CHARACTER_FIELDS)),
  }
}

function librarySite(source: TripSite, roster: readonly TripCharacter[]): LibrarySite {
  const site = pickDefined(source, SITE_FIELDS)
  const { shop, dropped } = portableShop(source)
  if (shop) site.shop = shop
  else delete site.shop

  const speakers = speakerIds(source.beats)
  const characters = roster.flatMap((character) => {
    const isHome = character.homeSiteId === source.id
    // Someone who lives elsewhere is only visiting; they belong with their own site.
    if (!isHome && (character.homeSiteId || !speakers.has(character.id))) return []
    return [{ ...pickDefined(character, CHARACTER_FIELDS), isHome }]
  })
  return { site, characters, droppedOffers: dropped }
}

function speakerIds(beats: readonly StoryBeat[] | undefined): Set<string> {
  const ids = new Set<string>()
  for (const { speaker } of beats ?? []) if (speaker) ids.add(speaker)
  for (const { outcome } of beatOutcomes(beats)) {
    if (outcome.kind !== "challenge") continue
    if (outcome.onSolve?.speaker) ids.add(outcome.onSolve.speaker)
    if (outcome.onExpire?.speaker) ids.add(outcome.onExpire.speaker)
  }
  return ids
}

/** The shop without trip-specific offers, or no shop when that leaves nothing to sell. */
function portableShop(site: TripSite): { shop?: SiteShop; dropped: number } {
  if (!site.shop) return { dropped: 0 }
  const { offers: authored = [], sample, ...rest } = structuredClone(site.shop)
  const offers = authored.filter((offer) => !offer.when && !isTripItem(offer.definitionId))
  const dropped = authored.length - offers.length
  if (offers.length === 0) {
    return site.services?.physicalMedia ? { shop: rest, dropped } : { dropped }
  }
  return {
    shop: {
      ...rest,
      offers,
      ...(sample ? { sample: { ...sample, count: Math.min(sample.count, offers.length) } } : {}),
    },
    dropped,
  }
}

/** One of the source trip's own key items or maps, which another trip doesn't define. */
function isTripItem(definitionId: string): boolean {
  if (tripKeyIdForDefinition(definitionId) !== undefined) return true
  const prefix = `${ROAD_TRIP_PLUGIN_NAME}:`
  return (
    definitionId.startsWith(prefix) && isTripMapItemShortId(definitionId.slice(prefix.length))
  )
}

function pickDefined<T extends object, K extends keyof T>(
  source: T,
  keys: readonly K[],
): Pick<T, K> {
  const out: Partial<Pick<T, K>> = {}
  for (const key of keys) {
    if (source[key] !== undefined) out[key] = structuredClone(source[key])
  }
  return out as Pick<T, K>
}
