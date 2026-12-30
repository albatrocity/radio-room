import {
  MAIN_ROUTE_ID,
  linearize,
  roadTripItemId,
  startView,
  tripKeyItemDefinitionId,
  tripMapItemShortId,
  type PathMap,
  type TripMap,
  type TripMapInput,
  type TripOutcome,
} from "@repo/road-trip-map"
import { changeSites, draftRouteMiles, pinDestination, routeLengthOf } from "./tripMapDraft"

export { routeLengthOf }

/**
 * Draft edits for trip branches (ADR 0222): alternate routes, layers, and the
 * outcomes that tie them together. Pure, like `tripMapDraft`.
 */

export type TripRouteDraft = NonNullable<TripMapInput["routes"]>[number]
export type TripLayerDraft = NonNullable<TripMapInput["layers"]>[number]

function roundMile(mile: number): number {
  return Math.round(mile * 10) / 10
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(min, value), max)
}

export function altRouteOf(draft: Pick<TripMapInput, "routes">, id: string): TripRouteDraft | undefined {
  return draft.routes?.find((route) => route.id === id)
}

export function routeLabel(draft: Pick<TripMapInput, "routes">, routeId: string | undefined): string {
  if (!routeId || routeId === MAIN_ROUTE_ID) return "Main road"
  const route = altRouteOf(draft, routeId)
  return route ? `${route.icon ?? "🛣️"} ${route.name}` : routeId
}

/** Select options for a route field: the main road, then alternates in authored order. */
export function routeOptions(draft: Pick<TripMapInput, "routes">): { id: string; label: string }[] {
  return [
    { id: MAIN_ROUTE_ID, label: "Main road" },
    ...(draft.routes ?? []).map((route) => ({ id: route.id, label: routeLabel(draft, route.id) })),
  ]
}

function uniqueId(taken: Iterable<string>, base: string): string {
  const used = new Set(taken)
  if (!used.has(base)) return base
  for (let n = 2; ; n++) if (!used.has(`${base}-${n}`)) return `${base}-${n}`
}

/** A shortcut off the main road: forks a third of the way, rejoins 8 miles on, 5 minutes long. */
export function addAltRoute(
  draft: TripMapInput,
  forkAt?: number,
): { draft: TripMapInput; routeId: string } {
  const main = draftRouteMiles(draft)
  const id = uniqueId([MAIN_ROUTE_ID, ...(draft.routes ?? []).map((r) => r.id)], "shortcut")
  const fork = roundMile(forkAt !== undefined ? Math.min(Math.max(0, forkAt), main) : main / 3)
  const route: TripRouteDraft = {
    id,
    name: "Shortcut",
    icon: "🛣️",
    driveMinutes: 5,
    from: { mile: fork },
    end: { kind: "rejoin", mile: roundMile(Math.min(main - 0.1, fork + 8)) },
    entry: { kind: "vote", default: "stay" },
  }
  return { draft: { ...draft, routes: [...(draft.routes ?? []), route] }, routeId: id }
}

/** `undefined` in `patch` clears that field. Destinations on the route stay pinned to its end. */
export function updateAltRoute(
  draft: TripMapInput,
  routeId: string,
  patch: Partial<TripRouteDraft>,
): TripMapInput {
  const routes = (draft.routes ?? []).map((route) => {
    if (route.id !== routeId) return route
    const next: Record<string, unknown> = { ...route, ...patch }
    for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key]
    return next as TripRouteDraft
  })
  return pinRouteDestinations({ ...draft, routes })
}

function withoutOutcomes(
  outcomes: TripOutcome[] | undefined,
  drop: (outcome: TripOutcome) => boolean,
): TripOutcome[] | undefined {
  const kept = (outcomes ?? [])
    .filter((outcome) => !drop(outcome))
    .map((outcome): TripOutcome => {
      if (outcome.kind === "poll") {
        return { ...outcome, options: outcome.options.map((option) => stripNested(option, drop)) }
      }
      if (outcome.kind !== "challenge") return outcome
      return {
        ...outcome,
        ...(outcome.onSolve ? { onSolve: stripNested(outcome.onSolve, drop) } : {}),
        ...(outcome.onExpire ? { onExpire: stripNested(outcome.onExpire, drop) } : {}),
      }
    })
  return kept.length > 0 ? kept : undefined
}

