import type { IncidentStep, TripEvent, TripStop, TriggerableIncidentId } from "@repo/road-trip-map"
import {
  builtInEvent,
  conditionChoses,
  conditionHolds,
  conditionReadsSolved,
  eventCanHold,
  eventTrigger,
  FUND_PURPOSE_LABELS,
  isDestination,
  mapEvents,
  mileEvents,
  nearestMechanicAhead,
  outcomeSteps,
  roadTripItemId,
  siteShopTitle,
  sortedSites,
  towTimeScale,
  TRIGGERABLE_INCIDENT_IDS,
  vanPart,
} from "@repo/road-trip-map"
import { openChallengeForItem } from "./challengeMatch"
import { deliverBeat } from "./deliverBeat"
import { dispatch, flow, refresh, type FlowAcc, type FlowHandler } from "./flow"
import { gearCreditLine } from "./flow/entities/story"
import { applyInstallPart } from "./parts"
import { closePollEvents, dropRun, newRun, patchRun, runPending, withRun } from "./stay"
import {
  ARRIVAL_MILE_EPSILON,
  BACK_ON_THE_ROAD,
  beatNarrate,
  findEvent,
  findSite,
  fundHoldMs,
  fundPoolTitle,
  fundShareCopy,
  joinBeatNarratives,
  matchingBeats,
  milesLabel,
  openShopAt,
  narrativeSounds,
  seededIndex,
  siteBeatNarrations,
  type Transition,
  type TransitionContext,
  type TransitionResult,
  type TripEffect,
} from "./helpers"
import {
  beatRunConditionFacts,
  conditionFacts,
  findRun,
  gallonsLeft,
  hasOpenPoll,
  type BeatRun,
  type BeatRunTarget,
  liveBlockers,
  liveGrants,
  openChallenges,
  refillShownAfterFill,
  vanKnowledge,
  type ActiveIncident,
  type Blocker,
  type FundPayment,
  type IncidentSource,
  type QueuedIncident,
  type TripFund,
  type TripLogEvent,
  type TripState,
} from "./state"

/**
 * The incident engine (M4, ADR 0295): one event holds the slot at a time and
 * the rest queue. Its beats open challenges and polls and add steps (`charge`,
 * `wait`, `tow`, `refuel`); steps run one at a time, once nothing it asked the
 * room is still open. `settleIncident` is the one place that decides what
 * happens next. Pure, like `./transitions`. Sites, junctions, layers, votes,
 * and challenges change only through the trip flow (ADR 0222): this module
 * returns flow events for them, never writes them.
 */

type Acc = FlowAcc

type Traveler = { userId: string; name: string }

type IncidentLogEvent = TripLogEvent & { kind: "incident" }

/** The event a queued incident runs: hosts fire built-in presets, maps their own events. */
function eventFor(ctx: TransitionContext, queued: QueuedIncident): TripEvent | undefined {
  switch (queued.source) {
    case "host":
      return (TRIGGERABLE_INCIDENT_IDS as readonly string[]).includes(queued.incident)
        ? builtInEvent(queued.incident as TriggerableIncidentId)
        : undefined
    case "scripted":
      return mapEvents(ctx.map).find((e) => e.id === (queued.eventId ?? queued.incident))
    case "fuel":
      if (queued.builtIn) return builtInEvent("out-of-gas")
      // The fuel event was picked (and its `when` checked) when the tank ran dry.
      return (
        mapEvents(ctx.map).find((e) => e.id === queued.incident && eventTrigger(e) === "fuel") ??
        builtInEvent("out-of-gas")
      )
  }
}

/** A log line for an incident step, carrying the event's name and icon. */
function incidentEntry(
  incident: { incident: string; source: IncidentSource; name: string; icon: string },
  step: IncidentLogEvent["step"],
  extra: Partial<IncidentLogEvent> = {},
): IncidentLogEvent {
  return {
    kind: "incident",
    incident: incident.incident,
    name: incident.name,
    icon: incident.icon,
    source: incident.source,
    step,
    ...extra,
  }
}

function eventTarget(incident: Pick<ActiveIncident, "incident">): BeatRunTarget {
  return { kind: "event", id: incident.incident }
}

function holdId(incident: ActiveIncident): string {
  return `incident:${incident.id}`
}

/** Drop the incident's blocker. */
function release(state: TripState, incident: ActiveIncident): TripState {
  const id = holdId(incident)
  return state.blockers.some((b) => b.id === id)
    ? { ...state, blockers: state.blockers.filter((b) => b.id !== id) }
    : state
}

/** Stop the van for the incident (no expiry: the incident threshold moves it on). */
function hold(state: TripState, incident: ActiveIncident, now: number): TripState {
  const id = holdId(incident)
  if (state.blockers.some((b) => b.id === id)) return state
  const blocker: Blocker = { id, kind: "incident", since: now }
  return { ...state, blockers: [...state.blockers, blocker] }
}

function parkedFor(incident: ActiveIncident, now: number): boolean {
  return incident.parkUntil !== undefined && now < incident.parkUntil
}

/** An out-of-fuel event that hasn't brought any fuel: the van can't move. */
function outOfFuel(state: TripState, incident: ActiveIncident): boolean {
  return incident.source === "fuel" && !incident.refuels && state.fuelFlags.includes("empty")
}

/** Timed beats on the event that are still to fire. */
function beatsToCome(state: TripState, target: BeatRunTarget): boolean {
  const run = findRun(state, target)
  return run?.armed.some((index) => !run.fired.includes(index)) ?? false
}

