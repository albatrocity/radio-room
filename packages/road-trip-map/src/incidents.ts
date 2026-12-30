import { conditionHolds, type ConditionFacts } from "./conditions"
import { isDestination, sortedSites } from "./derive"
import { towTimeScale } from "./gear"
import {
  isStepOutcome,
  type IncidentFundPurpose,
  type IncidentId,
  type StepOutcome,
  type StoryBeat,
  type TripEvent,
  type TripMap,
  type TripSite,
  type TripOutcome,
} from "./schema"
import { beatOutcomes, mapEvents } from "./stops"
import { BOOK_IDS, type VanKnowledge } from "./books"
import { VAN_ITEM_IDS } from "./van"

/**
 * Trip events (ADR 0228, 0295): the built-in incidents, and the steps an
 * event's `charge`, `wait`, `tow`, and `refuel` outcomes expand to. Pure, so
 * Game Studio estimates costs from it.
 */

export type { IncidentFundPurpose }

/** Something that holds the van for a while and then ends on its own (D22). */
export type IncidentStep =
  /** A cost step (D15). `waivable`: a AAA Card covers it. */
  | {
      kind: "fund"
      purpose: IncidentFundPurpose
      baseCost: number
      provider: string
      waivable: boolean
    }
  /**
   * `status` is the headline once help is on the way ("Refuelling",
   * "Fixing the flat"). The strip keeps the event name and shows this beside
   * the countdown. `refills`: the gauge climbs across the wait and the tank
   * fills when the event clears.
   */
  | { kind: "wait"; label: string; ms: number; status?: string; refills?: true }
  /** Tow the van to a Mechanic: engine off, no fuel burns. The Mechanic's shop opens on arrival. */
  | { kind: "tow"; label: string; siteId: string }

export const INCIDENT_TIMING = {
  jamFactor: 0.4,
  jamMs: 8 * 60_000,
  flatWindowMs: 60_000,
  roadsideWaitMs: 90_000,
  towTruckWaitMs: 60_000,
  repairMs: 2 * 60_000,
  deliveryWaitMs: 2 * 60_000,
  /** Tow speed as a share of the route's base speed. */
  towSpeedShare: 0.75,
} as const

/** Unscaled costs; each fund step charges `base × costScale` (D15). */
export const INCIDENT_COSTS = {
  roadside: 40,
  tow: 60,
  repair: 100,
  deliveryFee: 30,
  deliveryPricePerGallon: 10,
} as const

/** An event preset: everything but the id and mile, which the designer sets. */
export type TripEventPresetBody = Omit<TripEvent, "id" | "mile" | "presetId">

