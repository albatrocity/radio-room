import { beatWhenAt, conditionHolds, type StoryBeat } from "@repo/road-trip-map"
import { flow, type FlowAcc } from "./flow/dispatch"
import { beatNarrate, findSite, type TransitionContext } from "./helpers"
import { beatRunConditionFacts, type BeatRun, type BeatRunTarget } from "./state"

/**
 * Post one armed elapsed beat and apply its outcomes (ADR 0245).
 * Returns null when the beat cannot fire yet. Appends to `acc` so a poll
 * close can deliver a follow-up in the same turn (ADR 0252).
 * `whenAt: "now"` re-checks live keys at the minute and skips silently when
 * they fail (ADR 0261).
 */
export function deliverBeat(
  acc: FlowAcc,
  ctx: TransitionContext,
  target: BeatRunTarget,
  index: number,
): FlowAcc | null {
  if (acc.next.status !== "driving") return null
  const run = acc.next.beatRuns.find(
    (r) => r.target.kind === target.kind && r.target.id === target.id,
  )
  if (!run || !run.armed.includes(index) || run.fired.includes(index)) return null
  if (target.kind === "site") {
    if (acc.next.sites[target.id]?.phase !== "parked") return null
  } else if (run.incidentId !== undefined && acc.next.incident?.id !== run.incidentId) {
    return null
  }
  const site = target.kind === "site" ? findSite(ctx.map, target.id) : undefined
  const event =
    target.kind === "event" ? ctx.map.events?.find((e) => e.id === target.id) : undefined
  const beat: StoryBeat | undefined =
    target.kind === "site" ? site?.beats?.[index] : event?.beats?.[index]
  if (!beat || typeof beat.at !== "number") return null
  if (ctx.now < run.startedAt + beat.at * 60_000) return null
  const fired = [...run.fired, index]
  const others = acc.next.beatRuns.filter((r) => r !== run)
  // Later beats may still be waiting on a poll this beat just opened (ADR 0252).
  const pending =
    (run.waiting?.some((i) => !fired.includes(i)) ?? false) ||
    Object.keys(run.votes ?? {}).length > 0
  const keep = pending || run.armed.some((i) => !fired.includes(i))
  const marked: BeatRun = { ...run, fired }
  const withFired: FlowAcc = {
    ...acc,
    next: {
      ...acc.next,
      beatRuns: keep ? [...others, marked] : others,
    },
  }
  // `whenAt: "now"`: skip quietly when live keys fail (ADR 0261).
  if (
    beatWhenAt(beat) === "now" &&
    !conditionHolds(beat.when, beatRunConditionFacts(withFired.next, target))
  ) {
    return withFired
  }
  const narrative = beatNarrate(beat, site?.icon, ctx.map.characters)
  let next: FlowAcc = {
    ...withFired,
    effects: narrative ? [...withFired.effects, narrative] : withFired.effects,
  }
  if (beat.outcomes?.length) {
    next = flow(next, ctx, {
      type: "APPLY_OUTCOMES",
      outcomes: beat.outcomes,
      source: target,
    })
  }
  return next
}
