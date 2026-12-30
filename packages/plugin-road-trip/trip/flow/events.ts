import type { TripOutcome } from "@repo/road-trip-map"

/**
 * The trip flow's vocabulary (ADR 0222): everything that can happen to a
 * trip's machines. Thresholds, poll closes, items, outcomes, and host actions
 * all become one of these, and `dispatch` routes each to its entity. Add a
 * member here before anything else.
 */

export type VoteTarget =
  | { kind: "site"; id: string }
  | { kind: "junction"; id: string }
  /**
   * A story-beat poll on a parked site or running event (ADR 0252).
   * `target` is the beat run; `pollId` is the `poll` outcome's id.
   */
  | {
      kind: "story"
      target: { kind: "site" | "event"; id: string }
      pollId: string
    }

/** Poll counts by option order (the I/O layer maps option ids to positions). */
export type VoteTally = number[]

/** Who applied an outcome, for logs and signs. */
export type OutcomeSource =
  | { kind: "site"; id: string }
  | { kind: "event"; id: string }
  | { kind: "item"; shortId: string; userId: string; name: string }
  /** The host (Game Studio's simulator; a future Quick Access control). */
  | { kind: "host" }

/** Who put a key item in the van (ADR 0230): an outcome, or a traveler who bought it. */
export type KeyItemSource = OutcomeSource | { kind: "purchase"; userId: string; name: string }

