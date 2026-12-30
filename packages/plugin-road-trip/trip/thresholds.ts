import type { TripMap } from "@repo/road-trip-map"
import {
  altRoute,
  mapSites,
  mileEvents,
  resolveSiteSettings,
  sortedSites,
} from "@repo/road-trip-map"
import { currentLeg, pathFor, type VoteTarget } from "./flow"
import { project, timeToGallonsUsed, timeToMile, type Leg } from "./ledger"
import {
  challengeKey,
  currentIncidentStep,
  isTowing,
  openChallenges,
  type FuelLevel,
  type TripState,
} from "./state"
import { findStop } from "./helpers"
import { ARRIVAL_MILE_EPSILON, fuelLine, pullOffHold } from "./transitions"

export type ThresholdKind =
  | "reveal"
  /** Open a site's or junction's room vote (ADR 0222; was `skip-poll`). */
  | "vote-due"
  /** Schedules armed before ADR 0222; handled as `vote-due`. */
  | "skip-poll"
  | "arrive"
  /** The van reaches a fork. */
  | "junction"
  /** The van reaches the end of the alternate route it's on (a rejoin). */
  | "route-end"
  | "expire"
  /** A timed `van-effect` grant ends (ADR 0251). */
  | "factor"
  | "fuel"
  | "incident"
  | "scripted"
  | "beat"

export type ThresholdPayload = {
  tripId: string
  siteId?: string
  /** `vote-due`, `junction`, `route-end`: the alternate route. */
  routeId?: string
  blockerId?: string
  /** `factor`: the live `van-effect` grant id (ADR 0251). */
  grantId?: string
  level?: FuelLevel
  incidentId?: string
  step?: number
  eventId?: string
  /** `beat`: index into the event's `beats`. */
  beat?: number
  /** `vote-due`: the story poll on that site or event. */
  pollId?: string
}

export type ThresholdRequest = {
  id: string
  kind: ThresholdKind
  at: number
  payload: ThresholdPayload
}

/** Fixed schedule id for a threshold: one per kind and site (or blocker, step, event). */
export function thresholdId(kind: ThresholdKind, target: string): string {
  return `${kind}:${target}`
}

/** The id target a payload was armed under (the inverse of `solveThresholds`' ids). */
export function thresholdTarget(payload: ThresholdPayload): string | undefined {
  if (payload.incidentId !== undefined) return `${payload.incidentId}:${payload.step ?? 0}`
  if (payload.pollId !== undefined) {
    const kind = payload.siteId !== undefined ? "site" : "event"
    return storyPollTarget(kind, payload.siteId ?? payload.eventId ?? "", payload.pollId)
  }
  if (payload.beat !== undefined) return `${payload.eventId}:${payload.beat}`
  if (payload.routeId !== undefined) return routeTarget(payload.routeId)
  return payload.siteId ?? payload.blockerId ?? payload.grantId ?? payload.level ?? payload.eventId
}

function storyPollTarget(kind: "site" | "event", id: string, pollId: string): string {
  return `poll:${kind}:${id}:${pollId}`
}

/** The vote a `vote-due` threshold opens. */
export function voteDueTarget({
  siteId,
  eventId,
  routeId,
  pollId,
}: ThresholdPayload): VoteTarget | null {
  if (routeId) return { kind: "junction", id: routeId }
  if (pollId && siteId) return { kind: "story", target: { kind: "site", id: siteId }, pollId }
  if (pollId && eventId) return { kind: "story", target: { kind: "event", id: eventId }, pollId }
  return siteId ? { kind: "site", id: siteId } : null
}

/** Route thresholds' target: `route:<id>` can't collide with a site id (no colons). */
export function routeTarget(routeId: string): string {
  return `route:${routeId}`
}

/**
 * Never arm in the past. Durable schedules reject anything under 1s from now
 * (`PLUGIN_SCHEDULE_MIN_MS` in the server), and the gap between solving and
 * the schedule call can eat part of that window, so "soon" sits at 2s.
 */
const MIN_DELAY_MS = 2_000

/** How long past its end an open story poll waits for the room before it's closed here. */
const POLL_CLOSE_GRACE_MS = 5_000

