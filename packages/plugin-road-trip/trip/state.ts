import type {
  BookSeries,
  FundsMode,
  IncidentStep,
  PartSlot,
  PathLeg,
  TripFundPurpose,
  TripMap,
  TripStoreNarrativeLine,
  TripStoreRefill,
  VanKnowledge,
  ConditionFacts,
} from "@repo/road-trip-map"
import {
  BOOK_SERIES,
  beatRunFacts,
  keyItemFacts,
  baseGallonsPerMile,
  compileVan,
  INCIDENT_TIMING,
  isOptionalSite,
  mapSites,
  PART_SLOTS,
  productOf,
  refillGallonsAt,
  routeMiles,
  START_LEG,
  vanPart,
} from "@repo/road-trip-map"
import type { KeyItemSource } from "./flow/events"
import type { JunctionPhase, LayerPhase, SitePhase, VotePhase } from "./flow/machines"
import { project, type Leg, type LegRates } from "./ledger"

export type { JunctionPhase, LayerPhase, SitePhase, VotePhase } from "./flow/machines"

export type TripStatus = "loaded" | "driving" | "arrived" | "late" | "ended" | "stranded"

export type BlockerKind =
  | "parked"
  | "admin-pause"
  | "no-session"
  | "fund"
  | "incident"
  | "challenge"

export type Blocker = {
  id: string
  kind: BlockerKind
  since: number
  /** Wall-clock expiry (D8); expiries keep running while paused. */
  until?: number
  siteId?: string
  /** `challenge`: the open challenge this hold belongs to (ADR 0274), and its event. */
  challengeId?: string
  eventId?: string
}

/** A speed change while the van crawls through a challenge (ADR 0295). Installed parts compile to factors in `currentRates`. */
export type SpeedFactor = {
  id: string
  factor: number
  until?: number
  source: string
  /** Van tab copy ("Traffic jam"); falls back to `source`. */
  label?: string
}

/**
 * A timed van grant from a `van-effect` outcome (ADR 0251). Separate from
 * incident `speedFactors` so a beat cannot collide with a slowdown's id.
 */
export type VanGrant = {
  id: string
  until: number
  source: string
  /** Van-tab copy. */
  label?: string
} & (
  | { effect: "speed"; factor: number }
  | { effect: "economy"; factor: number }
  /** Challenges that list this part (short id) treat it as fitted (ADR 0295). */
  | { effect: "loan-part"; part: string }
  | { effect: "waive-fee" }
)

export type SkipVotes = { stop: number; skip: number }

/**
 * One room poll's lifecycle (`voteMachine`), for a site exit, a junction, or a
 * story poll. Only `flow/entities/vote.ts` writes it.
 */
export type VoteRuntime = {
  phase: VotePhase
  pollId?: string
  /** Option ids of the open poll, in option order. */
  optionIds?: string[]
  /** Earliest time to retry opening the poll after a conflict. */
  retryAt?: number
  /** Story polls: when the vote ends, set when it's asked so a busy room can't push it back. */
  closesAt?: number
}

/** A site's runtime (`siteMachine`). `phase` and `vote` change only through the trip flow. */
export type SiteRuntime = {
  phase: SitePhase
  revealed: boolean
  vote?: VoteRuntime
  votes?: SkipVotes
  defaulted?: boolean
  visitedAt?: number
  /** When the van pulled away while still driving; its departure beats ran then (ADR 0245). */
  leftAt?: number
  /** Arrival beat narrative(s) that posted, for recap/export (ADR 0245). */
  arrivalNarrative?: string
  /** Same lines with baked speakers, for the Trip tab (ADR 0256). */
  arrivalLines?: TripStoreNarrativeLine[]
  /** Departure beat narrative(s) that posted, for recap/export (ADR 0245). */
  departNarrative?: string
  /** Same lines with baked speakers, for the Trip tab (ADR 0256). */
  departLines?: TripStoreNarrativeLine[]
  /**
   * Elapsed-minute beat narratives that posted while parked, in fire order
   * (ADR 0270). Joined like the arrival recap. Beats that never fired are absent.
   */
  elapsedNarrative?: string
  /** Same lines with baked speakers, for the Trip tab (ADR 0256 / 0270). */
  elapsedLines?: TripStoreNarrativeLine[]
  /**
   * Combined buy-price scale for this stay's shop (ADR 0262). Omitted means 1;
   * `0` means free. Cleared when the van leaves.
   */
  shopPriceScale?: number
}