/** An option's or result's outcomes, filtered; the rest of it untouched. */
function stripNested<T extends { outcomes?: TripOutcome[] }>(
  holder: T,
  drop: (outcome: TripOutcome) => boolean,
): T {
  if (!holder.outcomes) return holder
  const { outcomes, ...rest } = holder
  const kept = withoutOutcomes(outcomes, drop)
  return { ...rest, ...(kept ? { outcomes: kept } : {}) } as T
}

function stripBeatOutcomes<B extends { outcomes?: unknown }>(
  beats: B[] | undefined,
  drop: (outcome: TripOutcome) => boolean,
): B[] | undefined {
  if (!beats) return undefined
  const next = beats.map((beat) => {
    if (!beat.outcomes) return beat
    const { outcomes, ...rest } = beat
    const kept = withoutOutcomes(outcomes as TripOutcome[] | undefined, drop)
    return { ...rest, ...(kept ? { outcomes: kept } : {}) } as B
  })
  return next.length > 0 ? next : undefined
}

/** Strip outcomes everywhere they're authored: story beats, poll options, and challenge results. */
function mapOutcomes(draft: TripMapInput, drop: (outcome: TripOutcome) => boolean): TripMapInput {
  return {
    ...draft,
    stops: draft.stops.map((stop) =>
      stop.beats?.some((b) => b.outcomes?.length)
        ? { ...stop, beats: stripBeatOutcomes(stop.beats, drop) }
        : stop,
    ),
  }
}

/** Remove a route, its content, routes forking off it, and diverts to it. */
export function removeAltRoute(draft: TripMapInput, routeId: string): TripMapInput {
  const doomed = new Set([routeId])
  // Routes that fork off or rejoin a removed route go too.
  for (let changed = true; changed; ) {
    changed = false
    for (const route of draft.routes ?? []) {
      if (doomed.has(route.id)) continue
      const parent = route.from.route ?? MAIN_ROUTE_ID
      const target = route.end.kind === "rejoin" ? (route.end.route ?? parent) : undefined
      if (doomed.has(parent) || (target && doomed.has(target))) {
        doomed.add(route.id)
        changed = true
      }
    }
  }
  const routes = (draft.routes ?? []).filter((route) => !doomed.has(route.id))
  const pruned = mapOutcomes(
    {
      ...draft,
      stops: draft.stops.filter((stop) => !stop.route || !doomed.has(stop.route)),
    },
    (outcome) => outcome.kind === "divert" && doomed.has(outcome.route),
  )
  const { routes: _drop, ...rest } = pruned
  return routes.length > 0 ? { ...rest, routes } : rest
}

/** Drag a fork along its parent route. */
export function moveRouteFork(draft: TripMapInput, routeId: string, mile: number): TripMapInput {
  const route = altRouteOf(draft, routeId)
  if (!route) return draft
  const parentLength = routeLengthOf(draft, route.from.route)
  return updateAltRoute(draft, routeId, {
    from: { ...route.from, mile: roundMile(clamp(mile, 0, parentLength - 0.1)) },
  })
}

/** Drag a rejoin along its target route. */
export function moveRouteEnd(draft: TripMapInput, routeId: string, mile: number): TripMapInput {
  const route = altRouteOf(draft, routeId)
  if (!route || route.end.kind !== "rejoin") return draft
  const target = route.end.route ?? route.from.route
  const length = routeLengthOf(draft, target)
  return updateAltRoute(draft, routeId, {
    end: { ...route.end, mile: roundMile(clamp(mile, 0, length - 0.1)) },
  })
}

/** Destinations on an alternate route stay at its end, like the main road's. */
export function pinRouteDestinations(draft: TripMapInput): TripMapInput {
  const pinned = pinDestination(draft)
  return changeSites(pinned, (site) =>
    site.role === "destination" && site.route && site.route !== MAIN_ROUTE_ID
      ? { ...site, mile: roundMile(routeLengthOf(pinned, site.route)) }
      : site,
  )
}