/**
 * Whether the incident itself stops the van: its stop time, a poll while it's
 * stopped, a step running or about to, or an empty tank. Challenges hold the
 * van on their own.
 */
function stopsVan(state: TripState, incident: ActiveIncident, now: number): boolean {
  if (incident.running) return incident.steps[incident.step]?.kind !== "tow"
  if (incident.step < incident.steps.length || parkedFor(incident, now)) return true
  if (incident.atSiteId || outOfFuel(state, incident)) return true
  return incident.parks === true && !incident.leaving && hasOpenPoll(state, eventTarget(incident))
}

function syncHold(acc: Acc, ctx: TransitionContext): Acc {
  const incident = acc.next.incident
  if (!incident) return acc
  const next = stopsVan(acc.next, incident, ctx.now)
    ? hold(acc.next, incident, ctx.now)
    : release(acc.next, incident)
  return next === acc.next ? acc : { ...acc, next }
}

/** Parked at a site or paying for gas: incidents wait for the van to leave (M4). */
function isStopped(state: TripState): boolean {
  return (
    state.fund !== undefined ||
    state.blockers.some((b) => b.kind === "parked" || (b.kind === "challenge" && b.siteId))
  )
}

function result(acc: Acc): TransitionResult {
  return { next: acc.next, log: acc.log, effects: acc.effects }
}

function changed(before: TripState, acc: Acc): TransitionResult | null {
  return acc.next === before && acc.log.length === 0 && acc.effects.length === 0
    ? null
    : result(acc)
}

/** Only a crawl is left of the active event: nothing on it stops the van. */
function onlyCrawling(state: TripState, incident: ActiveIncident, now: number): boolean {
  const open = openChallenges(state, eventTarget(incident))
  return (
    open.some(({ runtime }) => runtime.crawls) &&
    open.every(({ runtime }) => runtime.crawls) &&
    !stopsVan(state, incident, now)
  )
}

/** Start now, or queue behind the incident or stop in progress. An empty tank cuts a crawl short. */
export function startOrQueueIncident(
  state: TripState,
  ctx: TransitionContext,
  queued: QueuedIncident,
): TransitionResult {
  if (state.status !== "driving") return { next: state }
  let acc: Acc = { next: state, log: [], effects: [] }
  const active = state.incident
  if (active && queued.source === "fuel" && onlyCrawling(state, active, ctx.now)) {
    acc = finishIncident(acc, ctx, active, { quiet: "all", startQueue: false })
  } else if (active || isStopped(state)) {
    if (queued.eventId && state.incidentQueue.some((q) => q.eventId === queued.eventId)) {
      return { next: state }
    }
    return { next: { ...state, incidentQueue: [...state.incidentQueue, queued] } }
  }
  return result(beginIncident(acc, ctx, queued))
}

/**
 * The van may move again: let the active event go on, or start the next queued
 * one. Null when neither can.
 */
export function startQueuedIncident(
  state: TripState,
  ctx: TransitionContext,
): TransitionResult | null {
  if (state.status !== "driving") return null
  if (state.incident) {
    return changed(state, settleIncident({ next: state, log: [], effects: [] }, ctx))
  }
  if (isStopped(state)) return null
  const [head, ...rest] = state.incidentQueue
  if (!head) return null
  return result(
    beginIncident({ next: { ...state, incidentQueue: rest }, log: [], effects: [] }, ctx, head),
  )
}

/** Then start whatever was queued behind it. */
function thenStartQueued(acc: Acc, ctx: TransitionContext): Acc {
  const queuedNext = startQueuedIncident(acc.next, ctx)
  return queuedNext
    ? {
        next: queuedNext.next,
        log: [...acc.log, ...(queuedNext.log ?? [])],
        effects: [...acc.effects, ...(queuedNext.effects ?? [])],
      }
    : acc
}

/**
 * Before a tow picks its Mechanic, settle each fork ahead until a Mechanic
 * lies before the next one: an open vote resolves from its tally, an unpolled
 * fork is passed, a decided fork is honored (ADR 0222).
 */
function settleForksForTow(acc: Acc, ctx: TransitionContext): Acc {
  let next = acc
  for (let guard = 0; guard < 16; guard++) {
    const live = refresh(ctx, next.next)
    const fork = live.path.forks.find(
      (f) => f.decision === undefined && f.odometer >= ctx.mile - ARRIVAL_MILE_EPSILON,
    )
    if (!fork) return next
    const mechanic = nearestMechanicAhead(live.map, ctx.mile)
    if (mechanic && mechanic.mile <= fork.odometer) return next
    const settled = flow(next, live, { type: "JUNCTION_TOW_SETTLE", routeId: fork.routeId })
    if (settled.next === next.next) return next
    next = settled
  }
  return next
}

function newIncident(
  state: TripState,
  event: TripEvent,
  source: IncidentSource,
  now: number,
): ActiveIncident {
  return {
    id: `incident-${state.incidentSeq + 1}`,
    incident: event.id,
    source,
    name: event.name,
    icon: event.icon,
    startedAt: now,
    steps: [],
    step: 0,
  }
}

/**
 * Give a noted event the free slot once one of its later beats opens something
 * (ADR 0295). With another event active this does nothing: its steps join that
 * event's queue, and its challenges hold the van on their own.
 */
export function claimSlot(acc: Acc, ctx: TransitionContext, eventId: string): Acc {
  const target: BeatRunTarget = { kind: "event", id: eventId }
  const event = findEvent(acc.next, ctx.map, eventId)
  if (acc.next.incident || !event || !findRun(acc.next, target)) return acc
  const incident = newIncident(acc.next, event, "scripted", ctx.now)
  return {
    ...acc,
    next: {
      ...patchRun(acc.next, target, { incidentId: incident.id }),
      incident,
      incidentSeq: acc.next.incidentSeq + 1,
    },
    log: [...acc.log, incidentEntry(incident, "started")],
  }
}

