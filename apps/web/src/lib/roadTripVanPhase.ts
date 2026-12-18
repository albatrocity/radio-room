import type {
  TripStore,
  TripStoreJunction,
  TripStoreLive,
  TripStoreSite,
} from "@repo/road-trip-map"
import { FUND_PURPOSE_LABELS, vanConsumable, vanPart } from "@repo/road-trip-map"
import { formatCountdown } from "./formatCountdown"

export function nextSiteAhead(trip: TripStore, mile: number): TripStoreSite | undefined {
  return trip.sites.find(
    (site) => site.mile > mile && site.state !== "skipped" && site.state !== "visited",
  )
}

/** What the van is doing, for the strip's status word and its motion flourishes. */
export type VanPhase = "ready" | "cruising" | "exiting" | "parked" | "held" | "arrived" | "ended"

export const VAN_PHASE_LABEL: Record<VanPhase, string> = {
  ready: "Ready",
  cruising: "Cruising",
  exiting: "Exiting",
  parked: "Parked",
  held: "Stopped",
  arrived: "Arrived",
  ended: "Ended",
}

export function vanPhase(trip: TripStore, mile: number): VanPhase {
  if (trip.status === "loaded") return "ready"
  if (trip.status === "arrived" || trip.status === "late") return "arrived"
  if (trip.status === "ended" || trip.status === "stranded") return "ended"
  if (trip.live?.kind === "parked" || trip.live?.kind === "challenge") return "parked"
  if (trip.van.mph > 0) {
    return nextSiteAhead(trip, mile)?.state === "stopping" ? "exiting" : "cruising"
  }
  return "held"
}

export function siteLabel(site: TripStoreSite): string {
  return site.state === "unrevealed" ? "?" : (site.name ?? "?")
}

/**
 * Forks (ADR 0222): the store sends one only once its vote opens, and a
 * mystery fork has no name until the room takes it.
 */
export function junctionName(junction: TripStoreJunction): string {
  return junction.name ?? "A turn-off"
}

export function junctionPin(junction: TripStoreJunction): string {
  return junction.icon ?? (junction.name ? "🛣️" : "❓")
}

export const JUNCTION_STATE_LABEL: Record<TripStoreJunction["state"], string> = {
  polling: "Voting",
  take: "Taking it",
  stay: "Staying on the road",
}

/** "Scenic Byway · Voting", "Taking Scenic Byway". */
export function junctionLabel(junction: TripStoreJunction): string {
  if (junction.state === "take") return `Taking ${junctionName(junction)}`
  return `${junctionName(junction)} · ${JUNCTION_STATE_LABEL[junction.state]}`
}

/** The alternate route the van is on, as a label ("🌲 Scenic Byway"); null on the main road. */
export function routeLabel(trip: TripStore): string | null {
  return trip.route ? `${trip.route.icon ?? "🛣️"} ${trip.route.name}` : null
}

/** A fork whose vote is open ahead of the van. */
export function openJunctionAhead(trip: TripStore, mile: number): TripStoreJunction | undefined {
  return trip.junctions?.find((j) => j.state === "polling" && j.mile > mile)
}

const MS_PER_HOUR = 3_600_000

/** Milliseconds of driving to `site` (or a fork) at the current speed, or null when stopped. */
export function msToSite(trip: TripStore, site: Pick<TripStoreSite, "mile">, mile: number): number | null {
  if (trip.van.mph <= 0 || site.mile <= mile) return null
  return ((site.mile - mile) / trip.van.mph) * MS_PER_HOUR
}

/** `m:ss` under an hour, `h:mm:ss` beyond, rounded up so it never reads 0:00 early. */
export function formatDriveCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = String(total % 60).padStart(2, "0")
  if (hours === 0) return `${minutes}:${seconds}`
  return `${hours}:${String(minutes).padStart(2, "0")}:${seconds}`
}

/** "road-trip:fix-a-flat" → "Fix-a-Flat". */
export function vanItemName(definitionId: string): string {
  const shortId = definitionId.split(":").pop() ?? definitionId
  return vanConsumable(shortId)?.name ?? vanPart(shortId)?.name ?? shortId
}