/** A fork's runtime (`junctionMachine`), keyed by the alternate route's id. */
export type JunctionRuntime = {
  phase: JunctionPhase
  vote?: VoteRuntime
  /** Tally by option order: [take, stay]. */
  votes?: [number, number]
  defaulted?: boolean
}

/** A layer's runtime (`layerMachine`). */
export type LayerRuntime = { phase: LayerPhase; at?: number; by?: string }

/**
 * A key item in the van (ADR 0230), keyed by `map.keyItems` id. Present means
 * held (`keyMachine`'s `held`). Only `flow/entities/van.ts` writes it.
 */
export type KeyItemRuntime = { at: number; by: KeyItemSource }

/** Tank level at the last fill, against the ledger's `gallonsUsed` prefix sum (M2). */
export type FuelFill = {
  gallons: number
  gallonsUsed: number
  /** A fill with no pump time of its own: the gauge climbs across this window instead. */
  shown?: TripStoreRefill
}

export type FuelLevel = "low" | "empty"

/**
 * One cost step (D15). The cost is locked when the step opens. Automatic mode
 * collects straight away and holds the van for a short flavor delay; voluntary
 * mode holds it until the pool's window closes or its goal is met.
 */
export type TripFund = {
  id: string
  purpose: TripFundPurpose
  mode: FundsMode
  /** Gas site, or the Mechanic an incident fund is paid at; absent on the shoulder. */
  siteId?: string
  /** The incident this fund step belongs to (`ActiveIncident.id`). */
  incidentId?: string
  /** Who's being paid, for copy ("the tow truck", "Hank's Garage"). */
  provider?: string
  cost: number
  /** Gallons the step pays for: gas fills on resolve (D18), delivery when the truck arrives. */
  gallons: number
  openedAt: number
  endsAt: number
  /**
   * Automatic mode: set (in a CAS) before any coin moves. While it's set and
   * `collected` isn't, the fund can't resolve, so a levy in flight is never
   * settled as "0 collected".
   */
  levyStartedAt?: number
  /** Automatic mode: what the levy took, once collected. */
  collected?: number
  payers?: number
  rate?: number
  paid?: FundPayment[]
}

export type FundPayment = { userId: string; name: string; amount: number }

export type InstalledPart = { partId: string; userId: string; name: string; at: number }

/** A traveler's level in a book series this trip (ADR 0228). */
export type BookReader = { level: number; name: string; at: number }

/** Series → userId → level. Cleared with the trip. */
export type TripBooks = Partial<Record<BookSeries, Record<string, BookReader>>>

export type IncidentSource = "host" | "scripted" | "fuel"

/**
 * The event holding the incident slot (M4, ADR 0295); the rest wait in
 * `incidentQueue`. It ends once its stop time has passed and no challenge,
 * poll, or step on it is open.
 */
export type ActiveIncident = {
  /** Unique per trip: `incident-<seq>`. */
  id: string
  /** Event id: a built-in preset id (host, default Out of Gas) or the map event's id. */
  incident: string
  source: IncidentSource
  name: string
  icon: string
  startedAt: number
  /** `parkMinutes`: the van stays put until then, and until its polls close. */
  parks?: true
  parkUntil?: number
  /** Steps its outcomes added, in order. They run one at a time. */
  steps: IncidentStep[]
  /** The step running, or the next to run. */
  step: number
  /** `steps[step]` has started; until then it waits for challenges and polls to close. */
  running?: true
  stepStartedAt?: number
  /** Timed steps (`wait`) end on their own then (D22). */
  stepEndsAt?: number
  /** A `refuel` step ran or is queued: the tank fills when the event clears. */
  refuels?: true
  /** A `depart` outcome or the host is ending it: nothing but an open challenge keeps it. */
  leaving?: true
  /** The Mechanic the van was towed to; its shop stays open until the incident ends. */
  atSiteId?: string
  /** Where the tow picked the van up, for the "towed 3 mi" log. */
  towFromMile?: number
  /** Within one transition only: beats are being applied, so nothing may start or end yet. */
  busy?: true
  /** With `busy`: lines for the event's opening sign. */
  notes?: string[]
}