/** Add `line` to the event's opening sign, or post it on a sign of its own when that's gone. */
export function tellEvent(
  acc: Acc,
  eventId: string,
  stop: Pick<TripStop, "name" | "icon"> | undefined,
  line: string,
): Acc {
  if (!line) return acc
  const incident = acc.next.incident
  if (incident?.notes && incident.incident === eventId) {
    return {
      ...acc,
      next: { ...acc.next, incident: { ...incident, notes: [...incident.notes, line] } },
    }
  }
  return {
    ...acc,
    effects: [
      ...acc.effects,
      {
        type: "sign",
        variant: "warning",
        icon: stop?.icon ?? "⚠️",
        title: stop?.name ?? "On the road",
        body: line,
      },
    ],
  }
}

/**
 * An event's arrival beats: each line, then its outcomes, like a site's. A
 * fitted part that shrugged the beat off speaks instead of its line.
 */
function runArrivalBeats(acc: Acc, ctx: TransitionContext, event: TripEvent): Acc {
  let cur = acc
  for (const beat of matchingBeats(event.beats, "arrival", conditionFacts(acc.next))) {
    const applied = beat.outcomes?.length
      ? flow({ next: cur.next, log: [], effects: [] }, ctx, {
          type: "APPLY_OUTCOMES",
          outcomes: beat.outcomes,
          source: { kind: "event", id: event.id },
        })
      : { next: cur.next, log: [], effects: [] }
    const shrugged = applied.log.some(
      (entry) => entry.kind === "incident" && entry.step === "immune",
    )
    const line = shrugged ? null : beatNarrate(beat, event.icon, ctx.map.characters)
    cur = {
      next: applied.next,
      log: [...cur.log, ...applied.log],
      effects: [...cur.effects, ...(line ? [line] : []), ...applied.effects],
    }
  }
  return cur
}

function beginIncident(acc: Acc, rawCtx: TransitionContext, queued: QueuedIncident): Acc {
  const event = eventFor(rawCtx, queued)
  if (!event) return thenStartQueued(acc, rawCtx)
  const target: BeatRunTarget = { kind: "event", id: event.id }
  const incident: ActiveIncident = {
    ...newIncident(acc.next, event, queued.source, rawCtx.now),
    ...(event.parkMinutes !== undefined
      ? { parks: true, parkUntil: rawCtx.now + Math.round(event.parkMinutes * 60_000) }
      : {}),
    busy: true,
    notes: [],
  }
  const begun = runArrivalBeats(
    {
      next: {
        ...withRun(acc.next, newRun(acc.next, target, event.beats, rawCtx.now, incident.id)),
        incident,
        incidentSeq: acc.next.incidentSeq + 1,
      },
      log: [],
      effects: [],
    },
    rawCtx,
    event,
  )
  const ctx = refresh(rawCtx, begun.next)
  const { busy: _busy, notes = [], ...live } = begun.next.incident!
  const open = openChallenges(begun.next, target)
  const polling = hasOpenPoll(begun.next, target)
  if (
    !live.parks &&
    live.steps.length === 0 &&
    open.length === 0 &&
    !polling &&
    !outOfFuel(begun.next, live)
  ) {
    const shrugged = begun.log.some((entry) => entry.kind === "incident")
    return thenStartQueued(
      noted(
        {
          next: { ...begun.next, incident: undefined },
          log: [...acc.log, ...(shrugged ? [] : [incidentEntry(live, "noted")]), ...begun.log],
          effects: [...acc.effects, ...begun.effects],
        },
        target,
      ),
      ctx,
    )
  }
  const stopped = stopsVan(begun.next, live, ctx.now) || open.some(({ runtime }) => !runtime.crawls)
  const settled = settleIncident(
    { next: { ...begun.next, incident: live }, log: [], effects: [] },
    ctx,
    { announceFund: false },
  )
  const fund = settled.next.fund?.incidentId === live.id ? settled.next.fund : undefined
  const body = [
    ...notes,
    polling && stopped ? "The van waits while the room decides." : "",
    fund && fund.purpose !== "gas"
      ? `${FUND_PURPOSE_LABELS[fund.purpose]}: ${fund.cost} coins.`
      : "",
  ]
    .filter(Boolean)
    .join(" ")
  const sign: TripEffect = {
    type: "sign",
    variant: stopped ? "error" : open.length > 0 ? "warning" : "info",
    icon: event.icon,
    title: event.name,
    ...(body ? { body } : {}),
  }
  return {
    next: settled.next,
    log: [...acc.log, incidentEntry(live, "started"), ...begun.log, ...settled.log],
    effects: [...acc.effects, sign, ...begun.effects, ...settled.effects],
  }
}

/** An event that holds nothing lets go of the slot; its run stays while a beat can still fire. */
function noted(acc: Acc, target: BeatRunTarget): Acc {
  const run = findRun(acc.next, target)
  if (!run) return acc
  const { incidentId: _slot, ...free } = run
  return {
    ...acc,
    next: runPending(run) ? withRun(acc.next, free) : dropRun(acc.next, target),
  }
}

