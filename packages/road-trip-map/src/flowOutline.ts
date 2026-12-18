import { conditionKeys, describeCondition } from "./conditions"
import { fuelPlan, parkPlan } from "./derive"
import { enumeratePaths, forkParent, pathLabel, rejoinRoute, routeLength, siteRoute } from "./paths"
import type { JunctionDecision, TripCondition, TripMap, TripOutcome } from "./schema"
import { tripKeyItemDefinitionId } from "./tripKeyItems"
import { tripMapItemShortId } from "./tripMaps"
import { roadTripItemId } from "./van"
/**
 * How a trip map flows, for authors (ADR 0222): the road network, which
 * layers exist and what unlocks them, what diverts to each route, and every
 * path through the forks with its length and fuel. Game Studio's Flow panel
 * renders this; lint reads the same sources, so the two can't disagree.
 */

export type OutcomeSourceRef = {
  outcome: TripOutcome
  /** JSON path of the outcome, for editor highlighting. */
  path: string
  /** "Welcome Center", "Road closed (Detour)". */
  name: string
  /** The source's route and route mile, when it has one (sites and mile events). */
  route?: string
  mile?: number
}

/** A `when` in the map (ADR 0230), with where it's authored. */
export type ConditionSourceRef = {
  condition: TripCondition
  /** JSON path of the `when`, for editor highlighting. */
  path: string
  /** "Belfry Legacy Media, on arrival", "Scenic Overlook shop". */
  name: string
}

function beatAtLabel(at: "arrival" | "departure" | number): string {
  if (at === "arrival") return "on arrival"
  if (at === "departure") return "on departure"
  return `at +${at} min`
}

/** Every condition in the map: on outcomes, story beats, and shop offers. */
export function conditionSources(map: TripMap): ConditionSourceRef[] {
  const out: ConditionSourceRef[] = []
  for (const { outcome, path, name } of outcomeSources(map)) {
    if (outcome.when) out.push({ condition: outcome.when, path: `${path}.when`, name })
  }
  map.sites.forEach((site, index) => {
    ;(site.beats ?? []).forEach((beat, b) => {
      if (beat.when) {
        out.push({
          condition: beat.when,
          path: `sites.${index}.beats.${b}.when`,
          name: `${site.name}, ${beatAtLabel(beat.at)}`,
        })
      }
    })
    ;(site.shop?.offers ?? []).forEach((offer, i) => {
      if (offer.when) {
        out.push({
          condition: offer.when,
          path: `sites.${index}.shop.offers.${i}.when`,
          name: `${site.name} shop`,
        })
      }
    })
  })
  ;(map.events ?? []).forEach((event, index) => {
    if (event.when) {
      out.push({ condition: event.when, path: `events.${index}.when`, name: event.name })
    }
    ;(event.beats ?? []).forEach((beat, b) => {
      if (beat.when) {
        out.push({
          condition: beat.when,
          path: `events.${index}.beats.${b}.when`,
          name: `${event.name}, ${beatAtLabel(beat.at)}`,
        })
      }
    })
  })
  return out
}

const CONDITIONAL_NAME = /^(.*) \(if (.+)\)$/

/** A source's name with its condition: "Belfry (if van has Overlook Ticket Stub)". */
function conditionalName(map: TripMap, source: OutcomeSourceRef): string {
  if (!source.outcome.when) return source.name
  const keyName = (id: string) => map.keyItems?.find((k) => k.id === id)?.name ?? id
  return `${source.name} (if ${describeCondition(source.outcome.when, keyName)})`
}

/**
 * Split a `conditionalName` back into its source name and described
 * condition, so a renderer can style the condition (the overview's key pill).
 */
export function splitConditionalName(text: string): { name: string; condition?: string } {
  const match = CONDITIONAL_NAME.exec(text)
  return match ? { name: match[1]!, condition: match[2]! } : { name: text }
}

