import {
  conditionChoses,
  conditionHolds,
  conditionSolved,
  type StoryBeat,
} from "@repo/road-trip-map"
import { deliverBeat } from "./deliverBeat"
import type { FlowAcc } from "./flow/dispatch"
import type { TripFlowEvent } from "./flow/events"
import {
  armedElapsedBeatIndexes,
  findStop,
  waitingElapsedBeatIndexes,
  type TransitionContext,
} from "./helpers"
import {
  beatRunConditionFacts,
  conditionFacts,
  findRun,
  sameStop,
  type BeatRun,
  type BeatRunTarget,
  type TripState,
} from "./state"

/**
 * What a site stay and a running event share (ADR 0295): the run its story
 * beats live on. Sites and events differ in what starts and ends them, not in
 * how their beats arm, wait, and close.
 */

/** A fresh run for a stop, with its elapsed beats armed or waiting (ADR 0245, 0252). */
export function newRun(
  state: TripState,
  target: BeatRunTarget,
  beats: readonly StoryBeat[] | undefined,
  now: number,
  incidentId?: string,
): BeatRun {
  const facts = conditionFacts(state)
  const waiting = waitingElapsedBeatIndexes(beats, facts)
  return {
    target,
    startedAt: now,
    armed: armedElapsedBeatIndexes(beats, facts),
    fired: [],
    ...(waiting.length > 0 ? { waiting } : {}),
    ...(incidentId ? { incidentId } : {}),
  }
}

/** Something on the run can still happen: a beat to fire, a poll, or a challenge. */
export function runPending(run: BeatRun): boolean {
  const unfired = (index: number) => !run.fired.includes(index)
  return (
    run.armed.some(unfired) ||
    (run.waiting?.some(unfired) ?? false) ||
    Object.keys(run.votes ?? {}).length > 0 ||
    Object.values(run.challenges ?? {}).some((challenge) => challenge.phase === "open")
  )
}

/** Put `run` in place of any run its stop already has. */
export function withRun(state: TripState, run: BeatRun): TripState {
  return {
    ...state,
    beatRuns: [...state.beatRuns.filter((r) => !sameStop(r.target, run.target)), run],
  }
}

export function patchRun(
  state: TripState,
  target: BeatRunTarget,
  patch: Partial<BeatRun>,
): TripState {
  return {
    ...state,
    beatRuns: state.beatRuns.map((run) =>
      sameStop(run.target, target) ? { ...run, ...patch } : run,
    ),
  }
}

export function dropRun(state: TripState, target: BeatRunTarget): TripState {
  return { ...state, beatRuns: state.beatRuns.filter((run) => !sameStop(run.target, target)) }
}

/** Close the stop's open polls, so departure beats see the winners (ADR 0252). */
export function closePollEvents(state: TripState, target: BeatRunTarget): TripFlowEvent[] {
  return Object.entries(findRun(state, target)?.votes ?? {})
    .filter(([, vote]) => vote.phase === "open" || vote.phase === "pending")
    .map(([pollId]) => ({ type: "VOTE_CLOSED", target: { kind: "story", target, pollId } }))
}

/**
 * Arm waiting beats whose `when` holds now that a poll or challenge closed
 * (ADR 0252, 0274). A follow-up whose minute has already passed fires in this
 * same turn. Waiting for a schedule would drop it: durable callbacks cannot be
 * armed less than a second out.
 */
export function armUnblockedBeats(
  acc: FlowAcc,
  ctx: TransitionContext,
  target: BeatRunTarget,
): FlowAcc {
  const run = findRun(acc.next, target)
  if (!run) return acc
  const beats = findStop(acc.next, ctx.map, target)?.beats
  const facts = beatRunConditionFacts(acc.next, target)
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
    // Keep waiting while a poll or challenge it reads can still change the answer.
    const pendingPoll =
      !!beat.when &&
      conditionChoses(beat.when).some(({ chose }) => run.decisions?.[chose] === undefined)
    const pendingSolve =
      !!beat.when &&
      conditionSolved(beat.when).some(({ solved }) => {
        const phase = run.challenges?.[solved]?.phase
        return phase === undefined || phase === "open"
      })
    if (pendingPoll || pendingSolve) stillWaiting.push(index)
  }
  let cur: FlowAcc = {
    ...acc,
    next: patchRun(acc.next, target, {
      armed: [...run.armed, ...newlyArmed],
      waiting: stillWaiting.length > 0 ? stillWaiting : undefined,
    }),
  }
  for (const index of newlyArmed) {
    const at = beats?.[index]?.at
    if (typeof at !== "number" || ctx.now < run.startedAt + at * 60_000) continue
    cur = deliverBeat(cur, ctx, target, index) ?? cur
  }
  return cur
}