/**
 * `host` names a built-in preset; `scripted` a map event (`eventId`); `fuel`
 * the map's fuel event or the built-in Out of Gas.
 */
export type QueuedIncident = {
  incident: string
  source: IncidentSource
  eventId?: string
  /** Run the built-in event of that id, even when the map has its own. */
  builtIn?: true
}

export type BeatRunTarget = { kind: "site" | "event"; id: string }

/** Timed story beats for a parked site or running event (ADR 0245, 0252). */
export type BeatRun = {
  target: BeatRunTarget
  startedAt: number
  /** Elapsed beat indexes whose `when` held when the stop parked or event started. */
  armed: number[]
  /**
   * Elapsed beat indexes whose `when` reads a story poll (ADR 0252). Armed when
   * that poll closes, if the full `when` then holds.
   */
  waiting?: number[]
  /** Beat indexes already fired. */
  fired: number[]
  /** Winners of story-beat polls on this run (`pollId` → option id). */
  decisions?: Record<string, string>
  /** Open or pending story polls keyed by poll id. */
  votes?: Record<string, VoteRuntime>
  /** Stop challenges on this run (`challengeId` → runtime). Dropped when the stop ends. */
  challenges?: Record<string, ChallengeRuntime>
  /** The incident they belong to; absent for a site or an event that doesn't hold the slot. */
  incidentId?: string
  /** The event ended with timed beats still to come; its departure beats already ran. */
  cleared?: true
}

/** A challenge on a beat run (ADR 0274). */
export type ChallengeRuntime = {
  phase: "open" | "solved" | "expired" | "abandoned"
  openedAt: number
  /** Its time limit; the `expire` threshold for `challengeKey` runs it out. */
  endsAt?: number
  /** The van crawls instead of stopping. */
  crawls?: true
  via?: string
  by?: string
}

export type TripState = {
  version: number
  tripId: string
  seed: number
  status: TripStatus
  map: { id: string; revision: number; hash: string; title: string }
  baseMph: number
  routeMiles: number
  speedFactors: SpeedFactor[]
  /** Timed grants from `van-effect` outcomes (ADR 0251). */
  grants: VanGrant[]
  blockers: Blocker[]
  sites: Record<string, SiteRuntime>
  /** Legs driven so far (ADR 0222); the last is the one the van is on. */
  path: PathLeg[]
  layers: Record<string, LayerRuntime>
  junctions: Record<string, JunctionRuntime>
  departedAt?: number
  arrivedAt?: number
  endedAt?: number
  targetArrivalAt?: number
  /** Scope id of the site shop round currently open (D13). */
  shopScopeId?: string
  /** Base burn (D6: derived from tanks per trip); parts' mpg factors divide it. */
  baseGpm: number
  tankGallons: number
  lastFill: FuelFill
  /** Fuel thresholds already crossed since the last fill (each logs and signs once). */
  fuelFlags: FuelLevel[]
  /** From map tuning; switchable until departure. */
  fundsMode: FundsMode
  fund?: TripFund
  /** One part per slot (D20). */
  parts: Partial<Record<PartSlot, InstalledPart>>
  /** Books understood this trip (ADR 0228); absent until someone reads one. */
  books?: TripBooks
  /** Key items in the van (ADR 0230). A set: each key is held once. */
  keyItems: Record<string, KeyItemRuntime>
  incident?: ActiveIncident
  incidentQueue: QueuedIncident[]
  /** Bumped per incident started, for unique incident ids. */
  incidentSeq: number
  /** Mile event ids already fired this run. */
  scriptedFired: string[]
  beatRuns: BeatRun[]
  /**
   * The leg in force. Lives in state so a transition and its leg commit in
   * one CAS; `trip:legs` is append-only history for the export.
   */
  leg?: Leg
}

export type TripLogEntry = { at: number; mile: number } & TripLogEvent

