import type {
  PathMap,
  TripMap,
  TripStore,
  TripStoreJunction,
  TripStoreIncident,
  TripStoreLive,
  TripStoreSite,
  TripStoreVanKeyItem,
  TripStoreVanSheet,
  TripSite,
  VanFactor,
} from "@repo/road-trip-map"
import {
  gearSolvingOnUse,
  mapEvents,
  mapSites,
  altRoute,
  compileVan,
  FUND_PURPOSE_LABELS,
  MAIN_ROUTE_ID,
  isDestination,
  isGasSite,
  isSecretSite,
  PART_SLOTS,
  parkPlan,
  resolveSiteSettings,
  roadTripItemId,
  siteShopTitle,
  skipDefaultsAhead,
  sortedSites,
  vanPart,
  type StopDecision,
} from "@repo/road-trip-map"
import { authoredChallenges } from "./challengeMatch"
import { describeVanEvent } from "./describeEvent"
import { currentLeg, pathFor } from "./flow"
import {
  clientNarrativeLines,
  findEvent,
  findSite,
  hasSiteShop,
  nextSiteAhead,
  siteDepartNarrative,
  siteNarrative,
} from "./helpers"
import { MS_PER_HOUR, project, type Leg } from "./ledger"
import {
  cruisingMph,
  currentIncidentStep,
  effectiveGpm,
  hasOpenPoll,
  installedPartIds,
  liveBlockers,
  liveGrants,
  openChallenges,
  refillInView,
  tankAt,
  type KeyItemRuntime,
  type TripLogEntry,
  type TripState,
} from "./state"

export type TripStoreExtras = {
  /** Session `costScale` (1 without a session). */
  costScale: number
  /** Voluntary pool total for the open fund, when there is one. */
  poolRaised?: number
  /** The trip log, oldest first; part installs and incident steps become `events`. */
  log?: TripLogEntry[]
}

/**
 * Client projection of the trip (M7 store payload). Pure. Linear and
 * spoiler-safe (ADR 0222): miles are odometer miles along the van's path,
 * locked layers and untaken routes are never sent, bypassed sites are dropped.
 * `source` is the authored map.
 */
export function buildTripStore(
  state: TripState,
  source: TripMap,
  current: Leg,
  now: number,
  extras: TripStoreExtras = { costScale: 1 },
): TripStore {
  const path = pathFor(state, source)
  const map = path.map
  const anchorMile = Math.min(state.routeMiles, project(current, now).mile)
  const anchorGallons = tankAt(state, current, now)
  const sites: TripStoreSite[] = []
  let visitedCount = 0
  for (const site of sortedSites(map)) {
    const runtime = state.sites[site.id]
    if (!runtime || runtime.phase === "bypassed") continue
    if (runtime.visitedAt !== undefined) visitedCount++
    if (!runtime.revealed) {
      if (isSecretSite(site)) continue
      sites.push({ id: site.id, mile: site.mile, state: "unrevealed" })
      continue
    }
    const entry: TripStoreSite = {
      id: site.id,
      mile: site.mile,
      state: runtime.phase,
      name: site.name,
      description: site.description,
      icon: site.icon,
    }
    if (site.imageUrl) entry.imageUrl = site.imageUrl
    if (isDestination(site)) entry.destination = true
    else if (!resolveSiteSettings(map, site).optional) entry.mandatory = true
    if (hasSiteShop(site)) entry.shopTitle = siteShopTitle(site)
    if (isGasSite(site)) entry.gasPrice = site.services!.gas!.pricePerGallon
    if (site.services?.mechanic) entry.mechanic = true
    if (runtime.visitedAt !== undefined) {
      entry.visitedAt = runtime.visitedAt
      if (site.lore) entry.lore = site.lore
      const narrative = siteNarrative(site, runtime)
      if (narrative) entry.narrative = narrative
      const narrativeLines = clientNarrativeLines(runtime.arrivalLines, narrative, map.characters)
      if (narrativeLines) entry.narrativeLines = narrativeLines
      if (runtime.elapsedNarrative) {
        entry.elapsedNarrative = runtime.elapsedNarrative
        const elapsedLines = clientNarrativeLines(
          runtime.elapsedLines,
          runtime.elapsedNarrative,
          map.characters,
        )
        if (elapsedLines) entry.elapsedNarrativeLines = elapsedLines
      }
      if (site.model) entry.modelUrl = site.model.url
    }
    if (runtime.leftAt !== undefined) {
      const departNarrative = siteDepartNarrative(site, runtime)
      if (departNarrative) entry.departNarrative = departNarrative
      const departNarrativeLines = clientNarrativeLines(
        runtime.departLines,
        departNarrative,
        map.characters,
      )
      if (departNarrativeLines) entry.departNarrativeLines = departNarrativeLines
    }
    if (runtime.phase === "parked" && site.parkedStatus) entry.parkedStatus = site.parkedStatus
    if (runtime.votes) entry.votes = runtime.votes
    if (runtime.defaulted !== undefined) entry.defaulted = runtime.defaulted
    sites.push(entry)
  }

  const store: TripStore = {
    status: state.status,
    tripId: state.tripId,
    mapTitle: state.map.title,
    routeMiles: state.routeMiles,
    sites,
    ...junctionMarkers(state, source, path.forks),
    ...routeOf(state, source),
    van: { anchorAt: now, anchorMile, mph: current.mph },
    fuel: {
      anchorAt: now,
      anchorGallons,
      // Burn stops at empty so the client gauge clamps too.
      gallonsPerMile: anchorGallons > 0 ? current.gpm : 0,
      drivingGallonsPerMile: effectiveGpm(state, now),
      tank: state.tankGallons,
      lowPct: map.tuning.lowFuelPct,
    },
    funds: { mode: state.fundsMode },
    costScale: extras.costScale,
    eta: {
      projectedArrivalAt: projectArrival(state, map, anchorMile, now, anchorGallons),
      targetArrivalAt: state.targetArrivalAt ?? null,
    },
    vanSheet: buildVanSheet(state, map, now),
    visitedCount,
    siteCount: mapSites(map).filter(
      (s) =>
        state.sites[s.id]?.phase !== "bypassed" &&
        (!isSecretSite(s) || state.sites[s.id]?.revealed),
    ).length,
  }
  const live = liveContext(state, map, now, extras)
  if (live) store.live = live
  const refill = refillInView(state, anchorGallons, now)
  if (refill) store.fuel.refill = refill
  if (state.departedAt !== undefined) store.departedAt = state.departedAt
  if (state.arrivedAt !== undefined) store.arrivedAt = state.arrivedAt
  if (state.endedAt !== undefined) store.endedAt = state.endedAt
  const events = (extras.log ?? []).flatMap((entry) => {
    const text = describeVanEvent(entry)
    return text ? [{ at: entry.at, mile: entry.mile, text }] : []
  })
  if (events.length > 0) store.events = events
  return store
}

