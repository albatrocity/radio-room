/**
 * The `trip` store payload road-trip emits to clients (M7). Spoiler-safe:
 * unrevealed sites are omitted (a `secret: false` site carries only id / mile /
 * state), and lore and the 3D model are present only once a site is visited.
 */

import type { IncidentFundPurpose, IncidentStep } from "./incidents"
import type { FundsMode } from "./schema"
import type { PartSlot, VanFactor } from "./van"

export type TripStoreStatus = "loaded" | "driving" | "arrived" | "late" | "ended" | "stranded"

export type TripStoreSiteState =
  | "unrevealed"
  | "ahead"
  | "polling"
  | "stopping"
  | "parked"
  | "skipped"
  | "visited"

export type TripStoreSite = {
  id: string
  mile: number
  state: TripStoreSiteState
  name?: string
  description?: string
  icon?: string
  imageUrl?: string
  mandatory?: boolean
  destination?: boolean
  /** Display title of the site's shop, when it has one. */
  shopTitle?: string
  /** Base gas price per gallon, when the site sells gas. */
  gasPrice?: number
  /** Engine Failure tows here. */
  mechanic?: true
  lore?: string
  /** The chat prose posted on arrival; visited sites only. */
  narrative?: string
  /**
   * Arrival lines in order, when any of them was spoken (ADR 0256). A speaker
   * is the portrait baked at post time. Absent when the visit was all narrator.
   */
  narrativeLines?: TripStoreNarrativeLine[]
  /**
   * Elapsed-minute beat prose that posted while parked, in fire order (ADR 0270).
   * Visited sites only. Beats that never fired are absent.
   */
  elapsedNarrative?: string
  /** Elapsed lines in order, when any of them was spoken (ADR 0256 / 0270). */
  elapsedNarrativeLines?: TripStoreNarrativeLine[]
  /** The chat prose posted on departure; only once the van has left (ADR 0226). */
  departNarrative?: string
  /** Departure lines in order, when any of them was spoken (ADR 0256). */
  departNarrativeLines?: TripStoreNarrativeLine[]
  /** GLB URL for the detail stage; visited sites only (D12a). */
  modelUrl?: string
  /** Replaces "Parked here" while this stop is the one the van is parked at (ADR 0224). */
  parkedStatus?: string
  visitedAt?: number
  votes?: { stop: number; skip: number }
  defaulted?: boolean
}

/**
 * A fork the room is voting on or has decided (ADR 0222). Sent only once its
 * vote opens; a mystery fork carries no name.
 */
export type TripStoreJunction = {
  routeId: string
  mile: number
  state: "polling" | "take" | "stay"
  name?: string
  icon?: string
  votes?: [number, number]
}

export type TripFundPurpose = "gas" | IncidentFundPurpose

export type TripStoreLive =
  | {
      kind: "parked"
      label: string
      siteId: string
      endsAt: number
      shopOpen: boolean
      /** Replaces the strip's "Parked" word (ADR 0224). */
      status?: string
    }
  | { kind: "paused"; label: string }
  | {
      kind: "incident"
      label: string
      /** Event id: a built-in preset id, or the map event's id. */
      incident: string
      /**
       * Headline: the incident's name, the status of its wait or stop
       * ("Refuelling", "Freaking out"), or what its challenge asks for.
       */
      name: string
      /**
       * The event's own name, set when `name` is one of those headlines. The strip
       * keeps this on the left and puts `name` beside the countdown.
       */
      eventName?: string
      icon: string
      /** The van is still moving: a crawl, or a poll it drives through (ADR 0295). */
      moving?: true
      /** Ends on its own then (D22); absent while towing or when only the room can end it. */
      endsAt?: number
      /** Full item ids that end the current step ("🛞 Blown tire · Fix-a-Flat?"). */
      resolvesWith?: string[]
    }
  | {
      kind: "fund"
      label: string
      purpose: TripFundPurpose
      mode: FundsMode
      siteId?: string
      /** Locked cost in coins (D15). */
      cost: number
      /** Voluntary: coins pledged so far. */
      raised?: number
      endsAt: number
    }
  | {
      kind: "challenge"
      label: string
      siteId: string
      /** Authored time limit only; omitted when the hold has no countdown. */
      endsAt?: number
      /** Full item ids that solve it when used (ADR 0295). */
      resolvesWith?: string[]
    }

/** Interpolation anchor for the gauge: `gallons = anchorGallons − mph × gallonsPerMile × (now − anchorAt)`. */
export type TripStoreFuel = {
  anchorAt: number
  anchorGallons: number
  /** Burn of the leg in force (0 while stopped). */
  gallonsPerMile: number
  /**
   * Burn while driving with installed parts applied (not the map's base rate),
   * for range readouts even when the van is stopped.
   */
  drivingGallonsPerMile: number
  tank: number
  lowPct: number
  /** A refuel in view: the gauge climbs from `fromGallons` to a full tank across the window. */
  refill?: TripStoreRefill
}

export type TripStoreRefill = { fromGallons: number; startedAt: number; endsAt: number }

export type TripStoreVanPart = {
  slot: PartSlot
  partId: string
  name: string
  emoji: string
  installedBy?: string
}