export function addLayer(draft: TripMapInput): { draft: TripMapInput; layerId: string } {
  const id = uniqueId(
    (draft.layers ?? []).map((l) => l.id),
    "local-tips",
  )
  const layer: TripLayerDraft = { id, name: "Local tips", icon: "🗺️" }
  return { draft: { ...draft, layers: [...(draft.layers ?? []), layer] }, layerId: id }
}

export function updateLayer(
  draft: TripMapInput,
  layerId: string,
  patch: Partial<TripLayerDraft>,
): TripMapInput {
  return {
    ...draft,
    layers: (draft.layers ?? []).map((layer) => {
      if (layer.id !== layerId) return layer
      const next: Record<string, unknown> = { ...layer, ...patch }
      for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key]
      return next as TripLayerDraft
    }),
  }
}

/** Remove a layer: its content stays (on the road for everyone), its unlocks and locks go. */
export function removeLayer(draft: TripMapInput, layerId: string): TripMapInput {
  const clear = <T extends { layer?: string }>(item: T): T => {
    if (item.layer !== layerId) return item
    const { layer: _drop, ...rest } = item
    return rest as T
  }
  const pruned = mapOutcomes(
    {
      ...draft,
      stops: draft.stops.map(clear),
      ...(draft.routes ? { routes: draft.routes.map(clear) } : {}),
    },
    (outcome) =>
      (outcome.kind === "unlock" || outcome.kind === "lock") && outcome.layer === layerId,
  )
  const layers = (draft.layers ?? []).filter((layer) => layer.id !== layerId)
  const { layers: _drop, ...rest } = pruned
  return layers.length > 0 ? { ...rest, layers } : rest
}

export type TripMapItemDraft = NonNullable<TripMapInput["maps"]>[number]

/** A map the trip can sell (ADR 0227). Layers opt into it from their inspector. */
export function addTripMap(draft: TripMapInput): { draft: TripMapInput; mapId: string } {
  const id = uniqueId(
    (draft.maps ?? []).map((m) => m.id),
    "local-map",
  )
  const item: TripMapItemDraft = { id, name: "Local map", icon: "🗺️", coinValue: 25 }
  return { draft: { ...draft, maps: [...(draft.maps ?? []), item] }, mapId: id }
}

export function updateTripMap(
  draft: TripMapInput,
  mapId: string,
  patch: Partial<TripMapItemDraft>,
): TripMapInput {
  return {
    ...draft,
    maps: (draft.maps ?? []).map((item) => {
      if (item.id !== mapId) return item
      const next: Record<string, unknown> = { ...item, ...patch }
      for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key]
      return next as TripMapItemDraft
    }),
  }
}

/** Every site stops selling `definitionId`. */
function withoutOffer(draft: TripMapInput, definitionId: string): TripMapInput {
  return changeSites(draft, (site) => {
    const offers = site.shop?.offers
    if (!offers?.some((offer) => offer.definitionId === definitionId)) return site
    return {
      ...site,
      shop: { ...site.shop, offers: offers.filter((offer) => offer.definitionId !== definitionId) },
    }
  })
}

/** Remove a map: layers stop opting into it and sites stop selling it. */
export function removeTripMap(draft: TripMapInput, mapId: string): TripMapInput {
  const definitionId = roadTripItemId(tripMapItemShortId(mapId))
  const maps = (draft.maps ?? []).filter((item) => item.id !== mapId)
  const layers = draft.layers?.map((layer) => {
    if (!layer.maps?.includes(mapId)) return layer
    const rest = layer.maps.filter((id) => id !== mapId)
    const { maps: _drop, ...without } = layer
    return rest.length > 0 ? { ...without, maps: rest } : without
  })
  const { maps: _maps, ...rest } = withoutOffer(draft, definitionId)
  return {
    ...rest,
    ...(layers ? { layers } : {}),
    ...(maps.length > 0 ? { maps } : {}),
  }
}

export type TripKeyItemDraft = NonNullable<TripMapInput["keyItems"]>[number]