/** Forks whose vote has opened or decided, never earlier (spoiler-safe). */
function junctionMarkers(
  state: TripState,
  source: TripMap,
  forks: { routeId: string; odometer: number }[],
): { junctions?: TripStoreJunction[] } {
  const junctions = forks.flatMap((fork): TripStoreJunction[] => {
    const runtime = state.junctions[fork.routeId]
    const route = altRoute(source, fork.routeId)
    if (!runtime || !route) return []
    if (runtime.phase !== "polling" && runtime.phase !== "take" && runtime.phase !== "stay")
      return []
    const mystery = route.entry.kind === "vote" && route.entry.mystery === true
    const marker: TripStoreJunction = {
      routeId: route.id,
      mile: fork.odometer,
      state: runtime.phase,
    }
    if (!mystery || runtime.phase === "take") {
      marker.name = route.name
      if (route.icon) marker.icon = route.icon
    }
    if (runtime.votes) marker.votes = runtime.votes
    return [marker]
  })
  return junctions.length > 0 ? { junctions } : {}
}

function routeOf(state: TripState, source: TripMap): { route?: TripStore["route"] } {
  const leg = currentLeg(state)
  if (!leg || leg.route === MAIN_ROUTE_ID) return {}
  const route = altRoute(source, leg.route)
  return route
    ? { route: { id: route.id, name: route.name, ...(route.icon ? { icon: route.icon } : {}) } }
    : {}
}

/** Who put a key in the van, for the Van tab (ADR 0230). `map` is the van's path. */
function keyGiver(map: PathMap, by: KeyItemRuntime["by"]): string {
  switch (by.kind) {
    case "site":
      return mapSites(map).find((site) => site.id === by.id)?.name ?? "A stop"
    case "event":
      return mapEvents(map).find((event) => event.id === by.id)?.name ?? "Something on the road"
    case "item":
    case "purchase":
      return by.name
    case "host":
      return "The host"
  }
}

/** The van's key items, oldest first (ADR 0230). */
function vanKeyItems(state: TripState, map: PathMap): TripStoreVanKeyItem[] {
  return Object.entries(state.keyItems ?? {})
    .flatMap(([id, held]): TripStoreVanKeyItem[] => {
      const key = map.keyItems?.find((k) => k.id === id)
      if (!key) return []
      return [
        {
          id,
          name: key.name,
          icon: key.icon,
          ...(key.description ? { description: key.description } : {}),
          givenBy: keyGiver(map, held.by),
          at: held.at,
        },
      ]
    })
    .sort((a, b) => a.at - b.at)
}

