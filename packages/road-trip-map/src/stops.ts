import {
  MAIN_ROUTE_ID,
  type PollOption,
  type StoryBeat,
  type TripMap,
  type TripOutcome,
  type TripStop,
} from "./schema"

/**
 * Reading `map.stops` (ADR 0295). Every reader goes through these instead of
 * filtering the list itself, so what counts as a site or an event is decided once.
 */

/** Works on parsed maps, authored input, and Studio drafts alike. */
type WithStops<S extends { kind: string }> = { stops: readonly S[] }
type OfKind<S, K> = Extract<S, { kind: K }>

type Split = { size: number; sites: unknown[]; events: unknown[] }

/** Keyed on the list, so repeated reads of one map get the same arrays (React deps, hot paths). */
const splits = new WeakMap<readonly unknown[], Split>()

function split(stops: readonly { kind: string }[]): Split {
  let hit = splits.get(stops)
  if (!hit || hit.size !== stops.length) {
    hit = {
      size: stops.length,
      sites: stops.filter((stop) => stop.kind === "site"),
      events: stops.filter((stop) => stop.kind === "event"),
    }
    splits.set(stops, hit)
  }
  return hit
}

/** The map's sites, in authored order. */
export function mapSites<S extends { kind: string }>(
  map: WithStops<S>,
): readonly OfKind<S, "site">[] {
  return split(map.stops).sites as OfKind<S, "site">[]
}

/** The map's events, in authored order. */
export function mapEvents<S extends { kind: string }>(
  map: WithStops<S>,
): readonly OfKind<S, "event">[] {
  return split(map.stops).events as OfKind<S, "event">[]
}

/** JSON path of a stop, for editor highlighting: `stops.4`. */
export function stopPath(map: Pick<TripMap, "stops">, stop: TripStop): string {
  return `stops.${map.stops.indexOf(stop)}`
}

/**
 * Stops in reading order: by road (main first, then `routes` order), then mile.
 * Fuel events go last and keep their order, which is a fallback chain (ADR 0248).
 */
export function sortStops(map: Pick<TripMap, "stops" | "routes">): TripStop[] {
  const roads = [MAIN_ROUTE_ID, ...(map.routes ?? []).map((route) => route.id)]
  const road = (stop: TripStop) => {
    const index = roads.indexOf(stop.route ?? MAIN_ROUTE_ID)
    return index < 0 ? roads.length : index
  }
  const isFuel = (stop: TripStop) => stop.kind === "event" && stop.trigger === "fuel"
  return map.stops
    .map((stop, index) => ({ stop, index }))
    .sort((a, b) => {
      const fuel = Number(isFuel(a.stop)) - Number(isFuel(b.stop))
      if (fuel !== 0) return fuel
      if (isFuel(a.stop)) return a.index - b.index
      return (
        road(a.stop) - road(b.stop) ||
        (a.stop.mile ?? Number.POSITIVE_INFINITY) - (b.stop.mile ?? Number.POSITIVE_INFINITY) ||
        a.index - b.index
      )
    })
    .map(({ stop }) => stop)
}

/** Outcomes authored inside another outcome, with their path under it and what triggers them. */
export function nestedOutcomes(
  outcome: TripOutcome,
): { path: string; label: string; outcomes: readonly TripOutcome[] }[] {
  if (outcome.kind === "poll") {
    return outcome.options.map((option: PollOption, i) => ({
      path: `options.${i}.outcomes`,
      label: option.label,
      outcomes: option.outcomes ?? [],
    }))
  }
  if (outcome.kind !== "challenge") return []
  return [
    { path: "onSolve.outcomes", label: "on solve", outcomes: outcome.onSolve?.outcomes ?? [] },
    { path: "onExpire.outcomes", label: "out of time", outcomes: outcome.onExpire?.outcomes ?? [] },
  ]
}

export type VisitedOutcome = {
  outcome: TripOutcome
  /** Path under the beat list: `beats.0.outcomes.1.onSolve.outcomes.0`. */
  path: string
  beat: StoryBeat
  beatIndex: number
  /** What triggers it when it's nested: `["on solve"]`. Empty on the beat itself. */
  within: string[]
}

/** Every outcome on a stop's beats, nested ones included, in authored order. */
export function beatOutcomes(beats: readonly StoryBeat[] | undefined): VisitedOutcome[] {
  const out: VisitedOutcome[] = []
  ;(beats ?? []).forEach((beat, beatIndex) => {
    const visit = (outcomes: readonly TripOutcome[], prefix: string, within: string[]) => {
      outcomes.forEach((outcome, i) => {
        const path = `${prefix}.${i}`
        out.push({ outcome, path, beat, beatIndex, within })
        for (const nested of nestedOutcomes(outcome)) {
          visit(nested.outcomes, `${path}.${nested.path}`, [...within, nested.label])
        }
      })
    }
    visit(beat.outcomes ?? [], `beats.${beatIndex}.outcomes`, [])
  })
  return out
}
