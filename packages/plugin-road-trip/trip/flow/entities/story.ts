import {
  beatOutcomes,
  bookAt,
  bookCreditLine,
  challengeCrawl,
  fittedPartFor,
  gearSolvingOnUse,
  roadTripItemId,
  tripBook,
  vanConsumable,
  type ChallengeResult,
  type StoryBeat,
  type StoryChallengeOutcome,
  type StoryPollOutcome,
} from "@repo/road-trip-map"
import { beatNarrate, findStop, type TransitionContext, type TripEffect } from "../../helpers"
import { claimSlot, settleIncident, tellEvent } from "../../incidents"
import { armUnblockedBeats, patchRun } from "../../stay"
import { endParkedStay } from "../../stops"
import type { FlowAcc, FlowHandler } from "../dispatch"
import type { BeatRun, BeatRunTarget, ChallengeRuntime, TripLogEvent, TripState } from "../../state"
import {
  challengeKey,
  findRun,
  gearPartIds,
  openChallenges,
  readersAt,
  vanKnowledge,
} from "../../state"
import type { OutcomeSource } from "../events"
import { absorb } from "../dispatch"

/**
 * Polls and challenges on a stop's story beats (ADR 0252, 0274, 0295). A site
 * and an event run the same handlers; they part only where the stop goes on
 * without them (`challengeClosed`).
 */

function beatRunTargetOf(by: OutcomeSource): BeatRunTarget | null {
  return by.kind === "site" || by.kind === "event" ? { kind: by.kind, id: by.id } : null
}

/** Arrival outcomes can open a poll or challenge before the run was created; ensure one. */
function ensureRun(state: TripState, target: BeatRunTarget, now: number): TripState {
  if (findRun(state, target)) return state
  const run: BeatRun = { target, startedAt: now, armed: [], fired: [] }
  return { ...state, beatRuns: [...state.beatRuns, run] }
}

/**
 * OPEN_POLL: mark the poll pending on the beat run and ask the plugin to open
 * the room vote (ADR 0252).
 */
export const openPollHandler: FlowHandler = (acc, event, ctx) => {
  if (event.type !== "OPEN_POLL") return acc
  if (acc.next.status !== "loaded" && acc.next.status !== "driving") return acc
  const target = beatRunTargetOf(event.by)
  if (!target) return acc
  const pollId = event.poll.id
  const state = ensureRun(acc.next, target, ctx.now)
  const run = findRun(state, target)!
  if (run.decisions?.[pollId] !== undefined || run.votes?.[pollId]) return acc
  return {
    ...acc,
    next: patchRun(state, target, {
      votes: {
        ...run.votes,
        [pollId]: { phase: "pending", closesAt: ctx.now + Math.round(event.poll.minutes * 60_000) },
      },
    }),
    effects: [...acc.effects, { type: "open-vote", target: { kind: "story", target, pollId } }],
  }
}

function findOutcome<K extends "poll" | "challenge">(
  beats: readonly StoryBeat[] | undefined,
  kind: K,
  id: string,
): (K extends "poll" ? StoryPollOutcome : StoryChallengeOutcome) | undefined {
  const found = beatOutcomes(beats).find(
    ({ outcome }) => outcome.kind === kind && "id" in outcome && outcome.id === id,
  )?.outcome
  return found as (K extends "poll" ? StoryPollOutcome : StoryChallengeOutcome) | undefined
}

/**
 * STORY_POLL_DECIDED: record the winner, run its option's narrative and
 * outcomes (ADR 0295), then arm waiting beats whose `when` now holds.
 */
export const storyPollDecidedHandler: FlowHandler = (acc, event, ctx, emit) => {
  if (event.type !== "STORY_POLL_DECIDED") return acc
  const { target, pollId, winner } = event
  const run = findRun(acc.next, target)
  if (!run) return acc
  const { [pollId]: _closed, ...votes } = run.votes ?? {}
  let cur: FlowAcc = {
    ...acc,
    next: patchRun(acc.next, target, {
      decisions: { ...run.decisions, [pollId]: winner },
      votes: Object.keys(votes).length > 0 ? votes : undefined,
    }),
  }
  const stop = findStop(cur.next, ctx.source, target)
  const poll = findOutcome(stop?.beats, "poll", pollId)
  const option = poll?.options.find((o) => o.id === winner)
  if (poll && option && stop && target.kind === "event") {
    const total = event.votes?.reduce((sum, n) => sum + n, 0) ?? 0
    cur = {
      ...cur,
      log: [
        ...cur.log,
        {
          kind: "choice",
          eventId: target.id,
          question: poll.question,
          winner,
          label: option.label,
          ...(event.votes ? { votes: event.votes } : {}),
          defaulted: event.defaulted,
        },
      ],
      effects: [
        ...cur.effects,
        {
          type: "sign",
          variant: "info",
          icon: stop.icon,
          title: poll.question,
          body:
            total === 0
              ? `No votes. ${option.label}.`
              : event.defaulted
                ? `Tied. ${option.label}.`
                : `The room voted ${option.label}.`,
        },
      ],
    }
  }
  if (option?.narrative?.trim()) {
    cur = {
      ...cur,
      effects: [...cur.effects, { type: "narrate", body: option.narrative.trim() }],
    }
  }
  if (option?.outcomes?.length) {
    cur = emit(cur, { type: "APPLY_OUTCOMES", outcomes: option.outcomes, source: target })
  }
  cur = armUnblockedBeats(cur, ctx, target)
  return target.kind === "event" ? settleIncident(cur, ctx) : cur
}