/** The built-in incidents. Hosts trigger the first three; Out of Gas follows an empty tank. */
export const INCIDENT_PRESETS: Record<IncidentId, TripEventPresetBody> = {
  "traffic-jam": {
    kind: "event",
    name: "Traffic jam",
    icon: "🚗",
    beats: [
      {
        at: "arrival",
        narrative: "Hit some traffic. The van crawls along.",
        outcomes: [
          {
            kind: "challenge",
            id: "jam",
            label: "Stuck in traffic",
            pace: INCIDENT_TIMING.jamFactor,
            holdUntilMinutes: INCIDENT_TIMING.jamMs / 60_000,
            gear: [VAN_ITEM_IDS.cbRadio, VAN_ITEM_IDS.horn, BOOK_IDS.defensiveDriving],
          },
        ],
      },
      { at: "departure", narrative: "Traffic clears. Back to cruising speed." },
    ],
  },
  "blown-tire": {
    kind: "event",
    name: "Blown tire",
    icon: "🛞",
    beats: [
      {
        at: "arrival",
        narrative: "BANG. The van limps onto the shoulder.",
        outcomes: [
          {
            kind: "challenge",
            id: "flat",
            label: "Waiting on the shoulder",
            holdUntilMinutes: INCIDENT_TIMING.flatWindowMs / 60_000,
            gear: [VAN_ITEM_IDS.fixAFlat, VAN_ITEM_IDS.tires],
            onExpire: {
              outcomes: [
                { kind: "charge", purpose: "roadside" },
                {
                  kind: "wait",
                  minutes: INCIDENT_TIMING.roadsideWaitMs / 60_000,
                  label: "Changing the tire",
                  status: "Fixing the flat",
                },
              ],
            },
          },
        ],
      },
    ],
  },
  "engine-failure": {
    kind: "event",
    name: "Engine failure",
    icon: "🔧",
    beats: [
      {
        at: "arrival",
        narrative: "Smoke from under the hood. The van coasts to a stop.",
        outcomes: [{ kind: "tow", gear: [BOOK_IDS.basicMechanics, BOOK_IDS.advancedMechanics] }],
      },
    ],
  },
  "out-of-gas": {
    kind: "event",
    name: "Out of gas",
    icon: "⛽",
    trigger: "fuel",
    beats: [
      {
        at: "arrival",
        narrative: "The engine sputters and dies. Time to call for fuel.",
        outcomes: [{ kind: "refuel" }],
      },
      { at: "departure", narrative: "Fuel's in. Full tank." },
    ],
  },
}

export const INCIDENT_PRESET_IDS = Object.keys(INCIDENT_PRESETS) as IncidentId[]

export function isIncidentPresetId(id: string): id is IncidentId {
  return id in INCIDENT_PRESETS
}

/** Instantiate a preset with a unique id; `mile` events also get a mile. */
export function eventFromPreset(presetId: IncidentId, id: string, mile?: number): TripEvent {
  const event: TripEvent = { ...structuredClone(INCIDENT_PRESETS[presetId]), id, presetId }
  if (mile !== undefined && (event.trigger ?? "mile") === "mile") event.mile = mile
  return event
}

/** A built-in incident as an event (host triggers, the default Out of Gas). */
export function builtInEvent(presetId: IncidentId): TripEvent {
  return eventFromPreset(presetId, presetId)
}

export function eventTrigger(event: Pick<TripEvent, "trigger">): "mile" | "fuel" {
  return event.trigger ?? "mile"
}

/** Map events that fire at a mile, in authored order. */
export function mileEvents(map: Pick<TripMap, "stops">): (TripEvent & { mile: number })[] {
  return mapEvents(map).filter(
    (event): event is TripEvent & { mile: number } =>
      eventTrigger(event) === "mile" && event.mile !== undefined,
  )
}

/**
 * What an empty tank starts: the map's first `fuel` event whose `when` holds
 * (ADR 0248), else the built-in Out of Gas. Without `facts`, conditions are
 * ignored and the first `fuel` event wins (authoring previews).
 */
export function fuelEvent(map: Pick<TripMap, "stops">, facts?: ConditionFacts): TripEvent {
  return (
    mapEvents(map).find(
      (e) => eventTrigger(e) === "fuel" && (!facts || conditionHolds(e.when, facts)),
    ) ?? builtInEvent("out-of-gas")
  )
}

/** Every step outcome `beats` can reach, nested ones included. */
export function stepOutcomes(beats: readonly StoryBeat[] | undefined): StepOutcome[] {
  return beatOutcomes(beats).flatMap(({ outcome }) => (isStepOutcome(outcome) ? [outcome] : []))
}

/**
 * Whether anything on `event` can hold the van or keep the event going: a set
 * stop time, a challenge, a poll, or a step. One with none only narrates.
 */
export function eventCanHold(event: Pick<TripEvent, "beats" | "parkMinutes">): boolean {
  return (
    event.parkMinutes !== undefined ||
    beatOutcomes(event.beats).some(
      ({ outcome }) =>
        outcome.kind === "challenge" || outcome.kind === "poll" || isStepOutcome(outcome),
    )
  )
}