export type TripFlowEvent =
  // Trip lifecycle
  | { type: "TRIP_DEPART" }
  | { type: "TRIP_ARRIVE"; siteId: string }
  | { type: "TRIP_END" }
  // Sites
  | { type: "SITE_REVEAL"; siteId: string; reason?: "threshold" | "guide" | "outcome" }
  /** `afterDecision`: the re-check after an arrival decided an undecided exit. */
  | { type: "SITE_ARRIVE"; siteId: string; afterDecision?: true }
  /** The site's exit vote opened or closed undecided (from the vote entity). */
  | { type: "SITE_POLL"; siteId: string; open: boolean }
  /** The stop ends (park timer, trip end, or the incident at a Mechanic clears). */
  | { type: "SITE_LEAVE"; siteId: string }
  | {
      type: "SITE_DECIDE"
      siteId: string
      decision: "stop" | "skip"
      votes?: { stop: number; skip: number }
      defaulted: boolean
    }
  | { type: "SITE_BYPASS"; siteId: string; reason: "route" | "missed" }
  | { type: "SITE_TOW_PAST"; siteId: string }
  | { type: "SITE_TOWED_IN"; siteId: string }
  // Junctions and routes
  /**
   * The van reaches a fork. `afterDecision`: the re-check after reaching an
   * undecided fork decided it. `towed`: passed on the hook, at the tow's arrival.
   */
  | { type: "JUNCTION_REACH"; routeId: string; afterDecision?: true; towed?: true }
  | { type: "JUNCTION_POLL"; routeId: string; open: boolean }
  | {
      type: "JUNCTION_DECIDE"
      routeId: string
      decision: "take" | "stay"
      votes?: [number, number]
      defaulted: boolean
    }
  /** A tow is about to carry the van past this fork: settle it first. */
  | { type: "JUNCTION_TOW_SETTLE"; routeId: string }
  | { type: "DIVERT"; routeId: string; by: OutcomeSource }
  /** The van reached the end of an alternate route that rejoins another (`towed`: on the hook). */
  | { type: "ROUTE_END"; routeId: string; towed?: true }
  // Layers
  | { type: "LAYER_UNLOCK"; layerId: string; by: OutcomeSource }
  | { type: "LAYER_LOCK"; layerId: string; by: OutcomeSource }
  // The van's key items and item handouts (ADR 0230)
  /** Put a key item in the van. `narrative` posts instead of the key's `foundNarrative`. */
  | { type: "KEY_GIVE"; key: string; by: KeyItemSource; narrative?: string }
  | { type: "KEY_TAKE"; key: string; by: OutcomeSource }
  /** Hand an inventory item to every online traveler, or one at random (the plugin picks). */
  | {
      type: "ITEMS_GIVE"
      item?: string
      physicalMedia?: import("@repo/road-trip-map").PhysicalMediaGive
      to: "everyone" | "random"
      qty: number
      by: OutcomeSource
    }
  /** Credit coins to every online traveler, or one at random (ADR 0255). */
  | {
      type: "COINS_GIVE"
      amount: number
      to: "everyone" | "random"
      by: OutcomeSource
    }
  /** Apply a timed ambient UI effect to every online traveler, or one at random (ADR 0247). */
  | {
      type: "USER_EFFECT"
      effect: import("@repo/road-trip-map").UserEffectKind
      minutes: number
      stacks: number
      to: "everyone" | "random"
      by: OutcomeSource
    }
  /** Apply a timed van grant from a `van-effect` outcome (ADR 0251). */
  | {
      type: "VAN_EFFECT"
      effect: import("@repo/road-trip-map").VanEffectKind
      minutes: number
      factor?: number
      /** `loan-part`: the part's full definition id. */
      part?: string
      label?: string
      by: OutcomeSource
    }
  /** Fit a lasting van part from an `install-part` outcome (ADR 0260). */
  | {
      type: "PART_INSTALL"
      /** Full definition id, e.g. `road-trip:road-grip-tires`. */
      part: string
      /** Authored Mods / sign credit; omitted → the outcome source's label. */
      credit?: string
      by: OutcomeSource
    }
  /** Take a lasting van part off from a `remove-part` outcome (ADR 0260). */
  | {
      type: "PART_REMOVE"
      part: string
      credit?: string
      by: OutcomeSource
    }
  /** End the current site stay or event from a story beat (ADR 0253, 0295). */
  | { type: "DEPART_SITE"; by: OutcomeSource }
  /**
   * Scale buy prices at the parked site's shop for the rest of the stay
   * (ADR 0262). `percent` is the authored relative change.
   */
  | { type: "ADJUST_PRICE"; percent: number; by: OutcomeSource }
  /** Open a story-beat room poll (ADR 0252). */
  | {
      type: "OPEN_POLL"
      poll: Extract<TripOutcome, { kind: "poll" }>
      by: OutcomeSource
    }
  /** A story-beat poll closed with a winner (ADR 0252). */
  | {
      type: "STORY_POLL_DECIDED"
      target: { kind: "site" | "event"; id: string }
      pollId: string
      winner: string
      votes?: number[]
      defaulted: boolean
    }
  /** Open a challenge on a site or event (ADR 0274, 0295). */
  | {
      type: "CHALLENGE_OPEN"
      challenge: Extract<TripOutcome, { kind: "challenge" }>
      by: OutcomeSource
    }
  /** A challenge was solved (chat, or host Mark solved). First solve wins. */
  | {
      type: "CHALLENGE_SOLVED"
      target: { kind: "site" | "event"; id: string }
      id: string
      by: string
      via: string
      /** Set when `by` used the item `via` on it. */
      itemUserName?: string
    }
  /** A challenge's time limit passed: its `onExpire` runs (ADR 0295). */
  | { type: "CHALLENGE_EXPIRED"; target: { kind: "site" | "event"; id: string }; id: string }
  /** The stop is ending (host Leave now): drop its open challenges without their payoff. */
  | { type: "CHALLENGE_ABANDONED"; target: { kind: "site" | "event"; id: string } }
  /** Queue the steps of a `charge`, `wait`, `tow`, or `refuel` outcome on its event (ADR 0295). */
  | { type: "EVENT_STEP"; outcome: import("@repo/road-trip-map").StepOutcome; by: OutcomeSource }
  /** Queue an author-picked track after the CAS (ADR 0274). */
  | {
      type: "ENQUEUE_TRACK"
      at: "next" | "last"
      track: Extract<TripOutcome, { kind: "enqueue" }>["track"]
      by: OutcomeSource
      addedBy?: string
    }
  // Votes (target-agnostic)
  | { type: "VOTE_OPENED"; target: VoteTarget; pollId: string; optionIds: string[] }
  | { type: "VOTE_DEFERRED"; target: VoteTarget; retryAt: number }
  /**
   * The vote closes. `tally` absent = no poll ran (the default wins). Without
   * `pollId` it also closes an open poll (arrival, tow, timeout).
   */
  | { type: "VOTE_CLOSED"; target: VoteTarget; pollId?: string; tally?: VoteTally }
  /** Close an open poll without a decision (trip end, tow, layer lock). */
  | { type: "VOTE_CANCEL"; target: VoteTarget }
  // Outcomes (expanded by outcomes.ts)
  | { type: "APPLY_OUTCOMES"; outcomes: readonly TripOutcome[]; source: OutcomeSource }

export type TripFlowEventType = TripFlowEvent["type"]

export function sameTarget(a: VoteTarget, b: VoteTarget): boolean {
  if (a.kind !== b.kind) return false
  if (a.kind === "story" && b.kind === "story") {
    return a.pollId === b.pollId && a.target.kind === b.target.kind && a.target.id === b.target.id
  }
  return (a as { id: string }).id === (b as { id: string }).id
}

