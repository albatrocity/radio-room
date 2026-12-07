import { isDestination, sortedSites } from "./derive"
import type {
  ChoiceOption,
  EventFamily,
  EventResolution,
  IncidentId,
  TripEvent,
  TripMap,
  TripSite,
} from "./schema"
import { compileVan, itemsResolving } from "./van"
import { conditionHolds, type ConditionFacts } from "./conditions"
import { BOOK_BUFFS, type BookSeries, type VanKnowledge } from "./books"

/**
 * Trip events (ADR 0228): authored data compiled to a short step list, run one
 * step at a time by the trip engine. Every step ends on its own (D22); items
 * make an incident shorter or cheaper. Pure, so Game Studio estimates costs
 * from it.
 */

export type IncidentFundPurpose = "roadside" | "tow" | "repair" | "delivery"

/** A room vote compiled from a `choice` resolution (ADR 0222). */
export type IncidentChoice = {
  question: string
  /** Option id that wins on a tie, a timeout, or a missed poll. */
  default: string
  options: ChoiceOption[]
  /** How long the vote stays open. */
  ms: number
}

export const DEFAULT_CHOICE_MS = 60_000

export type IncidentStep =
  /**
   * Not a blocker: the van crawls under a speed factor; `resolvesWith` items end it
   * early. A hosted `choice` opens with it, and the step ends once both the
   * slowdown and the vote are over.
   */
  | {
      kind: "slow"
      label: string
      factor: number
      ms: number
      resolvesWith?: string[]
      choice?: IncidentChoice
    }
  /**
   * The room votes; the winner's outcomes apply. `holds`: the van waits on the
   * shoulder (a `stop` event); otherwise it keeps driving.
   */
  | { kind: "choice"; label: string; ms: number; holds: boolean; choice: IncidentChoice }
  /** The van waits; using one of `resolvesWith` (item short ids) ends the incident. */
  | { kind: "window"; label: string; ms: number; resolvesWith: string[] }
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
   * fills when the incident clears.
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
    name: "Traffic jam",
    icon: "🚗",
    family: "jam",
    effect: { kind: "slow", factor: INCIDENT_TIMING.jamFactor, label: "Stuck in traffic" },
    durationMinutes: INCIDENT_TIMING.jamMs / 60_000,
    resolution: [{ kind: "item" }],
    beats: [
      { at: "arrival", narrative: "Hit some traffic. The van crawls along." },
      { at: "departure", narrative: "Traffic clears. Back to cruising speed." },
    ],
  },
  "blown-tire": {
    name: "Blown tire",
    icon: "🛞",
    family: "flat",
    effect: { kind: "stop" },
    resolution: [
      { kind: "item", windowMinutes: INCIDENT_TIMING.flatWindowMs / 60_000 },
      { kind: "fund", purpose: "roadside" },
      {
        kind: "wait",
        minutes: INCIDENT_TIMING.roadsideWaitMs / 60_000,
        label: "Changing the tire",
        status: "Fixing the flat",
      },
    ],
    beats: [{ at: "arrival", narrative: "BANG. The van limps onto the shoulder." }],
  },
  "engine-failure": {
    name: "Engine failure",
    icon: "🔧",
    family: "engine",
    effect: { kind: "stop" },
    resolution: [{ kind: "tow" }],
    beats: [{ at: "arrival", narrative: "Smoke from under the hood. The van coasts to a stop." }],
  },
  "out-of-gas": {
    name: "Out of gas",
    icon: "⛽",
    trigger: "fuel",
    family: "none",
    effect: { kind: "stop" },
    resolution: [{ kind: "refuel" }],
    beats: [
      { at: "arrival", narrative: "The engine sputters and dies. Time to call for fuel." },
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
export function mileEvents(map: Pick<TripMap, "events">): (TripEvent & { mile: number })[] {
  return (map.events ?? []).filter(
    (event): event is TripEvent & { mile: number } =>
      eventTrigger(event) === "mile" && event.mile !== undefined,
  )
}

/**
 * What an empty tank starts: the map's first `fuel` event whose `when` holds
 * (ADR 0248), else the built-in Out of Gas. Without `facts`, conditions are
 * ignored and the first `fuel` event wins (authoring previews).
 */
export function fuelEvent(map: Pick<TripMap, "events">, facts?: ConditionFacts): TripEvent {
  return (
    (map.events ?? []).find(
      (e) => eventTrigger(e) === "fuel" && (!facts || conditionHolds(e.when, facts)),
    ) ?? builtInEvent("out-of-gas")
  )
}

/** Whether running `event` fills the tank (it has a `refuel` resolution). */
export function eventRefuels(event: Pick<TripEvent, "resolution">): boolean {
  return (event.resolution ?? []).some((entry) => entry.kind === "refuel")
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

export type IncidentStepContext = {
  /** Van mile when the incident starts (picks the Mechanic ahead). */
  mile: number
  /** Installed part short ids. */
  parts: readonly string[]
  /** Van books read this trip (ADR 0228). */
  knowledge?: VanKnowledge
  /** Extra immunities from live `van-effect` grants (ADR 0251). */
  immunities?: EventFamily[]
  /** Live headway grant folded with any installed horn (ADR 0251). */
  headway?: { factor: number; durationScale: number } | null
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

/** Best of an installed horn and a live headway grant (highest crawl, shortest share). */
function foldHeadway(
  part: { factor: number; durationScale: number } | null,
  grant: { factor: number; durationScale: number } | null,
): { factor: number; durationScale: number } | null {
  if (!part && !grant) return null
  return {
    factor: Math.max(part?.factor ?? 0, grant?.factor ?? 0),
    durationScale: Math.min(part?.durationScale ?? 1, grant?.durationScale ?? 1),
  }
}

function fundBaseCost(map: TripMap, purpose: IncidentFundPurpose): number {
  if (purpose === "delivery") return deliveryBaseCost(map)
  return INCIDENT_COSTS[purpose]
}

function resolutionSteps(
  map: TripMap,
  entry: EventResolution,
  { mile }: IncidentStepContext,
): IncidentStep[] {
  const t = INCIDENT_TIMING
  switch (entry.kind) {
    case "item":
      return []
    case "choice":
      return [
        {
          kind: "choice",
          label: entry.question,
          ms: choiceOf(entry).ms,
          holds: true,
          choice: choiceOf(entry),
        },
      ]
    case "fund":
      return [
        {
          kind: "fund",
          purpose: entry.purpose,
          baseCost: entry.baseCost ?? fundBaseCost(map, entry.purpose),
          provider: entry.provider ?? FUND_DEFAULTS[entry.purpose].provider,
          waivable: entry.waivable ?? FUND_DEFAULTS[entry.purpose].waivable,
        },
      ]
    case "wait":
      return [
        {
          kind: "wait",
          label: entry.label ?? "Waiting",
          ms: minutesMs(entry.minutes),
          ...(entry.status ? { status: entry.status } : {}),
        },
      ]
    case "tow": {
      const repairCost = entry.repairCost ?? INCIDENT_COSTS.repair
      const repairMs = entry.repairMinutes !== undefined ? minutesMs(entry.repairMinutes) : t.repairMs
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
          baseCost: entry.towCost ?? INCIDENT_COSTS.tow,
          provider: FUND_DEFAULTS.tow.provider,
          waivable: true,
        },
        {
          kind: "wait",
          label: "Waiting for the tow truck",
          ms: entry.towWaitMinutes !== undefined ? minutesMs(entry.towWaitMinutes) : t.towTruckWaitMs,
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
          baseCost: deliveryBaseCost(map, entry.fee, entry.pricePerGallon),
          provider: FUND_DEFAULTS.delivery.provider,
          waivable: false,
        },
        {
          kind: "wait",
          label: "Waiting for the fuel truck",
          ms: entry.waitMinutes !== undefined ? minutesMs(entry.waitMinutes) : t.deliveryWaitMs,
          status: entry.status ?? "Refuelling",
          refills: true,
        },
      ]
  }
}

function choiceOf(entry: Extract<EventResolution, { kind: "choice" }>): IncidentChoice {
  return {
    question: entry.question,
    default: entry.default,
    options: entry.options,
    ms: entry.seconds !== undefined ? entry.seconds * 1000 : DEFAULT_CHOICE_MS,
  }
}

/** The event's first `choice` resolution, if any. */
export function eventChoice(event: Pick<TripEvent, "resolution">): IncidentChoice | undefined {
  const entry = (event.resolution ?? []).find((e) => e.kind === "choice")
  return entry?.kind === "choice" ? choiceOf(entry) : undefined
}

/**
 * The concrete steps for `event` here and now. Empty when the event has no
 * effect (it only narrates) or a part makes the van immune to its family.
 * Exception (ADR 0222): an event with no effect and a `choice` compiles to that
 * choice alone; the van keeps driving while the room votes.
 */
export function compileEventSteps(
  map: TripMap,
  event: TripEvent,
  ctx: IncidentStepContext,
): IncidentStep[] {
  const effect = event.effect
  if (!effect) {
    const choice = eventChoice(event)
    return choice
      ? [{ kind: "choice", label: choice.question, ms: choice.ms, holds: false, choice }]
      : []
  }
  const family = event.family ?? "none"
  const van = compileVan(ctx.parts)
  const immunities = [...van.immunities, ...(ctx.immunities ?? [])]
  if (immunities.includes(family)) return []
  const chain = event.resolution ?? []
  const itemsOf = (entry: Extract<EventResolution, { kind: "item" }>) =>
    entry.items ?? itemsResolving(family)
  const steps: IncidentStep[] = []
  // A slowdown hosts the event's choice; the van crawls while the room votes.
  const hosted = effect.kind === "slow" ? eventChoice(event) : undefined
  if (effect.kind === "slow") {
    const jam =
      family === "jam"
        ? foldHeadway(van.jam, ctx.headway ?? null)
        : null
    const drivingFactor =
      family === "jam" && (ctx.knowledge?.["defensive-driving"] ?? 0) >= 1
        ? BOOK_BUFFS.defensiveDrivingJamFactor
        : 0
    const resolvesWith = Array.from(
      new Set(chain.flatMap((entry) => (entry.kind === "item" ? itemsOf(entry) : []))),
    )
    steps.push({
      kind: "slow",
      label: effect.label ?? "Slowed down",
      factor: Math.max(effect.factor, jam?.factor ?? 0, drivingFactor),
      ms: Math.round(minutesMs(event.durationMinutes ?? 0) * (jam?.durationScale ?? 1)),
      ...(resolvesWith.length > 0 ? { resolvesWith } : {}),
      ...(hosted ? { choice: hosted } : {}),
    })
  }
  for (const entry of chain) {
    if (entry.kind === "choice" && effect.kind === "slow") continue
    if (entry.kind === "item") {
      if (effect.kind !== "stop") continue
      steps.push({
        kind: "window",
        label: entry.label ?? "Waiting on the shoulder",
        ms: minutesMs(entry.windowMinutes ?? INCIDENT_TIMING.flatWindowMs / 60_000),
        resolvesWith: itemsOf(entry),
      })
      continue
    }
    steps.push(...resolutionSteps(map, entry, ctx))
  }
  const mechanics = family === "engine" ? (ctx.knowledge?.mechanics ?? 0) : 0
  const timeScale = BOOK_BUFFS.mechanicsTimeScale[mechanics]
  if (timeScale === undefined) return steps
  return steps.map((step) =>
    step.kind === "wait" ? { ...step, ms: Math.round(step.ms * timeScale) } : step,
  )
}

const SERIES_BY_FAMILY: Partial<Record<string, BookSeries>> = {
  jam: "defensive-driving",
  engine: "mechanics",
}

/**
 * The van book that changed `event`'s steps here and now, so its readers get
 * credit. Null when no book applies, or a part already does better (the horn
 * beats Defensive Driving).
 */
export function knowledgeCredit(
  map: TripMap,
  event: TripEvent,
  ctx: IncidentStepContext,
): BookSeries | null {
  const series = SERIES_BY_FAMILY[event.family ?? "none"]
  if (!series || !ctx.knowledge?.[series]) return null
  const withBook = compileEventSteps(map, event, ctx)
  const without = compileEventSteps(map, event, {
    mile: ctx.mile,
    parts: ctx.parts,
    ...(ctx.immunities ? { immunities: ctx.immunities } : {}),
    ...(ctx.headway !== undefined ? { headway: ctx.headway } : {}),
  })
  return JSON.stringify(withBook) === JSON.stringify(without) ? null : series
}

/** The concrete steps for a built-in incident here and now; empty when a part makes the van immune. */
export function incidentSteps(
  map: TripMap,
  incident: IncidentId,
  ctx: IncidentStepContext,
): IncidentStep[] {
  return compileEventSteps(map, builtInEvent(incident), ctx)
}

export type IncidentCostLine = {
  purpose: IncidentFundPurpose
  provider: string
  cost: number
  /** The AAA Card covers it. */
  waivable: boolean
}

/** Fund steps `event` would charge at `mile` with no parts, scaled by `costScale`. */
export function eventCostEstimate(
  map: TripMap,
  event: TripEvent,
  mile: number,
  costScale = 1,
): IncidentCostLine[] {
  return compileEventSteps(map, event, { mile, parts: [] }).flatMap((step) =>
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

/** Fund steps a built-in incident would charge at `mile` with no parts, scaled by `costScale`. */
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

function liftLegacySite(raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw
  const site = raw as Record<string, unknown>
  const hasLegacy =
    "narrative" in site ||
    "narrativeVariant" in site ||
    "narrativeCases" in site ||
    "onVisit" in site ||
    "departNarrative" in site ||
    "departNarrativeVariant" in site ||
    "departNarrativeCases" in site ||
    "onDepart" in site
  if (!hasLegacy) return raw

  const {
    narrative,
    narrativeVariant,
    narrativeCases,
    onVisit,
    departNarrative,
    departNarrativeVariant,
    departNarrativeCases,
    onDepart,
    beats: existingBeats,
    ...rest
  } = site

  const lifted: Record<string, unknown>[] = Array.isArray(existingBeats)
    ? [...(existingBeats as Record<string, unknown>[])]
    : []

  const addMoment = (
    at: "arrival" | "departure",
    text: unknown,
    variant: unknown,
    cases: unknown,
    outcomes: unknown,
  ) => {
    const caseList = Array.isArray(cases)
      ? (cases as Record<string, unknown>[]).filter((c) => c && typeof c === "object")
      : []
    if (typeof text === "string" && text.length > 0) {
      const beat: Record<string, unknown> = { at, narrative: text }
      if (variant !== undefined) beat.narrativeVariant = variant
      if (caseList.length > 0) {
        const conds = caseList.map((c) => c.when).filter((w) => w !== undefined)
        if (conds.length === 1) beat.when = { not: conds[0] }
        else if (conds.length > 1) beat.when = { not: { any: conds } }
      }
      lifted.push(beat)
    }
    for (const c of caseList) {
      const beat: Record<string, unknown> = { at }
      if (c.when !== undefined) beat.when = c.when
      if (c.text !== undefined) beat.narrative = c.text
      const v = c.variant ?? variant
      if (v !== undefined) beat.narrativeVariant = v
      lifted.push(beat)
    }
    if (Array.isArray(outcomes) && outcomes.length > 0) {
      lifted.push({ at, outcomes })
    }
  }

  addMoment("arrival", narrative, narrativeVariant, narrativeCases, onVisit)
  addMoment("departure", departNarrative, departNarrativeVariant, departNarrativeCases, onDepart)

  return lifted.length > 0 ? { ...rest, beats: lifted } : rest
}

function liftLegacyEvent(raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw
  const event = raw as Record<string, unknown>
  const rawBeats = Array.isArray(event.beats) ? (event.beats as Record<string, unknown>[]) : null
  const hasLegacyBeat = Boolean(rawBeats?.some((b) => b && typeof b === "object" && "atMinutes" in b))
  const hasLegacy =
    "narrative" in event ||
    "narrativeVariant" in event ||
    "outcomes" in event ||
    "clearedNarrative" in event ||
    hasLegacyBeat
  if (!hasLegacy) return raw

  const { narrative, narrativeVariant, outcomes, clearedNarrative, beats: _old, ...rest } = event
  const lifted: Record<string, unknown>[] = []

  const hasStartText = typeof narrative === "string" && narrative.length > 0
  const hasStartOutcomes = Array.isArray(outcomes) && outcomes.length > 0
  if (hasStartText || hasStartOutcomes) {
    const startBeat: Record<string, unknown> = { at: "arrival" }
    if (hasStartText) startBeat.narrative = narrative
    if (narrativeVariant !== undefined && hasStartText) startBeat.narrativeVariant = narrativeVariant
    if (hasStartOutcomes) startBeat.outcomes = outcomes
    lifted.push(startBeat)
  }

  for (const beat of rawBeats ?? []) {
    if (beat && typeof beat === "object" && "atMinutes" in beat && !("at" in beat)) {
      const { atMinutes, ...beatRest } = beat
      lifted.push({ at: atMinutes, ...beatRest })
    } else if (beat && typeof beat === "object") {
      lifted.push(beat)
    }
  }

  if (typeof clearedNarrative === "string" && clearedNarrative.length > 0) {
    lifted.push({ at: "departure", narrative: clearedNarrative })
  }

  return lifted.length > 0 ? { ...rest, beats: lifted } : rest
}

/**
 * Lift legacy trip maps (ADR 0228 `scriptedEvents`, ADR 0245 split site/event
 * narrative and outcome fields) into the current schema.
 */
export function liftLegacyTripMap<T>(raw: T): T {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw
  let record = raw as Record<string, unknown>
  if ("scriptedEvents" in record) {
    const { scriptedEvents, ...rest } = record
    if (Array.isArray(scriptedEvents) && rest.events === undefined) {
      const lifted = scriptedEvents.map((legacy: unknown) => {
        const { id, atMile, incident } = (legacy ?? {}) as Record<string, unknown>
        if (typeof incident === "string" && isIncidentPresetId(incident) && typeof id === "string") {
          const event = eventFromPreset(incident, id)
          return { ...event, mile: atMile }
        }
        return { id, mile: atMile }
      })
      record = { ...rest, events: lifted }
    } else {
      record = rest
    }
  }
  const sites = Array.isArray(record.sites) ? record.sites.map(liftLegacySite) : record.sites
  const events = Array.isArray(record.events) ? record.events.map(liftLegacyEvent) : record.events
  if (sites === record.sites && events === record.events && record === raw) return raw
  return {
    ...record,
    ...(sites !== undefined ? { sites } : {}),
    ...(events !== undefined ? { events } : {}),
  } as T
}