export type EventMotion = "passes" | "polls" | "crawls" | "holds"

/**
 * What an event does to the van, for the designer (ADR 0295). A poll alone
 * never stops it: the room votes while the van drives on.
 */
export function eventMotion(event: Pick<TripEvent, "beats" | "parkMinutes">): EventMotion {
  if (!eventCanHold(event)) return "passes"
  const outcomes = beatOutcomes(event.beats).map(({ outcome }) => outcome)
  const crawls = outcomes.some((o) => o.kind === "challenge" && o.pace !== undefined)
  if (crawls) return "crawls"
  const holds =
    event.parkMinutes !== undefined ||
    outcomes.some((o) => o.kind === "challenge" || isStepOutcome(o))
  return holds ? "holds" : "polls"
}

/** Nearest Mechanic past `mile` (never the destination). */
export function nearestMechanicAhead(map: TripMap, mile: number): TripSite | undefined {
  return sortedSites(map).find(
    (site) => site.mile > mile && site.services?.mechanic === true && !isDestination(site),
  )
}

/** Fuel delivery: a full tank at the delivery price plus the fee. */
export function deliveryBaseCost(
  map: TripMap,
  fee: number = INCIDENT_COSTS.deliveryFee,
  pricePerGallon: number = INCIDENT_COSTS.deliveryPricePerGallon,
): number {
  return fee + Math.ceil(map.tuning.tankGallons * pricePerGallon)
}

export type StepContext = {
  /** Van mile when the step is added (picks the Mechanic ahead). */
  mile: number
  /** Van books read this trip (ADR 0228). */
  knowledge?: VanKnowledge
}

/** Whether an AAA card covers a charge: as authored, else by purpose. */
export function chargeWaivable(
  charge: Pick<Extract<TripOutcome, { kind: "charge" }>, "purpose" | "waivable">,
): boolean {
  return charge.waivable ?? FUND_DEFAULTS[charge.purpose].waivable
}

const FUND_DEFAULTS: Record<IncidentFundPurpose, { provider: string; waivable: boolean }> = {
  roadside: { provider: "roadside service", waivable: true },
  tow: { provider: "the tow truck", waivable: true },
  repair: { provider: "a mobile mechanic", waivable: false },
  delivery: { provider: "the fuel truck", waivable: false },
}

function minutesMs(minutes: number): number {
  return Math.round(minutes * 60_000)
}

function fundBaseCost(map: TripMap, purpose: IncidentFundPurpose): number {
  if (purpose === "delivery") return deliveryBaseCost(map)
  return INCIDENT_COSTS[purpose]
}