/** Challenge log fields that say whose it is. */
function challengeEntry(
  state: TripState,
  ctx: TransitionContext,
  target: BeatRunTarget,
  challengeId: string,
  phase: Extract<TripLogEvent, { kind: "challenge" }>["phase"],
  extra: { via?: string; by?: string } = {},
): TripLogEvent {
  const stop = target.kind === "event" ? findStop(state, ctx.source, target) : undefined
  return {
    kind: "challenge",
    challengeId,
    ...(target.kind === "site" ? { siteId: target.id } : { eventId: target.id }),
    ...(stop ? { name: stop.name, icon: stop.icon } : {}),
    phase,
    ...extra,
  }
}

/** "Doug read Defensive Driving, so the jam isn't quite so slow." */
export function gearCreditLine(state: TripState, bookShortId: string | undefined): string {
  const book = bookShortId ? tripBook(bookShortId) : undefined
  const level = book ? vanKnowledge(state)[book.series] : undefined
  if (!book || !level) return ""
  return bookCreditLine(bookAt(book.series, level) ?? book, readersAt(state, book.series, level))
}

function itemNames(shortIds: readonly string[]): string {
  return shortIds.map((id) => vanConsumable(id)?.name ?? id).join(" or ")
}

/** Which items can help, as the road sign says it. */
function gearHint(challenge: StoryChallengeOutcome, crawls: boolean): string {
  const items = gearSolvingOnUse(challenge)
  if (items.length === 0) return ""
  const teaser = crawls ? items.map((id) => vanConsumable(id)?.hint).find(Boolean) : undefined
  return teaser ?? `Got a ${itemNames(items)}? Use it from the Van tab.`
}

/** A challenge's `onSolve` or `onExpire`: its line, then its outcomes. */
function applyResult(
  acc: FlowAcc,
  ctx: TransitionContext,
  target: BeatRunTarget,
  result: ChallengeResult | undefined,
  emit: Parameters<FlowHandler>[3],
): FlowAcc {
  if (!result) return acc
  const { outcomes, ...copy } = result
  const line = beatNarrate(
    { at: "arrival", ...copy },
    findStop(acc.next, ctx.source, target)?.icon,
    ctx.map.characters,
  )
  const cur = line ? { ...acc, effects: [...acc.effects, line] } : acc
  return outcomes?.length ? emit(cur, { type: "APPLY_OUTCOMES", outcomes, source: target }) : cur
}

/** Take an open challenge's hold or crawl off the van and record how it ended. */
function closeChallenge(
  state: TripState,
  target: BeatRunTarget,
  id: string,
  patch: Partial<ChallengeRuntime>,
): TripState {
  const key = challengeKey(target, id)
  const challenges = findRun(state, target)?.challenges ?? {}
  const current = challenges[id]
  if (!current) return state
  return {
    ...patchRun(state, target, { challenges: { ...challenges, [id]: { ...current, ...patch } } }),
    blockers: state.blockers.filter((b) => b.id !== key),
    speedFactors: state.speedFactors.filter((f) => f.id !== key),
  }
}

/** The stop goes on once a challenge closed: an event moves to its next step, a site may leave. */
function challengeClosed(
  acc: FlowAcc,
  ctx: TransitionContext,
  target: BeatRunTarget,
  usedItem = false,
): FlowAcc {
  const { incident, sites, blockers } = acc.next
  if (target.kind === "event" || incident?.atSiteId === target.id) {
    return settleIncident(acc, ctx, usedItem ? { quiet: "sign" } : {})
  }
  if (
    sites[target.id]?.phase !== "parked" ||
    blockers.some((b) => b.kind === "parked" && b.siteId === target.id) ||
    openChallenges(acc.next, target).length > 0
  ) {
    return acc
  }
  const left = endParkedStay(acc.next, ctx, target.id)
  return left ? absorb(acc, left) : acc
}