/** An event that can never hold anything: its arrival beats and armed elapsed beats only. */
function noteEvent(
  acc: Acc,
  ctx: TransitionContext,
  event: TripEvent,
  source: IncidentSource,
): Acc {
  const target: BeatRunTarget = { kind: "event", id: event.id }
  const started = withRun(acc.next, newRun(acc.next, target, event.beats, ctx.now))
  const told = runArrivalBeats({ ...acc, next: started }, ctx, event)
  const entry = incidentEntry(
    { incident: event.id, source, name: event.name, icon: event.icon },
    "noted",
  )
  return noted({ ...told, log: [...told.log, entry] }, target)
}

/** EVENT_STEP: queue the steps a `charge`, `wait`, `tow`, or `refuel` outcome expands to. */
export const eventStepHandler: FlowHandler = (acc, event, ctx) => {
  if (event.type !== "EVENT_STEP" || event.by.kind !== "event") return acc
  if (acc.next.status !== "driving" || !findRun(acc.next, event.by)) return acc
  const { outcome } = event
  let cur = claimSlot(acc, ctx, event.by.id)
  if (cur.next.incident?.leaving) return acc
  const knowledge = vanKnowledge(cur.next)
  if (outcome.kind === "tow") {
    cur = settleForksForTow(cur, refresh(ctx, cur.next))
    const stop = findEvent(cur.next, ctx.map, event.by.id)
    cur = tellEvent(
      cur,
      event.by.id,
      stop,
      gearCreditLine(cur.next, towTimeScale(outcome, knowledge).credit),
    )
  }
  const incident = cur.next.incident
  if (!incident) return cur
  const steps = outcomeSteps(refresh(ctx, cur.next).map, outcome, { mile: ctx.mile, knowledge })
  return {
    ...cur,
    next: {
      ...cur.next,
      incident: {
        ...incident,
        steps: [...incident.steps, ...steps],
        ...(outcome.kind === "refuel" ? { refuels: true } : {}),
      },
    },
  }
}

/** A `depart` outcome on an event: skip the rest of it. An open challenge still holds. */
export function departEvent(acc: Acc, eventId: string): Acc {
  const incident = acc.next.incident
  if (!incident || incident.incident !== eventId) {
    // It doesn't hold the slot, so all it has left is its timed beats.
    const target: BeatRunTarget = { kind: "event", id: eventId }
    const run = findRun(acc.next, target)
    if (!run) return acc
    const rest = { ...run, armed: run.fired, waiting: undefined }
    return {
      ...acc,
      next: runPending(rest) ? withRun(acc.next, rest) : dropRun(acc.next, target),
    }
  }
  return { ...acc, next: { ...acc.next, incident: cutShort(incident) } }
}

/** Drop the event's stop time and every step it hasn't started; a wait under way ends. */
function cutShort(incident: ActiveIncident): ActiveIncident {
  const { parkUntil: _park, parks: _parks, ...rest } = incident
  const step = rest.steps[rest.step]
  if (rest.running && step?.kind !== "wait") {
    return { ...rest, leaving: true, steps: rest.steps.slice(0, rest.step + 1) }
  }
  const { running: _running, stepEndsAt: _ends, stepStartedAt: _started, ...idle } = rest
  return { ...idle, leaving: true, steps: rest.steps.slice(0, rest.step) }
}

type SettleOptions = {
  /** `sign`: no bare "Back on the road" (an item's sign said it). `all`: no closing line either. */
  quiet?: "sign" | "all"
  /** False when the event's opening sign already names the cost. */
  announceFund?: boolean
  /** The incident as its last step ended, for the refill the gauge already showed. */
  prior?: ActiveIncident
}

/**
 * What the active event does next: run its next step, wait for a challenge,
 * poll, or its stop time, or end. Call it after anything on the event closed
 * and after a whole outcome list applied, never in the middle of one.
 */
export function settleIncident(
  acc: Acc,
  rawCtx: TransitionContext,
  options: SettleOptions = {},
): Acc {
  const incident = acc.next.incident
  if (!incident || incident.busy || acc.next.status !== "driving") return acc
  const ctx = refresh(rawCtx, acc.next)
  if (incident.running) return syncHold(acc, ctx)
  const target = eventTarget(incident)
  const open = openChallenges(acc.next, target)
  const polling = !incident.leaving && hasOpenPoll(acc.next, target)
  const pending = incident.step < incident.steps.length
  if (pending) {
    // The van can be parked at a site when a passed event's later beat adds a step.
    const elsewhere =
      acc.next.fund !== undefined || acc.next.blockers.some((b) => b.kind === "parked")
    if (!polling && !elsewhere && open.every(({ runtime }) => runtime.crawls)) {
      return enterStep(acc, ctx, incident, options)
    }
    return syncHold(acc, ctx)
  }
  const mechanicAsks =
    incident.atSiteId !== undefined &&
    openChallenges(acc.next, { kind: "site", id: incident.atSiteId }).length > 0
  if (open.length > 0 || polling || parkedFor(incident, ctx.now) || mechanicAsks) {
    return syncHold(acc, ctx)
  }
  // One of its timed beats may still bring the fuel.
  if (!incident.leaving && outOfFuel(acc.next, incident) && beatsToCome(acc.next, target)) {
    return syncHold(acc, ctx)
  }
  return finishIncident(acc, ctx, incident, options)
}

/** The running step is done: on to the next. */
function completeStep(acc: Acc, ctx: TransitionContext, options: SettleOptions = {}): Acc {
  const prior = acc.next.incident
  if (!prior) return acc
  const { running: _running, stepEndsAt: _ends, stepStartedAt: _started, ...rest } = prior
  return settleIncident(
    { ...acc, next: { ...acc.next, incident: { ...rest, step: prior.step + 1 } } },
    ctx,
    { ...options, prior },
  )
}

