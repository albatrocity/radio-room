import {
  conditionChoses,
  conditionHolds,
  conditionReadsSolved,
  conditionSolved,
  type StoryBeat,
  type StoryChallengeOutcome,
} from "@repo/road-trip-map"
import { deliverBeat } from "../../deliverBeat"
import { beatNarrate, findSite } from "../../helpers"
import { endParkedStay } from "../../stops"
import type { FlowAcc, FlowHandler } from "../dispatch"
import type { BeatRun, BeatRunTarget, ChallengeRuntime } from "../../state"
import { beatRunConditionFacts, siteHasOpenChallenge } from "../../state"

function beatRunTargetOf(by: { kind: string; id?: string }): BeatRunTarget | null {
  if ((by.kind === "site" || by.kind === "event") && by.id) {
    return { kind: by.kind, id: by.id }
  }
  return null
}

function patchRun<T extends { beatRuns: BeatRun[] }>(
  state: T,
  target: BeatRunTarget,
  patch: Partial<BeatRun>,
): T {
  return {
    ...state,
    beatRuns: state.beatRuns.map((run) =>
      run.target.kind === target.kind && run.target.id === target.id ? { ...run, ...patch } : run,
    ),
  }
}

function findRun(state: { beatRuns: BeatRun[] }, target: BeatRunTarget): BeatRun | undefined {
  return state.beatRuns.find((r) => r.target.kind === target.kind && r.target.id === target.id)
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
  let state = acc.next
  let run = findRun(state, target)
  if (!run) {
    // Arrival outcomes can open a poll before the run was created; ensure one.
    run = { target, startedAt: ctx.now, armed: [], fired: [] }
    state = { ...state, beatRuns: [...state.beatRuns, run] }
  }
  if (run.decisions?.[event.poll.id] !== undefined) return acc
  if (run.votes?.[event.poll.id]) return acc
  const votes = { ...run.votes, [event.poll.id]: { phase: "pending" as const } }
  state = patchRun(state, target, { votes })
  return {
    ...acc,
    next: state,
    effects: [
      ...acc.effects,
      {
        type: "open-vote",
        target: { kind: "story", target, pollId: event.poll.id },
      },
    ],
  }
}

/**
 * STORY_POLL_DECIDED: record the winner and arm waiting beats whose `when`
 * now holds (ADR 0252). A follow-up whose minute has already passed fires in
 * this same turn. Waiting for a schedule would drop it: durable callbacks
 * cannot be armed less than a second out, and a beat due at the close is
 * solved only half a second ahead.
 */
export const storyPollDecidedHandler: FlowHandler = (acc, event, ctx) => {
  if (event.type !== "STORY_POLL_DECIDED") return acc
  const run = findRun(acc.next, event.target)
  if (!run) return acc
  const votes = { ...run.votes }
  delete votes[event.pollId]
  const decisions = { ...run.decisions, [event.pollId]: event.winner }
  let nextRun: BeatRun = {
    ...run,
    decisions,
    ...(Object.keys(votes).length > 0 ? { votes } : { votes: undefined }),
  }
  const beats: readonly StoryBeat[] | undefined =
    event.target.kind === "site"
      ? ctx.source.sites.find((s) => s.id === event.target.id)?.beats
      : ctx.source.events?.find((e) => e.id === event.target.id)?.beats
  const facts = beatRunConditionFacts(
    { keyItems: acc.next.keyItems, beatRuns: [nextRun] },
    event.target,
  )
  const stillWaiting: number[] = []
  const newlyArmed: number[] = []
  for (const index of nextRun.waiting ?? []) {
    if (nextRun.armed.includes(index) || nextRun.fired.includes(index)) continue
    const beat = beats?.[index]
    if (!beat || typeof beat.at !== "number") continue
    if (conditionHolds(beat.when, facts)) {
      newlyArmed.push(index)
      continue
    }
    // Keep waiting while a poll or challenge it reads is still open.
    const pendingPoll =
      !!beat.when &&
      conditionChoses(beat.when).some(({ chose }) => nextRun.decisions?.[chose] === undefined)
    const pendingSolve =
      !!beat.when &&
      conditionSolved(beat.when).some(({ solved }) => nextRun.challenges?.[solved]?.phase !== "solved")
    if (pendingPoll || pendingSolve) stillWaiting.push(index)
  }
  nextRun = {
    ...nextRun,
    armed: [...nextRun.armed, ...newlyArmed],
    ...(stillWaiting.length > 0 ? { waiting: stillWaiting } : { waiting: undefined }),
  }
  const dueNow = newlyArmed.filter((index) => {
    const at = beats?.[index]?.at
    return typeof at === "number" && ctx.now >= nextRun.startedAt + at * 60_000
  })
  let cur: FlowAcc = { ...acc, next: patchRun(acc.next, event.target, nextRun) }
  for (const index of dueNow) {
    const delivered = deliverBeat(cur, ctx, event.target, index)
    if (delivered) cur = delivered
  }
  return cur
}