/** Van tab: parts by slot, the factors shaping speed and burn, the incident in progress, and key items. */
function buildVanSheet(state: TripState, map: PathMap, now: number): TripStoreVanSheet {
  const van = compileVan(installedPartIds(state))
  const parts = PART_SLOTS.flatMap(({ slot }) => {
    const installed = state.parts[slot]
    const part = installed ? vanPart(installed.partId) : undefined
    return installed && part
      ? [
          {
            slot,
            partId: part.shortId,
            name: part.name,
            emoji: part.emoji,
            installedBy: installed.name,
          },
        ]
      : []
  })
  const timed: VanFactor[] = state.speedFactors
    .filter((f) => f.until === undefined || f.until > now)
    .map((f) => ({
      source: f.source,
      label: f.label ?? f.source,
      factor: f.factor,
    }))
  const grantSpeed: VanFactor[] = []
  const grantMpg: VanFactor[] = []
  for (const grant of liveGrants(state, now)) {
    const label = grant.label ?? grant.source
    if (grant.effect === "speed") {
      grantSpeed.push({ source: grant.id, label, factor: grant.factor })
    } else if (grant.effect === "economy") {
      grantMpg.push({ source: grant.id, label, factor: grant.factor })
    }
  }
  const sheet: TripStoreVanSheet = {
    parts,
    baseMph: state.baseMph,
    cruisingMph: cruisingMph(state, now),
    speedFactors: [...van.speedFactors, ...timed, ...grantSpeed],
    mpgFactors: [...van.mpgFactors, ...grantMpg],
    queued: state.incidentQueue.length,
  }
  const incident = incidentView(state, map, now)
  if (incident) sheet.incident = incident
  const keyItems = vanKeyItems(state, map)
  if (keyItems.length > 0) sheet.keyItems = keyItems
  return sheet
}

/** The running step, or what the event is waiting on (ADR 0295). Never an answer or a payoff. */
function incidentView(state: TripState, map: PathMap, now: number): TripStoreIncident | undefined {
  const incident = state.incident
  const step = currentIncidentStep(state)
  if (incident && step) {
    return {
      incident: incident.incident,
      name: (step.kind === "wait" && step.status) || incident.name,
      icon: incident.icon,
      step:
        step.kind === "fund"
          ? `${FUND_PURPOSE_LABELS[step.purpose]}${state.fund ? ` · ${state.fund.cost} coins` : ""}`
          : step.label,
      stepKind: step.kind,
      ...(incident.stepEndsAt !== undefined ? { endsAt: incident.stepEndsAt } : {}),
      resolvesWith: [],
    }
  }
  const asked = authoredChallenges(state, map).filter(({ target }) => target.kind === "event")
  // The one stopping the van matters more than one it crawls through.
  const challenge = asked.find(({ runtime }) => !runtime.crawls) ?? asked[0]
  if (challenge) {
    const event = findEvent(state, map, challenge.target.id)
    const { authored, runtime } = challenge
    return {
      incident: challenge.target.id,
      name: event?.name ?? "Trouble ahead",
      icon: event?.icon ?? "⚠️",
      step: authored.label ?? authored.prompt ?? (runtime.crawls ? "Crawling along" : "Stopped"),
      stepKind: runtime.crawls ? "crawl" : "challenge",
      ...(runtime.endsAt !== undefined ? { endsAt: runtime.endsAt } : {}),
      resolvesWith: gearSolvingOnUse(authored).map(roadTripItemId),
    }
  }
  if (!incident) return undefined
  const base = { incident: incident.incident, icon: incident.icon, resolvesWith: [] }
  if (incident.parkUntil !== undefined && now < incident.parkUntil) {
    const status = findEvent(state, map, incident.incident)?.parkedStatus
    return {
      ...base,
      name: status ?? incident.name,
      step: status ?? "Stopped",
      stepKind: "stop",
      endsAt: incident.parkUntil,
    }
  }
  if (hasOpenPoll(state, { kind: "event", id: incident.incident })) {
    return { ...base, name: incident.name, step: "The room decides", stepKind: "poll" }
  }
  // Out of fuel, waiting for the beat that brings some.
  return state.blockers.some((b) => b.kind === "incident")
    ? { ...base, name: incident.name, step: "Stopped", stepKind: "stop" }
    : undefined
}