/** A key item the van can hold (ADR 0230). Conditions and shops refer to it by id. */
export function addKeyItem(draft: TripMapInput): { draft: TripMapInput; keyId: string } {
  const id = uniqueId(
    (draft.keyItems ?? []).map((key) => key.id),
    "key-item",
  )
  const item: TripKeyItemDraft = { id, name: "Key item", icon: "🔑" }
  return { draft: { ...draft, keyItems: [...(draft.keyItems ?? []), item] }, keyId: id }
}

export function updateKeyItem(
  draft: TripMapInput,
  keyId: string,
  patch: Partial<TripKeyItemDraft>,
): TripMapInput {
  return {
    ...draft,
    keyItems: (draft.keyItems ?? []).map((item) => {
      if (item.id !== keyId) return item
      const next: Record<string, unknown> = { ...item, ...patch }
      for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key]
      return next as TripKeyItemDraft
    }),
  }
}

/** Remove a key: stops stop giving, taking, and selling it. Conditions that name it stay, and lint flags them. */
export function removeKeyItem(draft: TripMapInput, keyId: string): TripMapInput {
  const definitionId = tripKeyItemDefinitionId(keyId)
  const pruned = mapOutcomes(
    draft,
    (outcome) =>
      (outcome.kind === "give-key" || outcome.kind === "take-key") && outcome.key === keyId,
  )
  const keyItems = (pruned.keyItems ?? []).filter((key) => key.id !== keyId)
  const { keyItems: _drop, ...rest } = withoutOffer(pruned, definitionId)
  return keyItems.length > 0 ? { ...rest, keyItems } : rest
}

export type TripCharacterDraft = NonNullable<TripMapInput["characters"]>[number]

/** A named speaker for story-beat dialogue (ADR 0254). */
export function addCharacter(
  draft: TripMapInput,
  from: Omit<TripCharacterDraft, "id"> = { name: "Character", icon: "🗣️" },
): { draft: TripMapInput; characterId: string } {
  const id = uniqueId(
    (draft.characters ?? []).map((character) => character.id),
    "character",
  )
  const character: TripCharacterDraft = { id, ...from }
  return {
    draft: { ...draft, characters: [...(draft.characters ?? []), character] },
    characterId: id,
  }
}

export function updateCharacter(
  draft: TripMapInput,
  characterId: string,
  patch: Partial<TripCharacterDraft>,
): TripMapInput {
  return {
    ...draft,
    characters: (draft.characters ?? []).map((character) => {
      if (character.id !== characterId) return character
      const next: Record<string, unknown> = { ...character, ...patch }
      for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key]
      return next as TripCharacterDraft
    }),
  }
}

/** Remove a character and clear `speaker` on beats and challenge results that named it. */
export function removeCharacter(draft: TripMapInput, characterId: string): TripMapInput {
  const unspoken = <T extends { speaker?: string }>(line: T): T => {
    if (line.speaker !== characterId) return line
    const { speaker: _drop, ...rest } = line
    return rest as T
  }
  const stops = draft.stops.map((stop) =>
    stop.beats?.length
      ? {
          ...stop,
          beats: stop.beats.map((beat) => ({
            ...unspoken(beat),
            // Lint allows a challenge only directly on a beat, so there's nothing deeper.
            ...(beat.outcomes
              ? {
                  outcomes: beat.outcomes.map((outcome) =>
                    outcome.kind === "challenge"
                      ? {
                          ...outcome,
                          ...(outcome.onSolve ? { onSolve: unspoken(outcome.onSolve) } : {}),
                          ...(outcome.onExpire ? { onExpire: unspoken(outcome.onExpire) } : {}),
                        }
                      : outcome,
                  ),
                }
              : {}),
          })),
        }
      : stop,
  )
  const characters = (draft.characters ?? []).filter((character) => character.id !== characterId)
  const { characters: _drop, ...rest } = { ...draft, stops }
  return characters.length > 0 ? { ...rest, characters } : rest
}

const MAX_DRIVE_MINUTES = 24 * 60

export type ScaleTripDriveResult = { ok: true; draft: TripMapInput } | { ok: false; error: string }