function fundIcon(purpose: Extract<TripStoreLive, { kind: "fund" }>["purpose"]): string {
  return purpose === "gas" || purpose === "delivery" ? "⛽" : "🧾"
}

type FundLive = Extract<TripStoreLive, { kind: "fund" }>

/**
 * The live cases the strip sentence and the strip columns both describe.
 * A new `TripStoreLive` kind has to be classified here; each formatter then
 * spells it in its own words.
 */
export type LiveHold =
  | {
      kind: "fund"
      icon: string
      purpose: FundLive["purpose"]
      mode: FundLive["mode"]
      label: string
      cost: number
      raised: number | undefined
      endsAt: number
    }
  | {
      kind: "incident"
      icon: string
      /** Event name. A wait headline, when set, sits beside the countdown. */
      name: string
      /** Wait-step headline ("Fixing the flat"), beside the countdown. */
      headline?: string
      fixName?: string
      endsAt?: number
    }
  | {
      kind: "parked"
      label: string
      shopOpen: boolean
      endsAt: number
      /** Site override for the "Parked" word (ADR 0224). */
      status?: string
    }
  | {
      kind: "challenge"
      label: string
      endsAt?: number
    }

/** Fund, incident, and parked. A pause stays on `trip.live` for each formatter. */
export function liveHold(trip: TripStore): LiveHold | null {
  const live = trip.live
  if (!live) return null
  switch (live.kind) {
    case "fund":
      return {
        kind: "fund",
        icon: fundIcon(live.purpose),
        purpose: live.purpose,
        mode: live.mode,
        label: live.label,
        cost: live.cost,
        raised: live.raised,
        endsAt: live.endsAt,
      }
    case "incident": {
      const fix = live.resolvesWith?.[0]
      const headline = live.eventName ? live.name : undefined
      return {
        kind: "incident",
        icon: live.icon,
        name: live.eventName ?? live.name,
        ...(headline ? { headline } : {}),
        ...(fix ? { fixName: vanItemName(fix) } : {}),
        ...(live.endsAt !== undefined ? { endsAt: live.endsAt } : {}),
      }
    }
    case "parked":
      return {
        kind: "parked",
        label: live.label,
        shopOpen: live.shopOpen,
        endsAt: live.endsAt,
        ...(live.status ? { status: live.status } : {}),
      }
    case "challenge":
      return {
        kind: "challenge",
        label: live.label,
        ...(live.endsAt !== undefined ? { endsAt: live.endsAt } : {}),
      }
    case "paused":
      return null
  }
}

function speedLabel(trip: TripStore): string {
  return `${Math.round(trip.van.mph)} mph`
}

function revealedName(site: TripStoreSite | undefined): string | undefined {
  return site && site.state !== "unrevealed" ? site.name : undefined
}

function holdContext(hold: LiveHold, now: number): string {
  switch (hold.kind) {
    case "fund": {
      const left = formatCountdown(hold.endsAt - now)
      if (hold.mode === "voluntary") {
        return `${hold.icon} ${FUND_PURPOSE_LABELS[hold.purpose]} pool ${hold.raised ?? 0}/${hold.cost} · Chip in · ${left}`
      }
      return hold.purpose === "gas"
        ? `⛽ Pumping gas · ${hold.cost} coins`
        : `${hold.icon} ${hold.label} · ${hold.cost} coins`
    }
    case "incident": {
      const left = hold.endsAt !== undefined ? ` · ${formatCountdown(hold.endsAt - now)}` : ""
      const detail = hold.fixName ? ` · ${hold.fixName}?` : hold.headline ? ` · ${hold.headline}` : ""
      return `${hold.icon} ${hold.name}${detail}${left}`
    }
    case "parked": {
      const left = formatCountdown(hold.endsAt - now)
      const word = hold.status ?? VAN_PHASE_LABEL.parked
      return hold.shopOpen
        ? `${word} · ${hold.label} · shop open ${left}`
        : `${word} · ${hold.label} · back on the road in ${left}`
    }
    case "challenge": {
      const left = hold.endsAt !== undefined ? ` · ${formatCountdown(hold.endsAt - now)}` : ""
      return `${hold.label}${left}`
    }
  }
}