function withGear(shortIds: string[]): { resolvesWith?: string[] } {
  return shortIds.length > 0 ? { resolvesWith: shortIds.map(roadTripItemId) } : {}
}

function fundLabel(state: TripState, map: TripMap): string {
  const fund = state.fund!
  if (fund.purpose === "gas") {
    const site = mapSites(map).find((s) => s.id === fund.siteId)
    return fund.mode === "voluntary" ? "Gas money" : `Pumping gas at ${site?.name ?? "the station"}`
  }
  const label = FUND_PURPOSE_LABELS[fund.purpose]
  return fund.mode === "voluntary"
    ? `${label} money`
    : `Paying ${fund.provider ?? label.toLowerCase()}`
}

function liveContext(
  state: TripState,
  map: PathMap,
  now: number,
  extras: TripStoreExtras,
): TripStoreLive | undefined {
  const blockers = liveBlockers(state, now)
  const fund = state.fund
  if (fund && state.status === "driving") {
    const raised = fund.mode === "voluntary" ? (extras.poolRaised ?? 0) : fund.collected
    return {
      kind: "fund",
      label: fundLabel(state, map),
      purpose: fund.purpose,
      mode: fund.mode,
      ...(fund.siteId ? { siteId: fund.siteId } : {}),
      cost: fund.cost,
      ...(raised !== undefined ? { raised } : {}),
      endsAt: fund.endsAt,
    }
  }
  const parked = blockers.find((b) => b.kind === "parked")
  if (parked?.siteId && parked.until !== undefined) {
    const site = mapSites(map).find((s) => s.id === parked.siteId)
    return {
      kind: "parked",
      label: site?.name ?? "Parked",
      siteId: parked.siteId,
      endsAt: parked.until,
      shopOpen: state.shopScopeId !== undefined,
      ...(site?.parkedStatus ? { status: site.parkedStatus } : {}),
    }
  }
  const incident = state.status === "driving" ? incidentView(state, map, now) : undefined
  if (incident) {
    const eventName = findEvent(state, map, incident.incident)?.name
    // What the room is asked for sits beside the event's name, as a wait's status does.
    const name = incident.stepKind === "challenge" ? incident.step : incident.name
    return {
      kind: "incident",
      label: `${incident.icon} ${incident.name} · ${incident.step}`,
      incident: incident.incident,
      name,
      ...(eventName && eventName !== name ? { eventName } : {}),
      icon: incident.icon,
      ...(!blockers.some((b) => b.kind === "incident" || b.kind === "challenge") &&
      incident.stepKind !== "tow"
        ? { moving: true as const }
        : {}),
      ...(incident.endsAt !== undefined ? { endsAt: incident.endsAt } : {}),
      ...(incident.resolvesWith.length > 0 ? { resolvesWith: incident.resolvesWith } : {}),
    }
  }
  const challenge = authoredChallenges(state, map).find(({ target }) => target.kind === "site")
  if (challenge) {
    const site = findSite(map, challenge.target.id)
    const { authored, runtime } = challenge
    return {
      kind: "challenge",
      label: `Blocked by ${authored.prompt ?? authored.label ?? site?.name ?? "the challenge"}`,
      siteId: challenge.target.id,
      ...(runtime.endsAt !== undefined ? { endsAt: runtime.endsAt } : {}),
      ...withGear(gearSolvingOnUse(authored)),
    }
  }
  if (blockers.some((b) => b.kind === "no-session"))
    return { kind: "paused", label: "No game session" }
  if (blockers.some((b) => b.kind === "admin-pause")) return { kind: "paused", label: "Paused" }
  return undefined
}

/**
 * Arrival estimate from now at cruising speed, plus the rest of the current
 * stop and the upcoming stops `parkPlan` expects (mandatory, decided stop, or
 * undecided with a "stop" default).
 */