export type TripLogEvent =
  | { kind: "departed" }
  | {
      kind: "site"
      siteId: string
      name: string
      phase: "revealed" | "poll" | "stopped" | "skipped" | "departed" | "bypassed"
      votes?: SkipVotes
      defaulted?: boolean
    }
  | { kind: "layer"; layerId: string; name: string; phase: "unlocked" | "locked" }
  | {
      kind: "junction"
      routeId: string
      name: string
      phase: "poll" | "take" | "stay" | "taken" | "passed" | "rejoined"
      votes?: [number, number]
      defaulted?: boolean
    }
  | {
      kind: "choice"
      eventId: string
      question: string
      winner: string
      label: string
      votes?: number[]
      defaulted?: boolean
    }
  | { kind: "pause"; reason: "admin" | "no-session" }
  | { kind: "resume"; reason: "admin" | "no-session" }
  | {
      kind: "fund"
      purpose: TripFundPurpose
      mode: FundsMode
      siteId?: string
      /** Gas station or provider name. */
      name: string
      cost: number
      collected: number
      payers: number
      topContributors?: FundPayment[]
      /** Per-payer coins, for the export's Travelers table. */
      paid?: FundPayment[]
      /** Event id of the incident the fund belongs to. */
      incident?: string
      /** The host skipped the step: nothing charged. */
      waived?: boolean
    }
  /** `poured`: a Gas Canister added `gallons` on the road (ADR 0228). */
  | { kind: "fuel"; level: FuelLevel | "filled" | "poured"; gallons: number; name?: string }
  | {
      kind: "incident"
      /** Event id. */
      incident: string
      /** The event's name and icon when it ran (absent on logs written before ADR 0228). */
      name?: string
      icon?: string
      source: IncidentSource
      /**
       * `started` · `noted` (an event that held nothing) · `immune` (a part
       * shrugged it off) · `resolved` (an item ended it) · `aaa` (a AAA Card paid a fee) ·
       * `towed` · `skipped` (host skipped a step) · `cleared` (over).
       */
      step: "started" | "noted" | "immune" | "resolved" | "aaa" | "towed" | "skipped" | "cleared"
      resolvedBy?: { userId: string; name: string; itemId: string }
      /** `immune`: the part that shrugged it off. */
      partId?: string
      /** `cleared`: the tank filled. */
      refueled?: true
      siteId?: string
      siteName?: string
      miles?: number
    }
  | {
      kind: "part-installed"
      partId: string
      slot: PartSlot
      userId: string
      name: string
      replaced?: string
    }
  | {
      kind: "part-removed"
      partId: string
      slot: PartSlot
      userId: string
      name: string
    }
  /** A book read on the trip; `learned` false when it went over the reader's head. */
  | { kind: "book-read"; shortId: string; userId: string; name: string; learned: boolean }
  | {
      kind: "challenge"
      challengeId: string
      siteId?: string
      eventId?: string
      /** The event's name and icon (ADR 0295). */
      name?: string
      icon?: string
      phase: "opened" | "solved" | "expired" | "abandoned"
      via?: string
      by?: string
    }
  | { kind: "enqueue"; title: string; artist: string; placement: "next" | "last" }
  | { kind: "arrived" | "late" | "stranded" | "ended"; deadlineAt?: string }

export const TRIP_STORAGE_KEYS = {
  MAP: "trip:map",
  STATE: "trip:state",
  LEGS: "trip:legs",
  LOG: "trip:log",
  ARMED: "trip:armed",
  SHOP_WARNING: "trip:shop-warning",
  /** Voluntary-mode escrow (`EscrowPoolHelper`); its id is the fund id. */
  POOL: "trip:pool",
} as const

/** Armed durable schedules: id → fire time, so unchanged ones aren't rewritten. */
export type ArmedSchedules = Record<string, number>

export const MAX_LEGS = 5_000
export const MAX_LOG_ENTRIES = 3_000

export type StoredTripMap = { map: TripMap; hash: string; loadedAt: number; loadedBy?: string }