function beatsFor(ctx: { source: { sites: { id: string; beats?: StoryBeat[] }[]; events?: { id: string; beats?: StoryBeat[] }[] } }, target: BeatRunTarget): readonly StoryBeat[] | undefined {
  return target.kind === "site"
    ? ctx.source.sites.find((s) => s.id === target.id)?.beats
    : ctx.source.events?.find((e) => e.id === target.id)?.beats
}

function findChallenge(
  beats: readonly StoryBeat[] | undefined,
  id: string,
): StoryChallengeOutcome | undefined {
  for (const beat of beats ?? []) {
    for (const outcome of beat.outcomes ?? []) {
      if (outcome.kind === "challenge" && outcome.id === id) return outcome
    }
  }
  return undefined
}

function armSolvedBeats(acc: FlowAcc, ctx: Parameters<FlowHandler>[2], target: BeatRunTarget): FlowAcc {
  const run = findRun(acc.next, target)
  if (!run) return acc
  const beats = beatsFor(ctx, target)
  const facts = beatRunConditionFacts({ keyItems: acc.next.keyItems, beatRuns: [run] }, target)
  const stillWaiting: number[] = []
  const newlyArmed: number[] = []
  for (const index of run.waiting ?? []) {
    if (run.armed.includes(index) || run.fired.includes(index)) continue
    const beat = beats?.[index]
    if (!beat || typeof beat.at !== "number") continue
    if (conditionHolds(beat.when, facts)) {
      newlyArmed.push(index)
      continue
    }
    const pendingPoll =
      !!beat.when &&
      conditionChoses(beat.when).some(({ chose }) => run.decisions?.[chose] === undefined)
    const pendingSolve =
      !!beat.when &&
      conditionReadsSolved(beat.when) &&
      conditionSolved(beat.when).some(({ solved }) => run.challenges?.[solved]?.phase !== "solved")
    if (pendingPoll || pendingSolve) stillWaiting.push(index)
  }
  const nextRun: BeatRun = {
    ...run,
    armed: [...run.armed, ...newlyArmed],
    ...(stillWaiting.length > 0 ? { waiting: stillWaiting } : { waiting: undefined }),
  }
  const dueNow = newlyArmed.filter((index) => {
    const at = beats?.[index]?.at
    return typeof at === "number" && ctx.now >= nextRun.startedAt + at * 60_000
  })
  let cur: FlowAcc = { ...acc, next: patchRun(acc.next, target, nextRun) }
  for (const index of dueNow) {
    const delivered = deliverBeat(cur, ctx, target, index)
    if (delivered) cur = delivered
  }
  return cur
}

/** CHALLENGE_OPEN: add the hold and record the challenge on the beat run (ADR 0274). */
export const challengeOpenHandler: FlowHandler = (acc, event, ctx) => {
  if (event.type !== "CHALLENGE_OPEN") return acc
  if (acc.next.status !== "driving") return acc
  const target = beatRunTargetOf(event.by)
  if (!target || target.kind !== "site") return acc
  if (acc.next.sites[target.id]?.phase !== "parked") return acc
  let state = acc.next
  let run = findRun(state, target)
  if (!run) {
    run = { target, startedAt: ctx.now, armed: [], fired: [] }
    state = { ...state, beatRuns: [...state.beatRuns, run] }
  }
  if (run.challenges?.[event.challenge.id]) return acc
  const runtime: ChallengeRuntime = { phase: "open", openedAt: ctx.now }
  state = patchRun(state, target, {
    challenges: { ...run.challenges, [event.challenge.id]: runtime },
  })
  const until =
    event.challenge.holdUntilMinutes !== undefined
      ? ctx.now + event.challenge.holdUntilMinutes * 60_000
      : undefined
  const effects = [...acc.effects]
  if (event.challenge.prompt) {
    effects.push({
      type: "sign",
      variant: "info",
      title: event.challenge.prompt,
      body: "Answer in chat.",
    })
  }
  return {
    ...acc,
    next: {
      ...state,
      blockers: [
        ...state.blockers,
        {
          id: `challenge:${target.id}:${event.challenge.id}`,
          kind: "challenge",
          since: ctx.now,
          siteId: target.id,
          challengeId: event.challenge.id,
          ...(until !== undefined ? { until } : {}),
        },
      ],
    },
    effects,
    log: [
      ...acc.log,
      { kind: "challenge", challengeId: event.challenge.id, siteId: target.id, phase: "opened" },
    ],
  }
}