/** Every outcome in the map, with where it's authored. */
export function outcomeSources(map: TripMap): OutcomeSourceRef[] {
  const out: OutcomeSourceRef[] = []
  map.sites.forEach((site, index) => {
    ;(site.beats ?? []).forEach((beat, b) => {
      ;(beat.outcomes ?? []).forEach((outcome, i) => {
        const path = `sites.${index}.beats.${b}.outcomes.${i}`
        const name = beat.at === "arrival" ? site.name : `${site.name}, ${beatAtLabel(beat.at)}`
        out.push({
          outcome,
          path,
          name,
          route: siteRoute(site),
          mile: site.mile,
        })
        if (outcome.kind === "challenge") {
          ;(outcome.onSolve?.outcomes ?? []).forEach((nested, n) =>
            out.push({
              outcome: nested,
              path: `${path}.onSolve.outcomes.${n}`,
              name: `${name} (on solve)`,
              route: siteRoute(site),
              mile: site.mile,
            }),
          )
        }
      })
    })
  })
  ;(map.events ?? []).forEach((event, index) => {
    const at = event.mile !== undefined ? { route: siteRoute(event), mile: event.mile } : {}
    ;(event.beats ?? []).forEach((beat, b) => {
      ;(beat.outcomes ?? []).forEach((outcome, i) => {
        const path = `events.${index}.beats.${b}.outcomes.${i}`
        const name = beat.at === "arrival" ? event.name : `${event.name}, ${beatAtLabel(beat.at)}`
        out.push({ outcome, path, name, ...at })
        if (outcome.kind === "challenge") {
          ;(outcome.onSolve?.outcomes ?? []).forEach((nested, n) =>
            out.push({
              outcome: nested,
              path: `${path}.onSolve.outcomes.${n}`,
              name: `${name} (on solve)`,
              ...at,
            }),
          )
        }
      })
    })
    ;(event.resolution ?? []).forEach((entry, r) => {
      if (entry.kind !== "choice") return
      entry.options.forEach((option, o) =>
        option.outcomes.forEach((outcome, i) =>
          out.push({
            outcome,
            path: `events.${index}.resolution.${r}.options.${o}.outcomes.${i}`,
            name: `${event.name} (${option.label})`,
            ...at,
          }),
        ),
      )
    })
  })
  return out
}

export type TripFlowRoute = {
  id: string
  name: string
  icon?: string
  /** Parent route id and the route-local mile of the fork. */
  from: { route: string; mile: number }
  end: { kind: "rejoin"; route: string; mile: number } | { kind: "destination" }
  entry: { kind: "vote"; default: JunctionDecision; mystery: boolean } | { kind: "outcome" }
  /** The layer that must be unlocked for the fork to exist. */
  layer?: string
  miles: number
  /** Sources whose outcomes divert to it. */
  divertedBy: string[]
}

export type TripFlowLayer = {
  id: string
  name: string
  icon: string
  unlockedBy: string[]
  lockedBy: string[]
  /** Names of the trip maps whose use unlocks it (ADR 0227). */
  maps: string[]
  sites: string[]
  events: string[]
  /** Routes whose fork it gates. */
  forks: string[]
}

export type TripFlowPath = {
  label: string
  decisions: Record<string, JunctionDecision>
  miles: number
  driveMinutes: number
  /** Parking expected if nobody votes. */
  expectedParkMinutes: number
  /** Where the tank runs dry if nobody votes, or null. */
  emptyAtMile: number | null
  destination?: string
}

/** A map the trip sells and the layers that opt into it (ADR 0227). */
export type TripFlowMap = {
  id: string
  name: string
  icon: string
  layers: string[]
  /** Sites whose shop sells it. */
  soldAt: string[]
}

/** A key item the trip defines (ADR 0230): what puts it in the van, takes it out, and reads it. */
export type TripFlowKeyItem = {
  id: string
  name: string
  icon: string
  /** Outcome sources that give it, with their conditions. */
  givenBy: string[]
  takenBy: string[]
  /** Sites whose shop sells it. */
  soldAt: string[]
  /** Where a condition reads it. */
  readBy: string[]
}

/** A stop challenge that holds the van (ADR 0274). */
export type TripFlowChallenge = {
  id: string
  site: string
  prompt?: string
}

export type TripFlowOutline = {
  routes: TripFlowRoute[]
  layers: TripFlowLayer[]
  maps: TripFlowMap[]
  keyItems: TripFlowKeyItem[]
  challenges: TripFlowChallenge[]
  paths: TripFlowPath[]
  /** Too many fork combinations: `paths` lists the main road only. */
  capped: boolean
}