function enterStep(
  acc: Acc,
  ctx: TransitionContext,
  incident: ActiveIncident,
  options: SettleOptions,
): Acc {
  const step = incident.steps[incident.step]!
  const current: ActiveIncident = { ...incident, running: true, stepStartedAt: ctx.now }
  const running: Acc = { ...acc, next: { ...acc.next, incident: current } }
  switch (step.kind) {
    case "wait":
      current.stepEndsAt = ctx.now + step.ms
      return syncHold(running, ctx)
    case "fund":
      return openIncidentFund(
        syncHold(running, ctx),
        ctx,
        current,
        step,
        options.announceFund ?? true,
      )
    case "tow": {
      const site = findSite(ctx.map, step.siteId)
      if (!site) return completeStep(running, ctx, options)
      current.towFromMile = ctx.mile
      const passed = towPast(syncHold(running, ctx), ctx, site.mile)
      return {
        ...passed,
        effects: [
          ...passed.effects,
          {
            type: "sign",
            variant: "info",
            icon: "🚚",
            title: `Towing to ${site.name}`,
            body: `${milesLabel(Math.max(0, site.mile - ctx.mile))} on the hook.`,
          },
        ],
      }
    }
  }
}

/** Sites and mile events the tow passes are skipped (M4: tow legs); its Mechanic's poll closes. */
function towPast(acc: Acc, ctx: TransitionContext, targetMile: number): Acc {
  let next = acc
  for (const site of sortedSites(ctx.map)) {
    if (site.mile <= ctx.mile - ARRIVAL_MILE_EPSILON || site.mile > targetMile) continue
    if (isDestination(site)) continue
    next =
      site.mile >= targetMile
        ? flow(next, ctx, { type: "VOTE_CANCEL", target: { kind: "site", id: site.id } })
        : flow(next, ctx, { type: "SITE_TOW_PAST", siteId: site.id })
  }
  const passedEvents = mileEvents(ctx.map)
    .filter((e) => e.mile < targetMile && !next.next.scriptedFired.includes(e.id))
    .map((e) => e.id)
  if (passedEvents.length > 0) {
    next = {
      ...next,
      next: { ...next.next, scriptedFired: [...next.next.scriptedFired, ...passedEvents] },
    }
  }
  return next
}

/** At the tow's arrival: forks and rejoins it carried the van past, in order (ADR 0222). */
function passOnTheHook(acc: Acc, ctx: TransitionContext): Acc {
  let next = acc
  for (let guard = 0; guard < 16; guard++) {
    const live = refresh(ctx, next.next)
    const fork = live.path.forks.find((f) => f.odometer <= ctx.mile + ARRIVAL_MILE_EPSILON)
    const end = live.path.ends.find((e) => e.odometer <= ctx.mile + ARRIVAL_MILE_EPSILON)
    const first = fork && (!end || fork.odometer <= end.odometer) ? fork : undefined
    const moved = first
      ? flow(next, live, { type: "JUNCTION_REACH", routeId: first.routeId, towed: true })
      : end
        ? flow(next, live, { type: "ROUTE_END", routeId: end.routeId, towed: true })
        : next
    if (moved.next === next.next) return next
    next = moved
  }
  return next
}

function openIncidentFund(
  acc: Acc,
  ctx: TransitionContext,
  incident: ActiveIncident,
  step: Extract<IncidentStep, { kind: "fund" }>,
  announce: boolean,
): Acc {
  const state = acc.next
  const label = FUND_PURPOSE_LABELS[step.purpose]
  const feeGrant = liveGrants(state, ctx.now).find((g) => g.effect === "waive-fee")
  if (step.waivable && feeGrant) {
    const title = feeGrant.label ?? "Fees waived"
    return completeStep(
      {
        next: state,
        log: [...acc.log, incidentEntry(incident, "aaa")],
        effects: [
          ...acc.effects,
          {
            type: "sign",
            variant: "success",
            icon: "✨",
            title,
            body: `${title} covers ${step.provider}.`,
          },
        ],
      },
      ctx,
    )
  }
  const card = state.parts.membership
  if (step.waivable && card && vanPart(card.partId)?.waivesNextFee) {
    const parts = { ...state.parts }
    delete parts.membership
    return completeStep(
      {
        next: { ...state, parts },
        log: [
          ...acc.log,
          incidentEntry(incident, "aaa", {
            resolvedBy: {
              userId: card.userId,
              name: card.name,
              itemId: roadTripItemId(card.partId),
            },
          }),
        ],
        effects: [
          ...acc.effects,
          {
            type: "sign",
            variant: "success",
            icon: "💳",
            title: `AAA covers the ${label.toLowerCase()}`,
            body: `${card.name}'s AAA card pays ${step.provider}. The card is spent.`,
          },
        ],
      },
      ctx,
    )
  }
  const cost = Math.round(step.baseCost * ctx.costScale)
  if (cost <= 0) return completeStep(acc, ctx)
  const mode = state.fundsMode
  const holdMs = fundHoldMs(mode, ctx.map)
  const gallons =
    step.purpose === "delivery"
      ? Math.max(0, state.tankGallons - Math.max(0, gallonsLeft(state, ctx.gallonsUsed)))
      : 0
  const fund: TripFund = {
    id: `fund:${state.tripId}:${incident.id}:${incident.step}`,
    purpose: step.purpose,
    mode,
    incidentId: incident.id,
    provider: step.provider,
    ...(incident.atSiteId ? { siteId: incident.atSiteId } : {}),
    cost,
    gallons,
    openedAt: ctx.now,
    endsAt: ctx.now + holdMs,
  }
  const blocker: Blocker = {
    id: `fund:${incident.id}`,
    kind: "fund",
    since: ctx.now,
    until: fund.endsAt,
    ...(incident.atSiteId ? { siteId: incident.atSiteId } : {}),
  }
  const effects: TripEffect[] = [
    ...acc.effects,
    { type: "open-fund", fund, title: fundPoolTitle(fund, ctx.map) },
  ]
  if (announce) {
    effects.unshift({
      type: "sign",
      variant: "warning",
      icon: incident.icon,
      title: `${label}: ${cost} coins`,
      body: mode === "automatic" ? `Paying ${step.provider}.` : `Chip in for ${step.provider}!`,
    })
  }
  return {
    next: { ...state, fund, blockers: [...state.blockers, blocker] },
    log: acc.log,
    effects,
  }
}