/** CHALLENGE_SOLVED: first solve wins; deliver onSolve; leave if the park already ended. */
export const challengeSolvedHandler: FlowHandler = (acc, event, ctx, emit) => {
  if (event.type !== "CHALLENGE_SOLVED") return acc
  const run = findRun(acc.next, event.target)
  const current = run?.challenges?.[event.id]
  if (!run || !current || current.phase !== "open") return acc
  const challenges = {
    ...run.challenges,
    [event.id]: { ...current, phase: "solved" as const, via: event.via, by: event.by },
  }
  let cur: FlowAcc = {
    ...acc,
    next: {
      ...patchRun(acc.next, event.target, { challenges }),
      blockers: acc.next.blockers.filter(
        (b) => !(b.kind === "challenge" && b.challengeId === event.id),
      ),
    },
    log: [
      ...acc.log,
      {
        kind: "challenge",
        challengeId: event.id,
        siteId: event.target.kind === "site" ? event.target.id : undefined,
        phase: "solved",
        via: event.via,
        by: event.by,
      },
    ],
  }
  const authored = findChallenge(beatsFor(ctx, event.target), event.id)
  const site = event.target.kind === "site" ? findSite(ctx.map, event.target.id) : undefined
  if (authored?.onSolve) {
    const line = beatNarrate(
      {
        at: "arrival",
        ...(authored.onSolve.narrative ? { narrative: authored.onSolve.narrative } : {}),
        ...(authored.onSolve.narrativeVariant
          ? { narrativeVariant: authored.onSolve.narrativeVariant }
          : {}),
        ...(authored.onSolve.speaker ? { speaker: authored.onSolve.speaker } : {}),
      },
      site?.icon,
      ctx.map.characters,
    )
    if (line) cur = { ...cur, effects: [...cur.effects, line] }
    if (authored.onSolve.outcomes?.length) {
      cur = emit(cur, {
        type: "APPLY_OUTCOMES",
        outcomes: authored.onSolve.outcomes,
        source: event.target,
      })
      // Attribute enqueue to the solver when a listener solved it.
      if (event.by !== "host") {
        cur = {
          ...cur,
          effects: cur.effects.map((effect) =>
            effect.type === "enqueue" && effect.addedBy === undefined
              ? { ...effect, addedBy: event.by }
              : effect,
          ),
        }
      }
    }
  }
  cur = armSolvedBeats(cur, ctx, event.target)
  if (
    event.target.kind === "site" &&
    cur.next.sites[event.target.id]?.phase === "parked" &&
    !cur.next.blockers.some((b) => b.kind === "parked" && b.siteId === event.target.id) &&
    !siteHasOpenChallenge(cur.next, event.target.id)
  ) {
    const left = endParkedStay(cur.next, ctx, event.target.id)
    if (left) {
      cur = {
        next: left.next,
        log: [...cur.log, ...(left.log ?? [])],
        effects: [...cur.effects, ...(left.effects ?? [])],
      }
    }
  }
  return cur
}

/** CHALLENGE_ABANDONED: clear holds; Leave now then finishPark. Departure beats see not-solved. */
export const challengeAbandonedHandler: FlowHandler = (acc, event, ctx) => {
  if (event.type !== "CHALLENGE_ABANDONED") return acc
  const siteId =
    event.siteId ??
    Object.entries(acc.next.sites).find(([, runtime]) => runtime.phase === "parked")?.[0]
  if (!siteId) return acc
  const target: BeatRunTarget = { kind: "site", id: siteId }
  const run = findRun(acc.next, target)
  const openIds = Object.entries(run?.challenges ?? {})
    .filter(([, challenge]) => challenge.phase === "open")
    .map(([id]) => id)
  if (openIds.length === 0 && !siteHasOpenChallenge(acc.next, siteId)) return acc
  const challenges = { ...run?.challenges }
  for (const id of openIds) {
    const current = challenges[id]
    if (current) challenges[id] = { ...current, phase: "abandoned", via: "abandoned" }
  }
  return {
    ...acc,
    next: {
      ...(run ? patchRun(acc.next, target, { challenges }) : acc.next),
      blockers: acc.next.blockers.filter((b) => !(b.kind === "challenge" && b.siteId === siteId)),
    },
    log: [
      ...acc.log,
      ...openIds.map((id) => ({
        kind: "challenge" as const,
        challengeId: id,
        siteId,
        phase: "abandoned" as const,
      })),
    ],
  }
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