/** The strip's second row: `status | destination | countdown`. */
export type StripReadout = {
  status: string
  destination?: string
  countdown?: string
}

function holdReadout(trip: TripStore, hold: LiveHold, now: number): StripReadout {
  switch (hold.kind) {
    case "fund": {
      if (hold.mode === "voluntary") {
        return {
          status: `${hold.icon} ${FUND_PURPOSE_LABELS[hold.purpose]} pool ${hold.raised ?? 0}/${hold.cost}`,
          destination: "Chip in",
          countdown: formatDriveCountdown(hold.endsAt - now),
        }
      }
      return {
        status: hold.purpose === "gas" ? "⛽ Pumping gas" : `${hold.icon} ${hold.label}`,
        destination: `${hold.cost} coins`,
      }
    }
    case "incident": {
      const destination =
        trip.van.mph > 0
          ? speedLabel(trip)
          : hold.fixName
            ? `${hold.fixName}?`
            : hold.headline
      return {
        status: `${hold.icon} ${hold.name}`,
        ...(destination ? { destination } : {}),
        ...(hold.endsAt !== undefined ? { countdown: formatDriveCountdown(hold.endsAt - now) } : {}),
      }
    }
    case "parked":
      return {
        status: hold.status ?? VAN_PHASE_LABEL.parked,
        destination: hold.shopOpen ? `${hold.label} · shop open` : hold.label,
        countdown: formatDriveCountdown(hold.endsAt - now),
      }
    case "challenge":
      return {
        status: hold.label,
        ...(hold.endsAt !== undefined ? { countdown: formatDriveCountdown(hold.endsAt - now) } : {}),
      }
  }
}

/** One-line strip context: live state first, then the next site (M7). */
export function stripContext(trip: TripStore, mile: number, now: number): string {
  const hold = liveHold(trip)
  if (hold) return holdContext(hold, now)
  if (trip.live?.kind === "paused") return `Paused · ${trip.live.label}`
  if (trip.status === "loaded") return `Ready to leave · ${trip.mapTitle}`
  if (trip.status === "arrived" || trip.status === "late") {
    const destination = trip.sites.find((s) => s.destination)
    return `Arrived${destination?.name ? ` · ${destination.name}` : ""}`
  }
  if (trip.status === "ended" || trip.status === "stranded") return "Trip ended"
  const next = nextSiteAhead(trip, mile)
  const fork = openJunctionAhead(trip, mile)
  if (fork && (!next || fork.mile <= next.mile)) {
    const forkMs = msToSite(trip, fork, mile)
    return `Fork ahead: ${junctionName(fork)}${forkMs !== null ? ` · ${formatDriveCountdown(forkMs)}` : ""}`
  }
  if (!next) return trip.mapTitle
  const ms = msToSite(trip, next, mile)
  return `Next: ${siteLabel(next)}${ms !== null ? ` · ${formatDriveCountdown(ms)}` : ""}`
}

/**
 * Live incidents and funds keep their headline whatever the van is doing
 * (a tow still rolls); otherwise the word comes from `phase`. Parked copy
 * follows the phase so an overridden phase still wins.
 */
export function stripReadout(
  trip: TripStore,
  mile: number,
  now: number,
  phase: VanPhase = vanPhase(trip, mile),
): StripReadout {
  const hold = liveHold(trip)
  if (hold?.kind === "fund" || hold?.kind === "incident") return holdReadout(trip, hold, now)
  switch (phase) {
    case "parked": {
      if (hold?.kind !== "parked") return { status: VAN_PHASE_LABEL.parked }
      return holdReadout(trip, hold, now)
    }
    case "cruising":
    case "exiting": {
      const next = nextSiteAhead(trip, mile)
      const ms = next ? msToSite(trip, next, mile) : null
      const destination = revealedName(next)
      if (!destination && phase === "cruising") {
        return { status: VAN_PHASE_LABEL.cruising, destination: speedLabel(trip) }
      }
      return {
        status: VAN_PHASE_LABEL[phase],
        ...(destination ? { destination } : {}),
        ...(ms !== null ? { countdown: formatDriveCountdown(ms) } : {}),
      }
    }
    case "held":
      if (trip.live?.kind === "paused") {
        return trip.live.label === "Paused"
          ? { status: "Paused" }
          : { status: "Paused", destination: trip.live.label }
      }
      return { status: VAN_PHASE_LABEL.held }
    case "ready":
      return { status: VAN_PHASE_LABEL.ready, destination: trip.mapTitle }
    case "arrived": {
      const destination = revealedName(trip.sites.find((s) => s.destination))
      return { status: VAN_PHASE_LABEL.arrived, ...(destination ? { destination } : {}) }
    }
    case "ended":
      return { status: VAN_PHASE_LABEL.ended }
  }
}