export function createTripState(stored: StoredTripMap, tripId: string, seed: number): TripState {
  const { map } = stored
  const sites: Record<string, SiteRuntime> = {}
  for (const site of mapSites(map)) {
    sites[site.id] = { phase: isOptionalSite(site) ? "ahead" : "stopping", revealed: false }
  }
  return {
    version: 0,
    tripId,
    seed,
    status: "loaded",
    map: { id: map.id, revision: map.revision, hash: stored.hash, title: map.title },
    baseMph: map.route.baseMph,
    routeMiles: routeMiles(map.route),
    speedFactors: [],
    grants: [],
    blockers: [],
    sites,
    path: [START_LEG],
    layers: Object.fromEntries((map.layers ?? []).map((layer) => [layer.id, { phase: "locked" }])),
    junctions: Object.fromEntries(
      (map.routes ?? []).map((route) => [route.id, { phase: "ahead" }]),
    ),
    baseGpm: baseGallonsPerMile(map),
    tankGallons: map.tuning.tankGallons,
    lastFill: { gallons: map.tuning.tankGallons, gallonsUsed: 0 },
    fuelFlags: [],
    fundsMode: map.tuning.funds.mode,
    parts: {},
    keyItems: {},
    incidentQueue: [],
    incidentSeq: 0,
    scriptedFired: [],
    beatRuns: [],
  }
}

/** A site saved before ADR 0222 kept its poll on the site itself. */
type LegacySiteRuntime = SiteRuntime & {
  pollId?: string
  pollOptionIds?: [string, string]
  pollRetryAt?: number
}

function liftLegacySite(runtime: LegacySiteRuntime): SiteRuntime {
  if (!("pollId" in runtime || "pollOptionIds" in runtime || "pollRetryAt" in runtime)) {
    return runtime
  }
  const { pollId, pollOptionIds, pollRetryAt, ...rest } = runtime
  if (runtime.phase === "polling" && pollId) {
    return {
      ...rest,
      vote: { phase: "open", pollId, ...(pollOptionIds ? { optionIds: pollOptionIds } : {}) },
    }
  }
  return pollRetryAt !== undefined
    ? { ...rest, vote: { phase: "pending", retryAt: pollRetryAt } }
    : rest
}

/** Fill Phase 3, ADR 0220, ADR 0222, ADR 0230, and ADR 0251 fields on a state saved before they existed. */
export function normalizeTripState(state: TripState): TripState {
  const legacySites = Object.values(state.sites).some(
    (runtime) => "pollId" in runtime || "pollOptionIds" in runtime || "pollRetryAt" in runtime,
  )
  if (
    state.parts &&
    state.incidentQueue &&
    state.scriptedFired &&
    state.beatRuns &&
    state.path &&
    state.layers &&
    state.junctions &&
    state.keyItems &&
    state.grants &&
    !legacySites
  ) {
    return state
  }
  return {
    ...state,
    sites: legacySites
      ? Object.fromEntries(
          Object.entries(state.sites).map(([id, runtime]) => [id, liftLegacySite(runtime)]),
        )
      : state.sites,
    path: state.path ?? [START_LEG],
    layers: state.layers ?? {},
    junctions: state.junctions ?? {},
    parts: state.parts ?? {},
    keyItems: state.keyItems ?? {},
    grants: state.grants ?? [],
    incidentQueue: state.incidentQueue ?? [],
    incidentSeq: state.incidentSeq ?? 0,
    scriptedFired: state.scriptedFired ?? [],
    beatRuns: state.beatRuns ?? [],
  }
}

/** What conditions can ask about this trip (ADR 0230): the key items in the van. */
export function conditionFacts(state: Pick<TripState, "keyItems">): ConditionFacts {
  return keyItemFacts(Object.keys(state.keyItems ?? {}))
}

/**
 * Facts for beats of a stop or event: keys plus that run's story-poll winners
 * (ADR 0252).
 */
export function beatRunConditionFacts(
  state: Pick<TripState, "keyItems" | "beatRuns">,
  target: BeatRunTarget,
): ConditionFacts {
  const run = state.beatRuns.find((r) => r.target.kind === target.kind && r.target.id === target.id)
  return beatRunFacts(Object.keys(state.keyItems ?? {}), run?.decisions, run?.challenges)
}

export function sameStop(a: BeatRunTarget, b: BeatRunTarget): boolean {
  return a.kind === b.kind && a.id === b.id
}

export function findRun(
  state: Pick<TripState, "beatRuns">,
  target: BeatRunTarget,
): BeatRun | undefined {
  return state.beatRuns.find((run) => sameStop(run.target, target))
}