/** The concrete steps for one outcome, here and now. */
export function outcomeSteps(
  map: TripMap,
  outcome: StepOutcome,
  { mile, knowledge }: StepContext,
): IncidentStep[] {
  const t = INCIDENT_TIMING
  switch (outcome.kind) {
    case "charge":
      return [
        {
          kind: "fund",
          purpose: outcome.purpose,
          baseCost: outcome.baseCost ?? fundBaseCost(map, outcome.purpose),
          provider: outcome.provider ?? FUND_DEFAULTS[outcome.purpose].provider,
          waivable: chargeWaivable(outcome),
        },
      ]
    case "wait":
      return [
        {
          kind: "wait",
          label: outcome.label ?? "Waiting",
          ms: minutesMs(outcome.minutes),
          ...(outcome.status ? { status: outcome.status } : {}),
        },
      ]
    case "tow": {
      const { scale } = towTimeScale(outcome, knowledge)
      const waitMs = (minutes: number | undefined, fallback: number) =>
        Math.round((minutes !== undefined ? minutesMs(minutes) : fallback) * scale)
      const repairCost = outcome.repairCost ?? INCIDENT_COSTS.repair
      const repairMs = waitMs(outcome.repairMinutes, t.repairMs)
      const mechanic = nearestMechanicAhead(map, mile)
      if (!mechanic) {
        return [
          {
            kind: "fund",
            purpose: "repair",
            baseCost: repairCost,
            provider: FUND_DEFAULTS.repair.provider,
            waivable: false,
          },
          { kind: "wait", label: "Repairs on the shoulder", ms: repairMs },
        ]
      }
      return [
        {
          kind: "fund",
          purpose: "tow",
          baseCost: outcome.towCost ?? INCIDENT_COSTS.tow,
          provider: FUND_DEFAULTS.tow.provider,
          waivable: true,
        },
        {
          kind: "wait",
          label: "Waiting for the tow truck",
          ms: waitMs(outcome.towWaitMinutes, t.towTruckWaitMs),
        },
        { kind: "tow", label: `Towing to ${mechanic.name}`, siteId: mechanic.id },
        {
          kind: "fund",
          purpose: "repair",
          baseCost: repairCost,
          provider: mechanic.name,
          waivable: false,
        },
        { kind: "wait", label: `Repairs at ${mechanic.name}`, ms: repairMs },
      ]
    }
    case "refuel":
      return [
        {
          kind: "fund",
          purpose: "delivery",
          baseCost: deliveryBaseCost(map, outcome.fee, outcome.pricePerGallon),
          provider: FUND_DEFAULTS.delivery.provider,
          waivable: false,
        },
        {
          kind: "wait",
          label: "Waiting for the fuel truck",
          ms: outcome.waitMinutes !== undefined ? minutesMs(outcome.waitMinutes) : t.deliveryWaitMs,
          status: outcome.status ?? "Refuelling",
          refills: true,
        },
      ]
  }
}

export type IncidentCostLine = {
  purpose: IncidentFundPurpose
  provider: string
  cost: number
  /** The AAA Card covers it. */
  waivable: boolean
}

/** Everything `event` can charge at `mile` when nothing helps, scaled by `costScale`. */
export function eventCostEstimate(
  map: TripMap,
  event: TripEvent,
  mile: number,
  costScale = 1,
): IncidentCostLine[] {
  const steps = stepOutcomes(event.beats).flatMap((outcome) => outcomeSteps(map, outcome, { mile }))
  return steps.flatMap((step) =>
    step.kind === "fund"
      ? [
          {
            purpose: step.purpose,
            provider: step.provider,
            cost: Math.round(step.baseCost * costScale),
            waivable: step.waivable,
          },
        ]
      : [],
  )
}

/** Fund steps a built-in incident can charge at `mile` when nothing helps, scaled by `costScale`. */
export function incidentCostEstimate(
  map: TripMap,
  incident: IncidentId,
  mile: number,
  costScale = 1,
): IncidentCostLine[] {
  return eventCostEstimate(map, builtInEvent(incident), mile, costScale)
}

/** Fund copy per purpose: "Roadside service", "Tow", … */
export const FUND_PURPOSE_LABELS: Record<IncidentFundPurpose | "gas", string> = {
  gas: "Gas",
  roadside: "Roadside service",
  tow: "Tow",
  repair: "Repairs",
  delivery: "Fuel delivery",
}

/** A levy rate as the share of each wallet ("1.2%"), as players see it in levy notices (D16). */
export function formatShare(rate: number): string {
  const percent = rate * 100
  if (percent >= 10) return `${Math.round(percent)}%`
  return `${Math.max(0.1, Math.round(percent * 10) / 10)}%`
}

/**
 * Share of every wallet an automatic levy of `cost` takes from a room holding
 * `walletsTotal` coins in all (D16: everyone pays the same percentage). 1 = the
 * room can't cover it and pays everything. 0 when nothing is charged.
 */
export function levyRate(cost: number, walletsTotal: number): number {
  if (cost <= 0) return 0
  if (walletsTotal <= 0) return 1
  return Math.min(1, cost / walletsTotal)
}