export type VanFlourish = "depart" | "park" | "hold"

export const VAN_FLOURISH_MS: Record<VanFlourish, number> = {
  depart: 700,
  park: 700,
  hold: 420,
}

export type VanMotion = {
  /** Null until the first sync; fall back to the store's phase. */
  phase: VanPhase | null
  flourish: VanFlourish | null
  flourishId: number
}

export type FuelView = {
  gallons: number
  tank: number
  /** 0–1 */
  fraction: number
  low: boolean
  empty: boolean
  /** Miles left at the driving burn; null when the map burns no fuel. */
  rangeMiles: number | null
}

/** A mark on the van icon: low fuel, or the incident the van is in. */
export type VanAlert = {
  id: string
  label: string
  glyph: string
  tone: "warning" | "danger"
}

/**
 * Conditions worth a mark on the van. An out-of-gas incident already says the
 * tank is empty, so it does not also get a fuel mark.
 */
export function vanAlerts(trip: TripStore, gallons: number): VanAlert[] {
  const alerts: VanAlert[] = []
  const fuel = fuelView(trip, gallons)
  const incident = trip.live?.kind === "incident" ? trip.live : null
  const outOfGas = incident?.incident === "out-of-gas"
  if (!outOfGas && (fuel.empty || fuel.low)) {
    alerts.push({
      id: "fuel",
      label: fuel.empty ? "Out of gas" : "Low gas",
      glyph: "⛽",
      tone: fuel.empty ? "danger" : "warning",
    })
  }
  if (incident) {
    alerts.push({
      id: "incident",
      label: incident.eventName ?? incident.name,
      glyph: incident.icon,
      tone: "danger",
    })
  }
  return alerts
}

/** A fixed window the strip can draw as a draining bar. */
export type StripWindow = {
  /** Changes when a new window starts, so the bar restarts. */
  id: string
  /** Set when the store publishes the window start (a refuel). */
  startAt?: number
  endAt: number
  color: string
}

/**
 * The timed hold on the strip: a refuel climb, or a parked stop, fund, or
 * incident wait that has an end. Driving ETAs are not a fixed window.
 */
export function stripWindow(trip: TripStore, now: number): StripWindow | null {
  const refill = trip.fuel.refill
  if (refill && now >= refill.startedAt && now < refill.endsAt) {
    return {
      id: `refill:${refill.endsAt}`,
      startAt: refill.startedAt,
      endAt: refill.endsAt,
      color: "orange.500",
    }
  }
  const live = trip.live
  if (!live || live.kind === "paused" || !("endsAt" in live) || live.endsAt === undefined) {
    return null
  }
  if (now >= live.endsAt) return null
  const color =
    live.kind === "incident" ? "red.500" : live.kind === "fund" ? "orange.500" : "primary.solid"
  return { id: `${live.kind}:${live.endsAt}`, endAt: live.endsAt, color }
}

export function fuelView(trip: TripStore, gallons: number): FuelView {
  const { tank, lowPct } = trip.fuel
  const fraction = tank > 0 ? Math.min(1, Math.max(0, gallons / tank)) : 0
  const gpm = trip.fuel.drivingGallonsPerMile
  return {
    gallons,
    tank,
    fraction,
    low: fraction < lowPct,
    empty: gallons <= 0,
    rangeMiles: gpm > 0 ? gallons / gpm : null,
  }
}

export function sitePin(site: TripStoreSite): string {
  return site.state === "unrevealed" ? "?" : (site.icon ?? "📍")
}