/**
 * CHALLENGE_OPEN: record the challenge on the beat run and stop the van, or
 * slow it when an event's challenge has a `pace` (ADR 0274, 0295). A fitted
 * part it lists solves it on the spot.
 */
export const challengeOpenHandler: FlowHandler = (acc, event, ctx, emit) => {
  if (event.type !== "CHALLENGE_OPEN" || acc.next.status !== "driving") return acc
  const { challenge } = event
  const target = beatRunTargetOf(event.by)
  if (!target) return acc
  if (target.kind === "site" && acc.next.sites[target.id]?.phase !== "parked") return acc
  // An event's run ends with it, so its departure beats can't open anything.
  if (target.kind === "event" && !findRun(acc.next, target)) return acc
  const ready = ensureRun(acc.next, target, ctx.now)
  if (findRun(ready, target)!.challenges?.[challenge.id]) return acc
  const open = (state: TripState, runtime: ChallengeRuntime) =>
    patchRun(state, target, {
      challenges: { ...findRun(state, target)?.challenges, [challenge.id]: runtime },
    })
  const stop = findStop(ready, ctx.source, target)

  const part = fittedPartFor(challenge, gearPartIds(ready, ctx.now))
  if (part) {
    const copy = part.fittedCopy ?? {
      title: `${part.name} to the rescue`,
      body: `${stop?.name ?? "Trouble"}? Not with the ${part.name}.`,
    }
    const solved: FlowAcc = {
      next: open(ready, { phase: "solved", openedAt: ctx.now, via: part.shortId, by: "van" }),
      log: [
        ...acc.log,
        target.kind === "event" && stop
          ? {
              kind: "incident",
              incident: target.id,
              name: stop.name,
              icon: stop.icon,
              source: acc.next.incident?.source ?? "scripted",
              step: "immune",
              partId: part.shortId,
            }
          : challengeEntry(ready, ctx, target, challenge.id, "solved", { via: part.shortId }),
      ],
      effects: [...acc.effects, { type: "sign", variant: "success", icon: part.emoji, ...copy }],
    }
    // No settling here: the rest of this outcome list still has to apply.
    return armUnblockedBeats(applyResult(solved, ctx, target, challenge.onSolve, emit), ctx, target)
  }

  let cur: FlowAcc = { ...acc, next: ready }
  if (target.kind === "event") cur = claimSlot(cur, ctx, target.id)
  const crawl =
    target.kind === "event" && challenge.pace !== undefined
      ? challengeCrawl(challenge, {
          parts: gearPartIds(cur.next, ctx.now),
          knowledge: vanKnowledge(cur.next),
        })
      : undefined
  const endsAt =
    challenge.holdUntilMinutes !== undefined
      ? ctx.now + Math.round(challenge.holdUntilMinutes * 60_000 * (crawl?.durationScale ?? 1))
      : undefined
  const key = challengeKey(target, challenge.id)
  const opened = open(cur.next, {
    phase: "open",
    openedAt: ctx.now,
    ...(endsAt !== undefined ? { endsAt } : {}),
    ...(crawl ? { crawls: true } : {}),
  })
  cur = {
    ...cur,
    next: crawl
      ? {
          ...opened,
          speedFactors: [
            ...opened.speedFactors,
            {
              id: key,
              factor: crawl.factor,
              ...(endsAt !== undefined ? { until: endsAt } : {}),
              source: target.id,
              label: stop?.name ?? target.id,
            },
          ],
        }
      : {
          ...opened,
          blockers: [
            ...opened.blockers,
            {
              id: key,
              kind: "challenge",
              since: ctx.now,
              challengeId: challenge.id,
              ...(target.kind === "site" ? { siteId: target.id } : { eventId: target.id }),
            },
          ],
        },
    log: [...cur.log, challengeEntry(opened, ctx, target, challenge.id, "opened")],
  }
  const hint = gearHint(challenge, crawl !== undefined)
  if (target.kind === "event") {
    cur = tellEvent(cur, target.id, stop, gearCreditLine(cur.next, crawl?.credit))
    // A prompt has its own sign, which carries the hint.
    if (!challenge.prompt) cur = tellEvent(cur, target.id, stop, hint)
  }
  const effects: TripEffect[] = []
  if (challenge.prompt) {
    const answers = challenge.resolutions?.some((r) => r.kind === "answer")
    const body = [answers ? "Answer in chat." : "", hint].filter(Boolean).join(" ")
    effects.push({
      type: "sign",
      variant: "info",
      ...(target.kind === "event" && stop ? { icon: stop.icon } : {}),
      title: challenge.prompt,
      ...(body ? { body } : {}),
    })
  }
  const usable = gearSolvingOnUse(challenge)
  if (usable.length > 0 && !crawl) {
    const within =
      endsAt !== undefined ? ` in the next ${Math.round((endsAt - ctx.now) / 1000)}s` : ""
    effects.push({
      type: "nudge-holders",
      itemIds: usable.map(roadTripItemId),
      message: `${stop?.icon ?? "🚐"} ${stop?.name ?? "Trouble"}! You have a ${itemNames(usable)}: use it from the Van tab${within}.`,
    })
  }
  return { ...cur, effects: [...cur.effects, ...effects] }
}