/** Id of a challenge's hold, crawl, and `expire` threshold. */
export function challengeKey(target: BeatRunTarget, challengeId: string): string {
  return `challenge:${target.kind}:${target.id}:${challengeId}`
}

export type OpenChallenge = { target: BeatRunTarget; id: string; runtime: ChallengeRuntime }

/**
 * Open challenges, optionally on one stop (ADR 0274, 0295). Read from the beat
 * runs, not the blockers: one the van crawls through has no blocker.
 */
export function openChallenges(
  state: Pick<TripState, "beatRuns">,
  target?: BeatRunTarget,
): OpenChallenge[] {
  return state.beatRuns.flatMap((run) =>
    target && !sameStop(run.target, target)
      ? []
      : Object.entries(run.challenges ?? {}).flatMap(([id, runtime]) =>
          runtime.phase === "open" ? [{ target: run.target, id, runtime }] : [],
        ),
  )
}

export function hasOpenPoll(state: Pick<TripState, "beatRuns">, target: BeatRunTarget): boolean {
  return Object.values(findRun(state, target)?.votes ?? {}).some(
    (vote) => vote.phase === "open" || vote.phase === "pending",
  )
}

/** Installed part short ids, in slot order. */
export function installedPartIds(state: Pick<TripState, "parts">): string[] {
  return PART_SLOTS.flatMap(({ slot }) => {
    const part = state.parts[slot]
    return part ? [part.partId] : []
  })
}

/** Fitted parts plus loaned ones, for challenges that list them (ADR 0295). */
export function gearPartIds(state: TripState, now: number): string[] {
  const loaned = liveGrants(state, now).flatMap((g) => (g.effect === "loan-part" ? [g.part] : []))
  return Array.from(new Set([...installedPartIds(state), ...loaned])).filter((id) => vanPart(id))
}

/** `userId`'s level in `series` this trip; 0 when they haven't read it. */
export function readerLevel(
  state: Pick<TripState, "books">,
  series: BookSeries,
  userId: string,
): number {
  return state.books?.[series]?.[userId]?.level ?? 0
}

/** The van's level in each van-scope series: its best reader's. */
export function vanKnowledge(state: Pick<TripState, "books">): VanKnowledge {
  const out: VanKnowledge = {}
  for (const [series, readers] of Object.entries(state.books ?? {}) as [
    BookSeries,
    Record<string, BookReader>,
  ][]) {
    if (BOOK_SERIES[series].scope !== "van") continue
    const best = Math.max(0, ...Object.values(readers).map((r) => r.level))
    if (best > 0) out[series] = best
  }
  return out
}

/** Names of the readers at `level` in `series`, in reading order. */
export function readersAt(
  state: Pick<TripState, "books">,
  series: BookSeries,
  level: number,
): string[] {
  return Object.values(state.books?.[series] ?? {})
    .filter((reader) => reader.level === level)
    .sort((a, b) => a.at - b.at)
    .map((reader) => reader.name)
}

/** Everyone holding a reader-scope buff (their modifiers clear with the trip). */
export function personalBookReaderIds(state: Pick<TripState, "books">): string[] {
  const ids = new Set<string>()
  for (const [series, readers] of Object.entries(state.books ?? {}) as [
    BookSeries,
    Record<string, BookReader>,
  ][]) {
    if (BOOK_SERIES[series].scope === "reader") for (const id of Object.keys(readers)) ids.add(id)
  }
  return Array.from(ids)
}

/** Live `van-effect` grants (ADR 0251). */
export function liveGrants(state: Pick<TripState, "grants">, now: number): VanGrant[] {
  return live(state.grants, now)
}

/** Burn per mile with parts' and live economy grants' mpg factors applied. */
export function effectiveGpm(state: TripState, now = 0): number {
  const parts = productOf(compileVan(installedPartIds(state)).mpgFactors)
  const grants = productOf(
    liveGrants(state, now)
      .filter((g): g is VanGrant & { effect: "economy"; factor: number } => g.effect === "economy")
      .map((g) => ({ factor: g.factor })),
  )
  const mpg = parts * grants
  return mpg > 0 ? state.baseGpm / mpg : state.baseGpm
}

/** The incident's step under way, if one has started. */
export function currentIncidentStep(state: TripState): IncidentStep | undefined {
  const incident = state.incident
  return incident?.running ? incident.steps[incident.step] : undefined
}