/**
 * A running step, or what the event waits for (ADR 0295): a challenge that
 * stops the van, one it crawls through, a room poll, or a set stop time.
 */
export type TripStoreIncidentStepKind =
  | IncidentStep["kind"]
  | "challenge"
  | "crawl"
  | "poll"
  | "stop"

export type TripStoreIncident = {
  /** Event id: a built-in preset id, or the map event's id. */
  incident: string
  name: string
  icon: string
  /** What it's waiting on ("Waiting on the shoulder", "Tow · 60 coins"). */
  step: string
  stepKind: TripStoreIncidentStepKind
  endsAt?: number
  /** Full item ids that solve its open challenge when used. */
  resolvesWith: string[]
}

/** A key item in the van (ADR 0230), for the Van tab's "In the van" list. */
export type TripStoreVanKeyItem = {
  id: string
  name: string
  icon: string
  description?: string
  /** Who put it there: a site, an event, a traveler who used or bought something, or the host. */
  givenBy: string
  at: number
}

/** Van tab (M7 `van_sheet`): installed parts and what's shaping speed and burn. */
export type TripStoreVanSheet = {
  parts: TripStoreVanPart[]
  baseMph: number
  /** Speed with every factor applied, ignoring stops. */
  cruisingMph: number
  speedFactors: VanFactor[]
  mpgFactors: VanFactor[]
  incident?: TripStoreIncident
  /** Incidents waiting for the current one (or a stop) to end. */
  queued: number
  /** Key items in the van, in the order they arrived; absent when it holds none (ADR 0230). */
  keyItems?: TripStoreVanKeyItem[]
}

export type TripStore = {
  status: TripStoreStatus
  tripId: string
  mapTitle: string
  routeMiles: number
  sites: TripStoreSite[]
  /** Forks ahead whose vote has opened (ADR 0222). */
  junctions?: TripStoreJunction[]
  /** The alternate route the van is on; absent on the main road. */
  route?: { id: string; name: string; icon?: string }
  /** Interpolation anchor: `mile = anchorMile + mph × (now − anchorAt)`. */
  van: { anchorAt: number; anchorMile: number; mph: number }
  fuel: TripStoreFuel
  funds: { mode: FundsMode }
  /** Session `costScale` at publish time, for price display (D15). */
  costScale: number
  eta: { projectedArrivalAt: number | null; targetArrivalAt: number | null }
  live?: TripStoreLive
  vanSheet: TripStoreVanSheet
  departedAt?: number
  arrivedAt?: number
  endedAt?: number
  visitedCount: number
  siteCount: number
  /** Part installs and incident steps, oldest first, for the Trip tab log. */
  events?: TripStoreEvent[]
}

/** A van event in the Trip tab log; `mile` places it between sites. */
export type TripStoreEvent = { at: number; mile: number; text: string }

/**
 * One posted narrative line for the Trip tab (ADR 0256). `speaker` is a still
 * portrait baked when the line was spoken, so the tab does not re-read the roster.
 * `at` is when the beat posted (ADR 0273); the room export prints it, the Trip tab
 * ignores it, and the joined `Name:` recap string does not include it.
 */
export type TripStoreNarrativeLine = {
  text: string
  speaker?: {
    name: string
    icon?: string
    imageUrl?: string
  }
  /** Epoch ms when this beat posted (ADR 0273). */
  at?: number
}

const MS_PER_HOUR = 3_600_000

/** Client-side mirror of `ledger.project` on the emitted anchor, clamped to the route. */
export function interpolateVanMile(
  trip: Pick<TripStore, "van" | "routeMiles">,
  now: number,
): number {
  const hours = Math.max(0, now - trip.van.anchorAt) / MS_PER_HOUR
  return Math.min(trip.routeMiles, trip.van.anchorMile + trip.van.mph * hours)
}

/** Where a refill's climb stands at `now` (clamped to the window). */
export function refillGallonsAt(refill: TripStoreRefill, tank: number, now: number): number {
  const span = refill.endsAt - refill.startedAt
  const progress = span > 0 ? Math.min(1, Math.max(0, (now - refill.startedAt) / span)) : 1
  return refill.fromGallons + (tank - refill.fromGallons) * progress
}

/** Gallons in the tank at `now`, from the emitted anchors (never below zero). */
export function interpolateFuelGallons(trip: Pick<TripStore, "van" | "fuel">, now: number): number {
  const hours = Math.max(0, now - trip.fuel.anchorAt) / MS_PER_HOUR
  const burned = trip.van.mph * hours * trip.fuel.gallonsPerMile
  return Math.max(0, trip.fuel.anchorGallons - burned)
}

/**
 * Plugin component store fields road-trip publishes. The first
 * `ensurePluginComponentActor` call for a plugin wins for the room, so every
 * subscriber (the component schema and the road-trip poll theme) passes this
 * full list.
 */
export const TRIP_STORE_KEYS = [
  "tripActive",
  "trip",
  "tripPool",
  "tripPoolOpen",
  "tripProgress",
  "tripEta",
  "tripNextSite",
  "tripFuel",
  "tripWarnings",
] as const