/** CHALLENGE_SOLVED: first solve wins; deliver onSolve; then the stop goes on. */
export const challengeSolvedHandler: FlowHandler = (acc, event, ctx, emit) => {
  if (event.type !== "CHALLENGE_SOLVED") return acc
  const { target, id, via, by } = event
  if (findRun(acc.next, target)?.challenges?.[id]?.phase !== "open") return acc
  const stop = findStop(acc.next, ctx.source, target)
  const authored = findOutcome(stop?.beats, "challenge", id)
  const item = event.itemUserName !== undefined ? vanConsumable(via) : undefined
  let cur: FlowAcc = {
    next: closeChallenge(acc.next, target, id, { phase: "solved", via, by }),
    log: [...acc.log, challengeEntry(acc.next, ctx, target, id, "solved", { via, by })],
    effects: acc.effects,
  }
  if (item) {
    const incident = acc.next.incident
    if (target.kind === "event" && stop) {
      cur.log = [
        ...cur.log,
        {
          kind: "incident",
          incident: target.id,
          name: stop.name,
          icon: stop.icon,
          source: incident?.source ?? "scripted",
          step: "resolved",
          resolvedBy: { userId: by, name: event.itemUserName!, itemId: roadTripItemId(via) },
        },
      ]
    }
    cur.effects = [
      ...cur.effects,
      {
        type: "sign",
        variant: "success",
        icon: item.emoji,
        title: `${event.itemUserName} ${item.resolvedCopy.title}`,
        body: item.resolvedCopy.body,
      },
    ]
  }
  const before = cur.effects.length
  cur = applyResult(cur, ctx, target, authored?.onSolve, emit)
  // Attribute enqueue to the solver when a listener solved it.
  if (by !== "host") {
    cur = {
      ...cur,
      effects: cur.effects.map((effect, i) =>
        i >= before && effect.type === "enqueue" && effect.addedBy === undefined
          ? { ...effect, addedBy: by }
          : effect,
      ),
    }
  }
  return challengeClosed(armUnblockedBeats(cur, ctx, target), ctx, target, item !== undefined)
}

/** CHALLENGE_EXPIRED: its time limit passed; deliver onExpire; then the stop goes on (ADR 0295). */
export const challengeExpiredHandler: FlowHandler = (acc, event, ctx, emit) => {
  if (event.type !== "CHALLENGE_EXPIRED") return acc
  const { target, id } = event
  if (findRun(acc.next, target)?.challenges?.[id]?.phase !== "open") return acc
  const authored = findOutcome(findStop(acc.next, ctx.source, target)?.beats, "challenge", id)
  const closed: FlowAcc = {
    ...acc,
    next: closeChallenge(acc.next, target, id, { phase: "expired" }),
    log: [...acc.log, challengeEntry(acc.next, ctx, target, id, "expired")],
  }
  const applied = applyResult(closed, ctx, target, authored?.onExpire, emit)
  return challengeClosed(armUnblockedBeats(applied, ctx, target), ctx, target)
}

/**
 * CHALLENGE_ABANDONED: drop every open challenge on the stop without its
 * payoff. Whoever sends it ends the stop. Departure beats see not-solved.
 */
export const challengeAbandonedHandler: FlowHandler = (acc, event, ctx) => {
  if (event.type !== "CHALLENGE_ABANDONED") return acc
  return openChallenges(acc.next, event.target).reduce<FlowAcc>(
    (cur, { target, id }) => ({
      ...cur,
      next: closeChallenge(cur.next, target, id, { phase: "abandoned", via: "abandoned" }),
      log: [...cur.log, challengeEntry(cur.next, ctx, target, id, "abandoned")],
    }),
    acc,
  )
}

/** ENQUEUE_TRACK: queue write happens after the CAS. */
export const enqueueTrackHandler: FlowHandler = (acc, event) => {
  if (event.type !== "ENQUEUE_TRACK") return acc
  return {
    ...acc,
    effects: [
      ...acc.effects,
      {
        type: "enqueue",
        at: event.at,
        track: event.track,
        ...(event.addedBy ? { addedBy: event.addedBy } : {}),
      },
    ],
    log: [
      ...acc.log,
      {
        kind: "enqueue",
        title: event.track.title,
        artist: event.track.artist,
        placement: event.at,
      },
    ],
  }
}