const SHORT_INCIDENT_COPY: ((provider: string, collected: number, cost: number) => string)[] = [
  (provider, collected, cost) =>
    `${capitalize(provider)} counts ${collected} of ${cost} coins, sighs, and gets to work anyway.`,
  (provider, collected, cost) =>
    `${collected} of ${cost} coins. ${capitalize(provider)} shrugs and does the job.`,
  (provider, collected, cost) =>
    `Short by ${cost - collected} coins. ${capitalize(provider)} lets it slide.`,
]

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1)
}

/** An incident fund resolved (settled, short, or waived): log it and move to the next step. */
export function resolveIncidentFund(
  state: TripState,
  ctx: TransitionContext,
  fund: TripFund,
  outcome: {
    collected: number
    payers: number
    topContributors?: FundPayment[]
    paid?: FundPayment[]
    waived?: boolean
  },
): TransitionResult {
  const incident = state.incident
  const provider = fund.provider ?? "the mechanic"
  const label = FUND_PURPOSE_LABELS[fund.purpose]
  const collected = outcome.waived
    ? 0
    : Math.min(fund.cost, Math.max(0, Math.floor(outcome.collected)))
  const next: TripState = {
    ...state,
    fund: undefined,
    blockers: state.blockers.filter((b) => b.kind !== "fund"),
  }
  const log: TripLogEvent[] = [
    {
      kind: "fund",
      purpose: fund.purpose,
      mode: fund.mode,
      ...(fund.siteId ? { siteId: fund.siteId } : {}),
      name: provider,
      cost: fund.cost,
      collected,
      payers: outcome.waived ? 0 : outcome.payers,
      ...(incident ? { incident: incident.incident } : {}),
      ...(outcome.waived ? { waived: true } : {}),
      ...(!outcome.waived && outcome.topContributors?.length
        ? { topContributors: outcome.topContributors }
        : {}),
      ...(!outcome.waived && outcome.paid?.length ? { paid: outcome.paid } : {}),
    },
  ]
  const body = outcome.waived
    ? "The host waved it through. No charge."
    : collected < fund.cost
      ? SHORT_INCIDENT_COPY[seededIndex(state.seed, fund.id, SHORT_INCIDENT_COPY.length)]!(
          provider,
          collected,
          fund.cost,
        )
      : `${collected} coins${fundShareCopy(fund, collected, outcome.payers)}.`
  const effects: TripEffect[] = [
    {
      type: "sign",
      variant: "success",
      icon: "🧾",
      title: outcome.waived ? `${label} waived` : `${label} paid`,
      body,
    },
  ]
  if (!incident || incident.id !== fund.incidentId) return { next, log, effects }
  return result(completeStep({ next, log, effects }, ctx))
}

/**
 * Timed beats that still post once the event cleared. One that reads how a poll
 * or challenge went is a follow-up to it. A plain line describes the trouble
 * ("Still crawling."), so it goes with it, unless the event only polled so far.
 */
function beatsAfterClear(event: TripEvent, incident: ActiveIncident, run: BeatRun): number[] {
  const drivesOn =
    event.parkMinutes === undefined &&
    incident.steps.length === 0 &&
    Object.keys(run.challenges ?? {}).length === 0
  return run.armed.filter((index) => {
    if (run.fired.includes(index)) return false
    const when = event.beats?.[index]?.when
    return (
      drivesOn || (!!when && (conditionReadsSolved(when) || conditionChoses(when).length > 0))
    )
  })
}