/**
 * Solve every threshold from the current leg (ADR 0213). Re-solved after every
 * mutation; ids are fixed so re-arming replaces, and ids missing from the new
 * set are cancelled by the caller. `source` is the authored map; everything is
 * solved on the van's path (ADR 0222), at odometer miles.
 */
export function solveThresholds(
  state: TripState,
  source: TripMap,
  current: Leg,
  now: number,
): ThresholdRequest[] {
  const path = pathFor(state, source)
  const map = path.map
  const out: ThresholdRequest[] = []
  const tripId = state.tripId
  const soon = now + MIN_DELAY_MS

  for (const blocker of state.blockers) {
    if (blocker.until === undefined) continue
    out.push({
      id: thresholdId("expire", blocker.id),
      kind: "expire",
      at: Math.max(blocker.until, soon),
      payload: { tripId, blockerId: blocker.id },
    })
  }

  // A challenge's time limit, whether the van stopped for it or crawls (ADR 0295).
  for (const { target, id, runtime } of openChallenges(state)) {
    if (runtime.endsAt === undefined) continue
    const key = challengeKey(target, id)
    out.push({
      id: thresholdId("expire", key),
      kind: "expire",
      at: Math.max(runtime.endsAt, soon),
      payload: { tripId, blockerId: key },
    })
  }

  for (const grant of state.grants) {
    out.push({
      id: thresholdId("factor", grant.id),
      kind: "factor",
      at: Math.max(grant.until, soon),
      payload: { tripId, grantId: grant.id },
    })
  }

  const incident = state.incident
  const step = currentIncidentStep(state)
  if (incident && state.status === "driving") {
    let at: number | null = null
    if (step?.kind === "tow") {
      const site = mapSites(map).find((s) => s.id === step.siteId)
      if (site && current.mph > 0) {
        at = timeToMile(current, site.mile) ?? soon
      }
    } else if (incident.stepEndsAt !== undefined) {
      at = incident.stepEndsAt
    } else if (!step && incident.parkUntil !== undefined) {
      at = incident.parkUntil
    }
    if (at !== null) {
      out.push({
        id: thresholdId("incident", `${incident.id}:${incident.step}`),
        kind: "incident",
        at: Math.max(at, soon),
        payload: { tripId, incidentId: incident.id, step: incident.step },
      })
    }
  }

  if (state.status === "driving") {
    for (const run of state.beatRuns) {
      // A busy room is asked again, and a poll whose close never came is closed (ADR 0295):
      // an event holds the van until its poll is decided. One with no retry never got as far
      // as asking the room (the server stopped in between), so it closes on time.
      for (const [pollId, vote] of Object.entries(run.votes ?? {})) {
        const at =
          vote.phase === "pending"
            ? (vote.retryAt ?? vote.closesAt)
            : vote.phase === "open" && vote.closesAt !== undefined
              ? vote.closesAt + POLL_CLOSE_GRACE_MS
              : undefined
        if (at === undefined) continue
        const { kind, id } = run.target
        out.push({
          id: thresholdId("vote-due", storyPollTarget(kind, id, pollId)),
          kind: "vote-due",
          at: Math.max(at, soon),
          payload: { tripId, ...(kind === "site" ? { siteId: id } : { eventId: id }), pollId },
        })
      }
      const beats = findStop(state, map, run.target)?.beats
      if (!beats?.length) continue
      for (const index of run.armed) {
        if (run.fired.includes(index)) continue
        const beat = beats[index]
        if (!beat || typeof beat.at !== "number") continue
        out.push({
          id: thresholdId("beat", `${run.target.kind}:${run.target.id}:${index}`),
          kind: "beat",
          at: Math.max(run.startedAt + beat.at * 60_000, soon),
          payload: {
            tripId,
            ...(run.target.kind === "site"
              ? { siteId: run.target.id }
              : { eventId: run.target.id }),
            beat: index,
          },
        })
      }
    }
  }

  // A tow carries the van past everything to its Mechanic; only the tow's arrival matters.
  if (state.status !== "driving" || current.mph <= 0 || isTowing(state)) return out

  for (const level of ["low", "empty"] as const) {
    if (state.fuelFlags.includes(level)) continue
    const target = state.lastFill.gallonsUsed + state.lastFill.gallons - fuelLine(state, map, level)
    const at = timeToGallonsUsed(current, target) ?? (current.gpm > 0 ? soon : null)
    if (at === null) continue
    out.push({
      id: thresholdId("fuel", level),
      kind: "fuel",
      at: Math.max(at, soon),
      payload: { tripId, level },
    })
  }

  const mile = project(current, now).mile

  for (const event of mileEvents(map)) {
    if (state.scriptedFired.includes(event.id)) continue
    const at = event.mile <= mile + ARRIVAL_MILE_EPSILON ? soon : timeToMile(current, event.mile)
    if (at === null) continue
    out.push({
      id: thresholdId("scripted", event.id),
      kind: "scripted",
      at: Math.max(at, soon),
      payload: { tripId, eventId: event.id },
    })
  }

  for (const fork of path.forks) {
    const route = altRoute(source, fork.routeId)
    const runtime = state.junctions[fork.routeId]
    if (!route || runtime?.phase === "taken" || runtime?.phase === "passed") continue
    const reachAt =
      fork.odometer <= mile + ARRIVAL_MILE_EPSILON ? soon : timeToMile(current, fork.odometer)
    if (reachAt === null) continue
    out.push({
      id: thresholdId("junction", routeTarget(route.id)),
      kind: "junction",
      at: Math.max(reachAt, soon),
      payload: { tripId, routeId: route.id },
    })
    if (route.entry.kind !== "vote" || (runtime && runtime.phase !== "ahead")) continue
    const leadMs = (route.entry.leadMinutes ?? source.tuning.skipPoll.leadMinutes) * 60_000
    out.push({
      id: thresholdId("vote-due", routeTarget(route.id)),
      kind: "vote-due",
      at: Math.max(reachAt - leadMs, runtime?.vote?.retryAt ?? 0, soon),
      payload: { tripId, routeId: route.id },
    })
  }

  const leg = currentLeg(state)
  const end = path.ends.find((e) => e.routeId === leg?.route)
  if (end) {
    const endAt =
      end.odometer <= mile + ARRIVAL_MILE_EPSILON ? soon : timeToMile(current, end.odometer)
    if (endAt !== null) {
      out.push({
        id: thresholdId("route-end", routeTarget(end.routeId)),
        kind: "route-end",
        at: Math.max(endAt, soon),
        payload: { tripId, routeId: end.routeId },
      })
    }
  }

  for (const site of sortedSites(map)) {
    const runtime = state.sites[site.id]
    if (!runtime) continue
    if (
      runtime.phase === "skipped" ||
      runtime.phase === "visited" ||
      runtime.phase === "parked" ||
      runtime.phase === "bypassed"
    ) {
      continue
    }

    const solved = timeToMile(current, site.mile)
    const arriveAt = solved ?? (site.mile <= mile + ARRIVAL_MILE_EPSILON ? soon : null)
    if (arriveAt === null) continue
    out.push({
      id: thresholdId("arrive", site.id),
      kind: "arrive",
      at: Math.max(arriveAt, soon),
      payload: { tripId, siteId: site.id },
    })

    // Pulled off just before this site: its sign and poll wait until the van leaves the stop.
    if (pullOffHold(state, map, site)) continue

    const settings = resolveSiteSettings(map, site)
    let pollAt: number | null = null
    if (settings.optional && runtime.phase === "ahead") {
      pollAt = Math.max(arriveAt - settings.pollLeadMs, runtime.vote?.retryAt ?? 0, soon)
      out.push({
        id: thresholdId("vote-due", site.id),
        kind: "vote-due",
        at: pollAt,
        payload: { tripId, siteId: site.id },
      })
    }

    if (!runtime.revealed) {
      const candidates: number[] = []
      if (settings.revealMiles > 0) {
        const revealMile = site.mile - settings.revealMiles
        candidates.push(revealMile <= mile ? soon : (timeToMile(current, revealMile) ?? soon))
      }
      // Reveal strictly before the poll opens so the sign lands first.
      if (pollAt !== null && !settings.mystery) candidates.push(pollAt - 1_000)
      if (candidates.length > 0) {
        out.push({
          id: thresholdId("reveal", site.id),
          kind: "reveal",
          at: Math.max(Math.min(...candidates), soon),
          payload: { tripId, siteId: site.id },
        })
      }
    }
  }
  return out
}