export function projectArrival(
  state: TripState,
  map: PathMap,
  mile: number,
  now: number,
  gallons: number,
): number | null {
  if (state.status === "arrived" || state.status === "late") return state.arrivedAt ?? null
  if (state.status !== "driving") return null
  const mph = cruisingMph(state, now)
  if (mph <= 0) return null
  let ms = ((state.routeMiles - mile) / mph) * MS_PER_HOUR
  // Parallel holds (parked + gas fund) delay the van by the longest one.
  // A stopping challenge with no time limit has unknown remaining time (ADR 0274).
  let holdUntil = now
  for (const { runtime } of openChallenges(state)) {
    if (runtime.crawls) continue
    if (runtime.endsAt === undefined) return null
    holdUntil = Math.max(holdUntil, runtime.endsAt)
  }
  for (const blocker of liveBlockers(state, now)) {
    if ((blocker.kind === "parked" || blocker.kind === "fund") && blocker.until !== undefined) {
      holdUntil = Math.max(holdUntil, blocker.until)
    }
  }
  // Only what the incident waits on now has a known end; later steps aren't forecast.
  const incident = state.incident
  const endsAt = incident?.running ? incident.stepEndsAt : incident?.parkUntil
  if (endsAt !== undefined) holdUntil = Math.max(holdUntil, endsAt)
  ms += holdUntil - now
  const decisionFor = (site: TripSite): StopDecision => {
    const phase = state.sites[site.id]?.phase
    if (phase === "stopping") return "stop"
    if (phase === "ahead" || phase === "polling") return undefined
    return "skip"
  }
  ms += parkPlan(map, {
    afterMile: mile,
    decisionFor,
    defaultFor: skipDefaultsAhead(map, {
      fromMile: mile,
      gallons,
      gallonsPerMile: effectiveGpm(state, now),
      decisionFor,
    }),
  }).expectedMs
  return Math.round(now + ms)
}

/** Quick Access status lines (public: never names an unrevealed site). */
export type TripStatusLines = {
  tripProgress: string
  tripEta: string
  tripNextSite: string
  tripFuel: string
  tripWarnings: string
}

const FUNDS_LABEL = { automatic: "automatic (split by wealth)", voluntary: "voluntary (chip in)" }

const STATUS_LABEL: Record<TripState["status"], string> = {
  loaded: "Loaded, not departed",
  driving: "Driving",
  arrived: "Arrived",
  late: "Arrived late",
  ended: "Ended",
  stranded: "Ended before arrival",
}

export function buildStatusLines(
  state: TripState,
  source: TripMap,
  store: TripStore,
  extraWarnings: string[] = [],
): TripStatusLines {
  const map = pathFor(state, source).map
  const mile = store.van.anchorMile
  const progress = `${STATUS_LABEL[state.status]} · ${map.title} · ${round1(mile)} / ${round1(state.routeMiles)} mi · ${store.visitedCount} / ${store.siteCount} visited`

  let eta = "—"
  const { projectedArrivalAt, targetArrivalAt } = store.eta
  if (projectedArrivalAt !== null && targetArrivalAt !== null) {
    const deltaMin = Math.round((projectedArrivalAt - targetArrivalAt) / 60_000)
    eta =
      deltaMin === 0
        ? "On target"
        : deltaMin > 0
          ? `${deltaMin} min behind target`
          : `${-deltaMin} min ahead of target`
  } else if (state.status === "loaded") {
    eta = `${map.route.driveMinutes} min drive`
  }

  const next = state.status === "driving" ? nextSiteAhead(state, map, mile) : undefined
  let nextSite = "—"
  if (next) {
    if (state.sites[next.id]?.revealed) nextSite = `${next.name} · mile ${round1(next.mile)}`
    else if (!isSecretSite(next)) nextSite = `? · mile ${round1(next.mile)}`
  }

  const { anchorGallons, tank } = store.fuel
  const fuelPct = tank > 0 ? Math.round((anchorGallons / tank) * 100) : 0
  const fuel = `Gas ${fuelPct}% · Funds: ${FUNDS_LABEL[state.fundsMode]}`

  const warnings = [...extraWarnings]
  if (store.live?.kind === "paused") warnings.unshift(store.live.label)
  if (store.live?.kind === "fund") {
    const label = FUND_PURPOSE_LABELS[store.live.purpose]
    warnings.unshift(
      store.live.mode === "voluntary"
        ? `${label} pool ${store.live.raised ?? 0} / ${store.live.cost}`
        : `Paying for ${label.toLowerCase()}: ${store.live.cost} coins`,
    )
  }
  const incident = store.vanSheet.incident
  if (incident && state.status === "driving") {
    warnings.unshift(`${incident.icon} ${incident.name}: ${incident.step}`)
  }
  if (store.vanSheet.queued > 0) warnings.push(`${store.vanSheet.queued} incident(s) queued`)
  if (state.status === "driving" && !state.incident?.refuels) {
    if (state.fuelFlags.includes("empty") && !incident) warnings.push("Out of gas")
    else if (state.fuelFlags.includes("low")) warnings.push("Low fuel")
  }
  return {
    tripProgress: progress,
    tripEta: eta,
    tripNextSite: nextSite,
    tripFuel: fuel,
    tripWarnings: warnings.length > 0 ? warnings.join(" · ") : "None",
  }
}

function round1(value: number): string {
  return (Math.round(value * 10) / 10).toString()
}
