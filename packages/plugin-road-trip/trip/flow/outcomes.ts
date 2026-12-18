import {
  conditionHolds,
  userEffectStacks,
  type ConditionFacts,
  type TripOutcome,
} from "@repo/road-trip-map"
import { conditionFacts } from "../state"
import type { FlowHandler } from "./dispatch"
import type { OutcomeSource, TripFlowEvent } from "./events"

/**
 * The single interpreter of `TripOutcome`s (ADR 0222). Every source (a site
 * visit, a site departure, an event start, a choice option, an item) hands
 * its outcomes here as APPLY_OUTCOMES; no other module switches on `outcome.kind`.
 *
 * Each outcome's `when` (ADR 0230) is checked against `facts`: the trip as the
 * list started (snapshot), so a `give-key` never satisfies a `when` later in
 * the same list. Lint warns about that (`condition-reads-same-list-grant`).
 * `reveal` becomes SITE_REVEAL with reason "outcome" (ADR 0259).
 */
export function outcomeEvents(
  outcomes: readonly TripOutcome[],
  source: OutcomeSource,
  facts: ConditionFacts,
): TripFlowEvent[] {
  return outcomes.flatMap((outcome): TripFlowEvent[] => {
    if (!conditionHolds(outcome.when, facts)) return []
    switch (outcome.kind) {
      case "unlock":
        return [{ type: "LAYER_UNLOCK", layerId: outcome.layer, by: source }]
      case "lock":
        return [{ type: "LAYER_LOCK", layerId: outcome.layer, by: source }]
      case "divert":
        return [{ type: "DIVERT", routeId: outcome.route, by: source }]
      case "give-key":
        return [
          {
            type: "KEY_GIVE",
            key: outcome.key,
            by: source,
            ...(outcome.narrative ? { narrative: outcome.narrative } : {}),
          },
        ]
      case "take-key":
        return [{ type: "KEY_TAKE", key: outcome.key, by: source }]
      case "give-item":
        return [
          {
            type: "ITEMS_GIVE",
            ...(outcome.item ? { item: outcome.item } : {}),
            ...(outcome.physicalMedia ? { physicalMedia: outcome.physicalMedia } : {}),
            to: outcome.to,
            qty: outcome.qty ?? 1,
            by: source,
          },
        ]
      case "give-coin":
        return [
          {
            type: "COINS_GIVE",
            amount: outcome.amount,
            to: outcome.to,
            by: source,
          },
        ]
      case "apply-effect":
        return [
          {
            type: "USER_EFFECT",
            effect: outcome.effect,
            minutes: outcome.minutes,
            stacks: userEffectStacks(outcome),
            to: outcome.to,
            by: source,
          },
        ]
      case "van-effect":
        return [
          {
            type: "VAN_EFFECT",
            effect: outcome.effect,
            minutes: outcome.minutes,
            ...(outcome.factor !== undefined ? { factor: outcome.factor } : {}),
            ...(outcome.durationScale !== undefined
              ? { durationScale: outcome.durationScale }
              : {}),
            ...(outcome.family !== undefined ? { family: outcome.family } : {}),
            ...(outcome.label !== undefined ? { label: outcome.label } : {}),
            by: source,
          },
        ]
      case "install-part":
        return [
          {
            type: "PART_INSTALL",
            part: outcome.part,
            ...(outcome.by !== undefined ? { credit: outcome.by } : {}),
            by: source,
          },
        ]
      case "remove-part":
        return [
          {
            type: "PART_REMOVE",
            part: outcome.part,
            ...(outcome.by !== undefined ? { credit: outcome.by } : {}),
            by: source,
          },
        ]
      case "poll":
        return [{ type: "OPEN_POLL", poll: outcome, by: source }]
      case "challenge":
        return [{ type: "CHALLENGE_OPEN", challenge: outcome, by: source }]
      case "enqueue":
        return [{ type: "ENQUEUE_TRACK", at: outcome.at, track: outcome.track, by: source }]
      case "depart":
        return [{ type: "DEPART_SITE", by: source }]
      case "adjust-price":
        return [{ type: "ADJUST_PRICE", percent: outcome.percent, by: source }]
      case "reveal":
        return [{ type: "SITE_REVEAL", siteId: outcome.site, reason: "outcome" }]
    }
  })
}

export const applyOutcomesHandler: FlowHandler = (acc, event, _ctx, emit) =>
  event.type === "APPLY_OUTCOMES"
    ? emit(acc, ...outcomeEvents(event.outcomes, event.source, conditionFacts(acc.next)))
    : acc