export function isTowing(state: TripState): boolean {
  return currentIncidentStep(state)?.kind === "tow"
}

/** Gallons in the tank for a ledger `gallonsUsed`; negative once the tank ran dry. */
export function gallonsLeft(state: Pick<TripState, "lastFill">, gallonsUsed: number): number {
  return state.lastFill.gallons - (gallonsUsed - state.lastFill.gallonsUsed)
}

/** How long the gauge climbs for a fill that has no pump time of its own. */
export const INSTANT_REFILL_SHOW_MS = 20_000

/**
 * A fill under way: the automatic pump, or the fuel truck's Refuelling wait.
 * The tank itself fills when the window ends.
 */
export function pendingRefill(state: TripState, gallons: number): TripStoreRefill | undefined {
  const fund = state.fund
  if (fund?.purpose === "gas" && fund.mode === "automatic") {
    return { fromGallons: gallons, startedAt: fund.openedAt, endsAt: fund.endsAt }
  }
  const incident = state.incident
  const step = currentIncidentStep(state)
  if (
    incident?.stepStartedAt !== undefined &&
    incident.stepEndsAt !== undefined &&
    step?.kind === "wait" &&
    step.refills
  ) {
    return { fromGallons: gallons, startedAt: incident.stepStartedAt, endsAt: incident.stepEndsAt }
  }
  return undefined
}

/**
 * The climb to record on `lastFill` when the tank fills now: none when the fill's
 * own window already played out, otherwise 20s from wherever the gauge stood.
 */
export function refillShownAfterFill(
  state: TripState,
  preGallons: number,
  now: number,
): TripStoreRefill | undefined {
  const pending = pendingRefill(state, preGallons)
  if (pending && now >= pending.endsAt) return undefined
  const fromGallons = pending ? refillGallonsAt(pending, state.tankGallons, now) : preGallons
  return { fromGallons, startedAt: now, endsAt: now + INSTANT_REFILL_SHOW_MS }
}

/** The refill the gauge should show at `now`, if any. */
export function refillInView(
  state: TripState,
  gallons: number,
  now: number,
): TripStoreRefill | undefined {
  const pending = pendingRefill(state, gallons)
  if (pending) return pending
  const shown = state.lastFill.shown
  return shown && now < shown.endsAt ? shown : undefined
}

/** Tank level at `now` from the leg in force, clamped at empty. */
export function tankAt(state: TripState, leg: Leg, now: number): number {
  return Math.max(0, gallonsLeft(state, project(leg, now).gallonsUsed))
}

function live<T extends { until?: number }>(items: T[], now: number): T[] {
  return items.filter((item) => item.until === undefined || item.until > now)
}

export function liveBlockers(state: TripState, now: number): Blocker[] {
  return live(state.blockers, now)
}

/** Speed with timed, part, and live speed-grant factors applied, ignoring blockers. */
export function cruisingMph(state: TripState, now: number): number {
  const parts = productOf(compileVan(installedPartIds(state)).speedFactors)
  const grants = liveGrants(state, now)
    .filter((g): g is VanGrant & { effect: "speed"; factor: number } => g.effect === "speed")
    .reduce((mph, g) => mph * g.factor, 1)
  return live(state.speedFactors, now).reduce(
    (mph, f) => mph * f.factor,
    state.baseMph * parts * grants,
  )
}

export function towMph(state: TripState): number {
  return state.baseMph * INCIDENT_TIMING.towSpeedShare
}

/**
 * `mph = driving && no live blockers ? baseMph × Π factors : 0` (D3, D4);
 * `gpm = moving ? baseGpm ÷ Π mpg factors : 0`. A tow moves the van with the
 * engine off, so it burns nothing.
 */
export function currentRates(state: TripState, now: number): LegRates {
  const moving = state.status === "driving" && liveBlockers(state, now).length === 0
  if (moving && isTowing(state)) return { mph: towMph(state), gpm: 0, engine: false }
  return {
    mph: moving ? cruisingMph(state, now) : 0,
    gpm: moving ? effectiveGpm(state, now) : 0,
    engine: true,
  }
}

export function isTripRunning(state: TripState): boolean {
  return state.status === "driving"
}