/**
 * Set the main road's drive time and keep everything at the same fraction of
 * its road: site and event miles, alternate lengths, forks, and rejoins scale
 * by one factor. Stop lengths, event durations, and poll leads don't change.
 */
export function scaleTripDrive(draft: TripMapInput, driveMinutes: number): ScaleTripDriveResult {
  if (!Number.isFinite(driveMinutes) || driveMinutes <= 0 || driveMinutes > MAX_DRIVE_MINUTES) {
    return { ok: false, error: "Drive time must be more than 0 and at most 24 hours." }
  }
  const factor = driveMinutes / draft.route.driveMinutes
  const routes = draft.routes?.map((route) => ({
    ...route,
    driveMinutes: Math.max(0.01, Math.round(route.driveMinutes * factor * 100) / 100),
    from: { ...route.from, mile: route.from.mile * factor },
    end: route.end.kind === "rejoin" ? { ...route.end, mile: route.end.mile * factor } : route.end,
  }))
  const tooLong = routes?.find((route) => route.driveMinutes > MAX_DRIVE_MINUTES)
  if (tooLong) return { ok: false, error: `${tooLong.name} would drive longer than 24 hours.` }

  const resized: TripMapInput = {
    ...draft,
    route: { ...draft.route, driveMinutes },
    ...(routes ? { routes } : {}),
  }
  const lengthOf = (routeId: string | undefined) => routeLengthOf(resized, routeId)
  const scaled: TripMapInput = {
    ...resized,
    ...(routes
      ? {
          routes: routes.map((route) => ({
            ...route,
            from: {
              ...route.from,
              mile: roundMile(clamp(route.from.mile, 0, lengthOf(route.from.route) - 0.1)),
            },
            end:
              route.end.kind === "rejoin"
                ? {
                    ...route.end,
                    mile: roundMile(
                      clamp(route.end.mile, 0, lengthOf(route.end.route ?? route.from.route) - 0.1),
                    ),
                  }
                : route.end,
          })),
        }
      : {}),
    stops: draft.stops.map((stop) => {
      if (stop.mile === undefined) return stop
      const end = lengthOf(stop.route)
      const [min, max] = stop.kind === "site" ? [0.1, end - 0.1] : [0, end]
      return { ...stop, mile: roundMile(clamp(stop.mile * factor, min, max)) }
    }),
  }
  return { ok: true, draft: pinRouteDestinations(scaled) }
}

/** The main road with nothing unlocked or decided: what projections assume when nobody votes. */
export function mainPath(map: TripMap): PathMap {
  return linearize(map, startView()).map
}

export type TrackRow = {
  route: string
  /** Shared-scale miles where the row starts (the fork, for an alternate). */
  x: number
  length: number
  /** Fork: the parent row and mile. End: the rejoin row and mile, or a destination flag. */
  fork?: { route: string; mile: number }
  end?: { route: string; mile: number } | { destination: true }
}

/**
 * Rows for the route track on one mile scale: the main road from 0, then each
 * alternate starting at x(its fork). Parents come before children.
 */
export function trackLayout(draft: TripMapInput): { rows: TrackRow[]; scale: number } {
  const rows: TrackRow[] = [{ route: MAIN_ROUTE_ID, x: 0, length: draftRouteMiles(draft) }]
  const pending = [...(draft.routes ?? [])]
  for (let guard = 0; pending.length > 0 && guard < 64; guard++) {
    const route = pending.shift()!
    const parent = rows.find((row) => row.route === (route.from.route ?? MAIN_ROUTE_ID))
    if (!parent) {
      // Its parent hasn't been laid out yet, or doesn't exist: retry once the others are placed.
      if (pending.some((r) => r.id === (route.from.route ?? MAIN_ROUTE_ID))) pending.push(route)
      continue
    }
    rows.push({
      route: route.id,
      x: parent.x + route.from.mile,
      length: routeLengthOf(draft, route.id),
      fork: { route: parent.route, mile: route.from.mile },
      end:
        route.end.kind === "rejoin"
          ? { route: route.end.route ?? parent.route, mile: route.end.mile }
          : { destination: true },
    })
  }
  const scale = Math.max(1, ...rows.map((row) => row.x + row.length))
  return { rows, scale }
}
