import { conditionChoses, conditionHolds, type StoryBeat } from "@repo/road-trip-map"
import { deliverBeat } from "../../deliverBeat"
import type { FlowAcc, FlowHandler } from "../dispatch"
import type { BeatRun, BeatRunTarget } from "../../state"
import { beatRunConditionFacts } from "../../state"

function beatRunTargetOf(by: { kind: string; id?: string }): BeatRunTarget | null {
  if ((by.kind === "site" || by.kind === "event") && by.id) {
    return { kind: by.kind, id: by.id }
  }
  return null
}

function patchRun(state: { beatRuns: BeatRun[] }, target: BeatRunTarget, patch: Partial<BeatRun>) {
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
    // Keep waiting only while some poll it reads is still open.
    const pending =
      !!beat.when &&
      conditionChoses(beat.when).some(({ chose }) => nextRun.decisions?.[chose] === undefined)
    if (pending) stillWaiting.push(index)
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