export function describeTripFlow(map: TripMap): TripFlowOutline {
  const sources = outcomeSources(map)
  const routes: TripFlowRoute[] = (map.routes ?? []).map((route) => ({
    id: route.id,
    name: route.name,
    ...(route.icon ? { icon: route.icon } : {}),
    from: { route: forkParent(route), mile: route.from.mile },
    end:
      route.end.kind === "rejoin"
        ? { kind: "rejoin", route: rejoinRoute(route)!, mile: route.end.mile }
        : { kind: "destination" },
    entry:
      route.entry.kind === "vote"
        ? { kind: "vote", default: route.entry.default, mystery: route.entry.mystery === true }
        : { kind: "outcome" },
    ...(route.layer ? { layer: route.layer } : {}),
    miles: routeLength(map, route.id),
    divertedBy: sources
      .filter((s) => s.outcome.kind === "divert" && s.outcome.route === route.id)
      .map((s) => conditionalName(map, s)),
  }))
  const layers: TripFlowLayer[] = (map.layers ?? []).map((layer) => ({
    id: layer.id,
    name: layer.name,
    icon: layer.icon,
    unlockedBy: sources
      .filter((s) => s.outcome.kind === "unlock" && s.outcome.layer === layer.id)
      .map((s) => conditionalName(map, s)),
    lockedBy: sources
      .filter((s) => s.outcome.kind === "lock" && s.outcome.layer === layer.id)
      .map((s) => conditionalName(map, s)),
    maps: (layer.maps ?? []).map((id) => map.maps?.find((m) => m.id === id)?.name ?? id),
    sites: map.sites.filter((s) => s.layer === layer.id).map((s) => s.name),
    events: (map.events ?? []).filter((e) => e.layer === layer.id).map((e) => e.name),
    forks: (map.routes ?? []).filter((r) => r.layer === layer.id).map((r) => r.name),
  }))
  const { paths, capped } = enumeratePaths(map)
  return {
    routes,
    layers,
    maps: (map.maps ?? []).map((item) => {
      const definitionId = roadTripItemId(tripMapItemShortId(item.id))
      return {
        id: item.id,
        name: item.name,
        icon: item.icon,
        layers: (map.layers ?? []).filter((l) => l.maps?.includes(item.id)).map((l) => l.name),
        soldAt: map.sites
          .filter((s) => s.shop?.offers?.some((o) => o.definitionId === definitionId))
          .map((s) => s.name),
      }
    }),
    keyItems: describeKeyItems(map, sources),
    challenges: map.sites.flatMap((site) =>
      (site.beats ?? []).flatMap((beat) =>
        (beat.outcomes ?? []).flatMap((outcome) =>
          outcome.kind === "challenge"
            ? [
                {
                  id: outcome.id,
                  site: site.name,
                  ...(outcome.prompt ? { prompt: outcome.prompt } : {}),
                },
              ]
            : [],
        ),
      ),
    ),
    capped,
    paths: paths.map(({ decisions, path }) => {
      const destination = path.map.sites.find((s) => s.role === "destination")
      return {
        label: pathLabel(map, path),
        decisions,
        miles: path.miles,
        driveMinutes: path.map.route.driveMinutes,
        expectedParkMinutes: parkPlan(path.map).expectedMs / 60_000,
        emptyAtMile: fuelPlan(path.map).emptyAtMile,
        ...(destination ? { destination: destination.name } : {}),
      }
    }),
  }
}

function describeKeyItems(map: TripMap, sources: OutcomeSourceRef[]): TripFlowKeyItem[] {
  const conditions = conditionSources(map)
  const unique = (names: string[]) => Array.from(new Set(names))
  return (map.keyItems ?? []).map((key) => {
    const definitionId = tripKeyItemDefinitionId(key.id)
    return {
      id: key.id,
      name: key.name,
      icon: key.icon,
      givenBy: sources
        .filter((s) => s.outcome.kind === "give-key" && s.outcome.key === key.id)
        .map((s) => conditionalName(map, s)),
      takenBy: sources
        .filter((s) => s.outcome.kind === "take-key" && s.outcome.key === key.id)
        .map((s) => conditionalName(map, s)),
      soldAt: map.sites
        .filter((s) => s.shop?.offers?.some((o) => o.definitionId === definitionId))
        .map((s) => s.name),
      readBy: unique(
        conditions.filter((c) => conditionKeys(c.condition).includes(key.id)).map((c) => c.name),
      ),
    }
  })
}