/** One line per flow event, for the generated docs (exhaustive: a new event needs a line). */
export const FLOW_EVENT_DOCS: Record<TripFlowEventType, string> = {
  TRIP_DEPART: "Host departs.",
  TRIP_ARRIVE:
    "The destination site finished arriving; the trip arrives (late after the deadline).",
  TRIP_END: "Host ends the trip (stranded while driving).",
  SITE_REVEAL:
    "A reveal threshold, Trip Guide, or reveal outcome names a site (data only, no move).",
  SITE_ARRIVE:
    "The van reaches a site: an undecided exit's vote closes first, then it parks or passes.",
  SITE_POLL: "The site's vote opened or closed undecided.",
  SITE_LEAVE:
    "A stop ends (park timer, a depart outcome, trip end, or the Mechanic's incident clearing).",
  SITE_DECIDE: "The exit vote's winner: stop or skip.",
  SITE_BYPASS: "A rejoin skipped it, or its layer unlocked after the van passed.",
  SITE_TOW_PAST: "A tow carries the van past it.",
  SITE_TOWED_IN: "A tow arrives at this Mechanic.",
  JUNCTION_REACH:
    "The van reaches a fork: an undecided vote closes first, then it turns or passes.",
  JUNCTION_POLL: "The junction's vote opened or closed undecided.",
  JUNCTION_DECIDE: "The junction vote's winner: take or stay.",
  JUNCTION_TOW_SETTLE:
    "A tow is about to pass this fork: an open vote resolves, an unpolled fork passes.",
  DIVERT: "A divert outcome takes a fork ahead.",
  ROUTE_END: "The van reaches the end of a rejoining route; it continues on the target route.",
  LAYER_UNLOCK: "An unlock outcome or one of the trip's maps; content behind the van is missed.",
  LAYER_LOCK: "A lock outcome; open votes on its content cancel, commitments carry on.",
  KEY_GIVE:
    "A give-key outcome (or a bought key): it lands in the van with its found narrative; a held key stays put.",
  KEY_TAKE: "A take-key outcome: the key leaves the van.",
  ITEMS_GIVE:
    "A give-item outcome: the plugin hands the item to every online traveler, or one at random.",
  COINS_GIVE:
    "A give-coin outcome: the plugin credits coins to every online traveler, or one at random (ADR 0255).",
  USER_EFFECT:
    "An apply-effect outcome: the plugin applies an ambient timed UI effect to every online traveler, or one at random.",
  VAN_EFFECT:
    "A van-effect outcome: a timed speed, economy, loaned-part, or fee-waiver grant on the van.",
  PART_INSTALL:
    "An install-part outcome: fit a lasting van part into its slot (same rules as a traveler install).",
  PART_REMOVE:
    "A remove-part outcome: clear that lasting van part from its slot when it is installed.",
  DEPART_SITE:
    "A depart outcome: end this site's stay or this event now. Elapsed beats still waiting are dropped; departure beats run (ADR 0253).",
  ADJUST_PRICE:
    "An adjust-price outcome: scale every buy price at the parked site's shop for the rest of the stay (ADR 0262).",
  OPEN_POLL: "A poll outcome: open a room poll for this stop or event (ADR 0252).",
  STORY_POLL_DECIDED:
    "A story-beat poll's winner: recorded on the beat run, then its option's narrative and outcomes apply.",
  CHALLENGE_OPEN:
    "A challenge outcome: hold the van, or slow it on an event with a pace, until the room solves it (ADR 0274, 0295).",
  CHALLENGE_SOLVED:
    "A challenge was solved: drop the hold, deliver onSolve, and re-arm beats that read { solved }.",
  CHALLENGE_EXPIRED: "A challenge's time limit passed: drop the hold and deliver onExpire.",
  CHALLENGE_ABANDONED:
    "The stop is ending (host Leave now): clear its open challenges without their payoff.",
  EVENT_STEP:
    "A charge, wait, tow, or refuel outcome: its steps join the active event's queue (ADR 0295).",
  ENQUEUE_TRACK: "An enqueue outcome: queue the author-picked track after the CAS.",
  VOTE_OPENED: "The plugin opened the room poll.",
  VOTE_DEFERRED: "Another poll holds the room; retry later.",
  VOTE_CLOSED: "The vote closes with a tally, or with no poll (the default wins).",
  VOTE_CANCEL: "The poll closes without a decision.",
  APPLY_OUTCOMES:
    "Expanded by outcomes.ts: each outcome whose `when` held as the list started becomes LAYER_UNLOCK, LAYER_LOCK, DIVERT, KEY_GIVE, KEY_TAKE, ITEMS_GIVE, COINS_GIVE, USER_EFFECT, VAN_EFFECT, PART_INSTALL, PART_REMOVE, DEPART_SITE, ADJUST_PRICE, OPEN_POLL, CHALLENGE_OPEN, ENQUEUE_TRACK, EVENT_STEP, or SITE_REVEAL.",
}