function finishIncident(
  acc: Acc,
  ctx: TransitionContext,
  incident: ActiveIncident,
  options: SettleOptions & { startQueue?: boolean } = {},
): Acc {
  const target = eventTarget(incident)
  const event = findEvent(acc.next, ctx.map, incident.incident)
  // Close open polls so departure beats see winners (ADR 0252), and let go of any challenge left.
  const closed = flow(
    {
      ...acc,
      next: {
        ...release(acc.next, incident),
        incident: { ...incident, busy: true, leaving: true },
      },
    },
    ctx,
    ...closePollEvents(acc.next, target),
    { type: "CHALLENGE_ABANDONED", target },
  )
  const departFacts = beatRunConditionFacts(closed.next, target)
  const run = findRun(closed.next, target)
  const stranded = outOfFuel(closed.next, incident)
  const cut = incident.leaving || stranded || options.quiet === "all"
  const followUps = event && run && !cut ? beatsAfterClear(event, incident, run) : []
  let state: TripState = {
    ...closed.next,
    incident: undefined,
    beatRuns: closed.next.beatRuns.filter((run) => run.incidentId !== incident.id),
  }
  const log: TripLogEvent[] = [...closed.log]
  const effects: TripEffect[] = [...closed.effects]
  if (incident.refuels) {
    const preGallons = Math.max(0, gallonsLeft(state, ctx.gallonsUsed))
    const added = Math.max(0, state.tankGallons - preGallons)
    const shown = refillShownAfterFill(
      { ...state, incident: options.prior ?? incident },
      preGallons,
      ctx.now,
    )
    state = {
      ...state,
      lastFill: {
        gallons: state.tankGallons,
        gallonsUsed: ctx.gallonsUsed,
        ...(shown ? { shown } : {}),
      },
      fuelFlags: [],
    }
    log.push({ kind: "fuel", level: "filled", gallons: added })
  }
  if (incident.atSiteId) {
    const site = findSite(ctx.map, incident.atSiteId)
    if (state.shopScopeId) effects.push({ type: "close-shop", scopeId: state.shopScopeId })
    const left = flow({ next: state, log: [], effects: [] }, ctx, {
      type: "SITE_LEAVE",
      siteId: incident.atSiteId,
    })
    state = { ...left.next, shopScopeId: undefined }
    log.push(...left.log)
    effects.push(...left.effects)
    if (site) log.push({ kind: "site", siteId: site.id, name: site.name, phase: "departed" })
  }
  log.push(incidentEntry(incident, "cleared", incident.refuels ? { refueled: true } : {}))
  const departBeats = run?.cleared ? [] : matchingBeats(event?.beats, "departure", departFacts)
  const unspokenDepart: typeof departBeats = []
  for (const beat of departBeats) {
    // Spoken departure lines post as dialogue bubbles; only narrator lines fill the sign (ADR 0254).
    const spoken = beatNarrate(beat, incident.icon, ctx.map.characters)
    if (spoken?.type === "narrate" && spoken.speaker) {
      effects.push(spoken)
    } else {
      unspokenDepart.push(beat)
    }
    if (beat.outcomes?.length) {
      const applied = flow({ next: state, log: [], effects: [] }, ctx, {
        type: "APPLY_OUTCOMES",
        outcomes: beat.outcomes,
        source: { kind: "event", id: incident.incident },
      })
      state = applied.next
      log.push(...applied.log)
      effects.push(...applied.effects)
    }
  }
  // Back only now, so its departure beats had no run to open anything on.
  if (run && followUps.length > 0) {
    const { incidentId: _ended, ...free } = run
    state = withRun(state, { ...free, armed: [...run.fired, ...followUps], cleared: true })
  }
  const clearedBody = joinBeatNarratives(unspokenDepart, ctx.map.characters)
  const quiet = stranded || options.quiet === "all" || (options.quiet === "sign" && !clearedBody)
  if (!quiet && state.status === "driving" && liveBlockers(state, ctx.now).length === 0) {
    effects.push(
      clearedBody
        ? { ...BACK_ON_THE_ROAD, icon: incident.icon, body: clearedBody }
        : BACK_ON_THE_ROAD,
    )
  }
  const done: Acc = { next: state, log, effects }
  if (stranded && state.status === "driving") {
    // It ended without fuel, so the built-in event brings some. That one always does.
    return beginIncident(done, refresh(ctx, state), {
      incident: "out-of-gas",
      source: "fuel",
      builtIn: true,
    })
  }
  if (options.startQueue === false) return done
  return thenStartQueued(done, ctx)
}

// ---------------------------------------------------------------------------
// Entry points (one per threshold, action, or item)
// ---------------------------------------------------------------------------

/** Host trigger from Quick Access (D23). Queues behind a running incident or a stop. */
export function triggerIncident(incident: TriggerableIncidentId): Transition {
  return (state, ctx) => {
    if (state.status !== "driving") return null
    const started = startOrQueueIncident(state, ctx, { incident, source: "host" })
    return started.next === state ? null : started
  }
}

/** A mile event was reached (D23). One that can't hold anything only narrates; it never queues. */
export function fireScripted(eventId: string): Transition {
  return (state, ctx) => {
    if (state.status !== "driving" || state.scriptedFired.includes(eventId)) return null
    const event = mileEvents(ctx.map).find((e) => e.id === eventId)
    if (!event || ctx.mile < event.mile - ARRIVAL_MILE_EPSILON) return null
    const next = { ...state, scriptedFired: [...state.scriptedFired, eventId] }
    // A gated event whose `when` fails is skipped for good, silently (ADR 0248).
    if (!conditionHolds(event.when, conditionFacts(state))) return { next }
    if (!eventCanHold(event)) {
      return result(noteEvent({ next, log: [], effects: [] }, ctx, event, "scripted"))
    }
    return startOrQueueIncident(next, ctx, {
      incident: event.id,
      source: "scripted",
      eventId,
    })
  }
}

/** A parked site's or running event's timed story beat came due (ADR 0245). */
export function fireBeat(target: BeatRunTarget, index: number): Transition {
  return (state, ctx) => {
    const delivered = deliverBeat({ next: state, log: [], effects: [] }, ctx, target, index)
    if (!delivered) return null
    return result(target.kind === "event" ? settleIncident(delivered, ctx) : delivered)
  }
}

/**
 * A timed step ran out, the tow reached its Mechanic, or the event's stop time
 * passed. Idempotent on (incident, step).
 */
export function advanceIncident(incidentId: string, step: number): Transition {
  return (state, ctx) => {
    const incident = state.incident
    if (!incident || incident.id !== incidentId || incident.step !== step) return null
    const acc: Acc = { next: state, log: [], effects: [] }
    if (!incident.running) {
      if (incident.parkUntil === undefined || ctx.now < incident.parkUntil) return null
      const { parkUntil: _done, ...rest } = incident
      return result(settleIncident({ ...acc, next: { ...state, incident: rest } }, ctx))
    }
    const current = incident.steps[step]
    if (current?.kind === "tow") return towArrived(acc, ctx, incident, current.siteId)
    if (current?.kind !== "wait") return null
    if (incident.stepEndsAt === undefined || ctx.now < incident.stepEndsAt) return null
    return result(completeStep(acc, ctx))
  }
}

function towArrived(
  acc: Acc,
  ctx: TransitionContext,
  incident: ActiveIncident,
  siteId: string,
): TransitionResult | null {
  const site = findSite(ctx.map, siteId)
  const runtime = acc.next.sites[siteId]
  if (!site || !runtime || ctx.mile < site.mile - ARRIVAL_MILE_EPSILON) return null
  const hooked = passOnTheHook(acc, ctx)
  const towedIn = flow(hooked, ctx, { type: "SITE_TOWED_IN", siteId })
  let state = towedIn.next
  const shop = openShopAt(state, site)
  state = { ...hold(state, incident, ctx.now), shopScopeId: shop.scopeId }
  const atMechanic: ActiveIncident = { ...incident, atSiteId: siteId }
  state = { ...state, incident: atMechanic }
  const log: TripLogEvent[] = [...towedIn.log]
  if (!runtime.revealed) log.push({ kind: "site", siteId, name: site.name, phase: "revealed" })
  log.push(
    { kind: "site", siteId, name: site.name, phase: "stopped" },
    incidentEntry(incident, "towed", {
      siteId,
      siteName: site.name,
      miles: Math.max(0, site.mile - (incident.towFromMile ?? site.mile)),
    }),
  )
  const effects: TripEffect[] = [
    ...towedIn.effects,
    ...shop.close,
    {
      type: "sign",
      variant: "info",
      icon: site.icon,
      title: `Towed to ${site.name}`,
      body: shop.scopeId
        ? `${siteShopTitle(site)} is open while the van's in the bay.`
        : site.description,
    },
  ]
  const narrations = siteBeatNarrations(
    site,
    matchingBeats(site.beats, "arrival", conditionFacts(state)),
    ctx.map.characters,
  )
  if (narrations.length) effects.push(...narrations)
  effects.push(...narrativeSounds(site, "arrival"))
  effects.push(...shop.open)
  return result(completeStep({ next: state, log, effects }, ctx))
}

/** Fix-a-Flat / CB Radio: solve the open challenge that lists it. Null when there's nothing to fix. */
export function useIncidentItem(shortId: string, user: Traveler): Transition {
  return (state, ctx) => {
    const open = openChallengeForItem(state, ctx.map, shortId)
    if (!open) return null
    return dispatch({
      type: "CHALLENGE_SOLVED",
      target: open.target,
      id: open.id,
      by: user.userId,
      via: shortId,
      itemUserName: user.name,
    })(state, ctx)
  }
}

/**
 * Host skips what the event is waiting on (Quick Access): its wait, a poll, a
 * challenge's time limit, or its stop time. Fund steps are waived by the
 * plugin; tows can't be skipped, and a challenge with no limit takes Leave now
 * or Mark solved.
 */
export const skipIncidentStep: Transition = (state, ctx) => {
  const incident = state.incident
  if (!incident) return null
  const acc: Acc = { next: state, log: [incidentEntry(incident, "skipped")], effects: [] }
  if (incident.running) {
    return incident.steps[incident.step]?.kind === "wait" ? result(completeStep(acc, ctx)) : null
  }
  const target = eventTarget(incident)
  const timed = openChallenges(state, target).find(({ runtime }) => runtime.endsAt !== undefined)
  if (timed) {
    return result(flow(acc, ctx, { type: "CHALLENGE_EXPIRED", target, id: timed.id }))
  }
  const polls = closePollEvents(state, target)
  if (polls.length > 0) return result(flow(acc, ctx, polls[0]!))
  if (!parkedFor(incident, ctx.now)) return null
  const { parkUntil: _skipped, ...rest } = incident
  return result(settleIncident({ ...acc, next: { ...state, incident: rest } }, ctx))
}

/**
 * Host Leave now on an event (ADR 0295): give up its challenges and end it.
 * Null when there's none, or while it's paying or towing (Skip step waives a fund).
 */
export const leaveEvent: Transition = (state, ctx) => {
  const incident = state.incident
  const running = incident?.running ? incident.steps[incident.step] : undefined
  if (running && running.kind !== "wait") return null
  const target = incident
    ? eventTarget(incident)
    : openChallenges(state).find((open) => open.target.kind === "event")?.target
  if (!target) return null
  let acc = flow({ next: state, log: [], effects: [] }, ctx, {
    type: "CHALLENGE_ABANDONED",
    target,
  })
  if (incident?.atSiteId) {
    const site: BeatRunTarget = { kind: "site", id: incident.atSiteId }
    acc = flow(acc, ctx, { type: "CHALLENGE_ABANDONED", target: site })
  }
  if (!acc.next.incident) return changed(state, acc)
  return result(
    settleIncident({ ...acc, next: { ...acc.next, incident: cutShort(acc.next.incident) } }, ctx),
  )
}

/** Install a part (D20): one per slot, announced. Refused (null) for the same part twice or outside a trip. */
export function installPart(partId: string, user: Traveler): Transition {
  return (state, { now }) => {
    if (state.status !== "loaded" && state.status !== "driving") return null
    return applyInstallPart(state, partId, user, now)
  }
}
