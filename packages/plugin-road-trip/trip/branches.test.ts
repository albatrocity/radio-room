import { describe, expect, it, vi } from "vitest"
import { mapSites, SAMPLE_BRANCH_MAP, type TripMapInput } from "@repo/road-trip-map"
import { routeItemUse } from "../items"
import { contextFor } from "./commit"
import { dispatch } from "./flow"
import { openTripMap, revealAhead } from "./guide"
import { skipIncidentStep, triggerIncident } from "./incidents"
import { buildTripStore } from "./projection"
import { normalizeTripState, type TripState } from "./state"
import { MIN, T0, TripSim } from "./testSim"
import { depart, endTrip, finishPark } from "./transitions"

/** Trip branches (ADR 0222): layers, routes, outcomes, and choices on the trip flow. */

const ADA = { userId: "ada", name: "Ada" }
const LOCAL_MAP = "map-local"

function branchMap(edit: (map: TripMapInput) => void = () => {}): TripMapInput {
  const map = structuredClone(SAMPLE_BRANCH_MAP)
  edit(map)
  return map
}

function start(map: TripMapInput = SAMPLE_BRANCH_MAP): TripSim {
  const sim = new TripSim(map)
  sim.apply(depart)
  return sim
}

/** Step until `done` holds (or the trip stops). */
function stepUntil(sim: TripSim, done: (sim: TripSim) => boolean, guard = 300): void {
  for (let i = 0; i < guard && !done(sim); i++) {
    if (!sim.stepNext() || sim.state.status !== "driving") return
  }
}

function logged(sim: TripSim, kind: string, phase?: string, name?: string): boolean {
  return sim.log.some(
    (e) =>
      e.kind === kind &&
      (phase === undefined || ("phase" in e && e.phase === phase)) &&
      (name === undefined || ("name" in e && e.name === name)),
  )
}

function storeSites(sim: TripSim): string[] {
  return buildTripStore(sim.state, sim.map, sim.current, sim.now).sites.map((s) => s.id)
}

function runToEnd(sim: TripSim): void {
  stepUntil(sim, () => sim.state.status !== "driving", 500)
}

describe("layers (ADR 0222)", () => {
  it("the Welcome Center unlocks its layer: the layer's site is revealed, polled, and visited", () => {
    const sim = start()
    sim.votes["hidden-falls"] = { stop: 2, skip: 0 }
    runToEnd(sim)
    expect(logged(sim, "layer", "unlocked", "Local tips")).toBe(true)
    expect(sim.state.sites["hidden-falls"]).toMatchObject({ phase: "visited", revealed: true })
    expect(
      sim.log.some((e) => e.kind === "incident" && e.incident === "busker" && e.step === "noted"),
    ).toBe(true)
    expect(sim.state.status).toBe("arrived")
  })

  it("departure beat unlocks when the van leaves, and not while it is still parked", () => {
    const sim = start(
      branchMap((map) => {
        const welcome = mapSites(map)[0]!
        welcome.beats = [{ at: "departure", outcomes: [{ kind: "unlock", layer: "local-tips" }] }]
      }),
    )
    stepUntil(sim, () => sim.state.sites["welcome-center"]?.phase === "parked")
    expect(sim.state.sites["welcome-center"]?.phase).toBe("parked")
    expect(sim.state.layers["local-tips"]?.phase).toBe("locked")
    stepUntil(sim, () => sim.state.sites["welcome-center"]?.phase === "visited")
    expect(sim.state.layers["local-tips"]?.phase).toBe("unlocked")
    sim.votes["hidden-falls"] = { stop: 2, skip: 0 }
    runToEnd(sim)
    expect(sim.state.sites["hidden-falls"]).toMatchObject({ phase: "visited", revealed: true })
  })

  it("posts site dialogue as a spoken narrate effect with a baked speaker", () => {
    const sim = start(
      branchMap((map) => {
        map.characters = [{ id: "clerk", name: "Record Clerk", icon: "🎧" }]
        mapSites(map)[0]!.beats = [
          {
            at: "arrival",
            narrative: "Dusty bins tonight.",
            narrativeVariant: "site",
            speaker: "clerk",
          },
        ]
      }),
    )
    stepUntil(sim, () => sim.state.sites["welcome-center"]?.phase === "parked")
    expect(
      sim.effects.find(
        ({ effect }) => effect.type === "narrate" && effect.body === "Dusty bins tonight.",
      )?.effect,
    ).toMatchObject({
      speaker: { name: "Record Clerk", icon: "🎧" },
    })
    expect(sim.state.sites["welcome-center"]?.arrivalNarrative).toBe(
      "Record Clerk: Dusty bins tonight.",
    )
    const visitedAt = sim.state.sites["welcome-center"]?.visitedAt
    expect(sim.state.sites["welcome-center"]?.arrivalLines).toEqual([
      {
        text: "Dusty bins tonight.",
        speaker: { name: "Record Clerk", icon: "🎧" },
        at: visitedAt,
      },
    ])
    expect(
      buildTripStore(sim.state, sim.map, sim.current, sim.now).sites.find(
        (s) => s.id === "welcome-center",
      ),
    ).toMatchObject({
      narrative: "Record Clerk: Dusty bins tonight.",
      narrativeLines: [
        {
          text: "Dusty bins tonight.",
          speaker: { name: "Record Clerk", icon: "🎧" },
          at: visitedAt,
        },
      ],
    })
  })

  it("stores departure dialogue lines with the portrait for the trip tab", () => {
    const sim = start(
      branchMap((map) => {
        map.characters = [
          {
            id: "clerk",
            name: "Record Clerk",
            icon: "🎧",
            imageUrl: "https://cdn.example/clerk.png",
          },
        ]
        mapSites(map)[0]!.beats = [
          { at: "departure", narrative: "Come back with jazz.", speaker: "clerk" },
        ]
      }),
    )
    stepUntil(sim, () => sim.state.sites["welcome-center"]?.phase === "visited")
    const speaker = {
      name: "Record Clerk",
      icon: "🎧",
      imageUrl: "https://cdn.example/clerk.png",
    }
    const leftAt = sim.state.sites["welcome-center"]?.leftAt
    expect(sim.state.sites["welcome-center"]?.departLines).toEqual([
      { text: "Come back with jazz.", speaker, at: leftAt },
    ])
    expect(sim.state.sites["welcome-center"]?.departNarrative).toBe(
      "Record Clerk: Come back with jazz.",
    )
    expect(
      buildTripStore(sim.state, sim.map, sim.current, sim.now).sites.find(
        (s) => s.id === "welcome-center",
      )?.departNarrativeLines,
    ).toEqual([{ text: "Come back with jazz.", speaker, at: leftAt }])
  })

  it("posts the departure narrative on leave, before the departure unlock sign", () => {
    const sim = start(
      branchMap((map) => {
        const welcome = mapSites(map)[0]!
        welcome.beats = [
          { at: "arrival", narrative: "The clerk waves hello." },
          {
            at: "departure",
            narrative: "Before you leave, the clerk leans in close.",
            narrativeVariant: "info",
            outcomes: [{ kind: "unlock", layer: "local-tips" }],
          },
        ]
      }),
    )
    const bodies = () =>
      sim.effects.flatMap(({ effect }) =>
        effect.type === "narrate" ? [effect.body] : effect.type === "sign" ? [effect.title] : [],
      )
    stepUntil(sim, () => sim.state.sites["welcome-center"]?.phase === "parked")
    expect(bodies()).toContain("The clerk waves hello.")
    expect(bodies()).not.toContain("Before you leave, the clerk leans in close.")
    expect(sim.state.sites["welcome-center"]?.leftAt).toBeUndefined()
    stepUntil(sim, () => sim.state.sites["welcome-center"]?.phase === "visited")
    const after = bodies()
    const prose = after.indexOf("Before you leave, the clerk leans in close.")
    expect(prose).toBeGreaterThan(-1)
    expect(after.indexOf("Local tips")).toBeGreaterThan(prose)
    expect(
      sim.effects.find(
        ({ effect }) => effect.type === "narrate" && effect.body.startsWith("Before you leave"),
      )?.effect,
    ).toMatchObject({ variant: "info" })
    expect(sim.state.sites["welcome-center"]?.leftAt).toBe(sim.now)
  })

  it("the store sends the departure narrative only once the van has left", () => {
    const sim = start(
      branchMap((map) => {
        mapSites(map)[0]!.beats = [
          ...(mapSites(map)[0]!.beats ?? []).filter((b) => b.at !== "arrival"),
          { at: "arrival", narrative: "The clerk waves hello." },
        ]
        mapSites(map)[0]!.beats = [
          ...(mapSites(map)[0]!.beats ?? []).filter((b) => b.at !== "departure"),
          { at: "departure", narrative: "Before you leave, the clerk leans in close." },
        ]
      }),
    )
    const welcome = () =>
      buildTripStore(sim.state, sim.map, sim.current, sim.now).sites.find(
        (s) => s.id === "welcome-center",
      )
    stepUntil(sim, () => sim.state.sites["welcome-center"]?.phase === "parked")
    expect(welcome()).toMatchObject({ narrative: "The clerk waves hello." })
    expect(welcome()?.departNarrative).toBeUndefined()
    stepUntil(sim, () => sim.state.sites["welcome-center"]?.phase === "visited")
    expect(welcome()).toMatchObject({
      narrative: "The clerk waves hello.",
      departNarrative: "Before you leave, the clerk leans in close.",
    })
  })

  it("arriving at the destination posts its visit narrative only", () => {
    const sim = start(
      branchMap((map) => {
        const destination = mapSites(map).find((s) => s.role === "destination")!
        destination.beats = [
          ...(destination.beats ?? []).filter((b) => b.at !== "arrival"),
          { at: "arrival", narrative: "Made it." },
        ]
        destination.beats = [
          ...(destination.beats ?? []).filter((b) => b.at !== "departure"),
          { at: "departure", narrative: "Never posted." },
        ]
      }),
    )
    runToEnd(sim)
    const prose = sim.effects.flatMap(({ effect }) =>
      effect.type === "narrate" ? [effect.body] : [],
    )
    expect(prose).toContain("Made it.")
    expect(prose).not.toContain("Never posted.")
  })

  it("ending the trip while parked posts no departure narrative", () => {
    const sim = start(
      branchMap((map) => {
        mapSites(map)[0]!.beats = [
          ...(mapSites(map)[0]!.beats ?? []).filter((b) => b.at !== "departure"),
          { at: "departure", narrative: "Before you leave, the clerk leans in close." },
        ]
      }),
    )
    stepUntil(sim, () => sim.state.sites["welcome-center"]?.phase === "parked")
    expect(sim.apply(endTrip)).toBe(true)
    expect(
      sim.effects.some(
        ({ effect }) => effect.type === "narrate" && effect.body.startsWith("Before"),
      ),
    ).toBe(false)
    expect(sim.state.sites["welcome-center"]?.leftAt).toBeUndefined()
  })

  it("queues site departure sounds on leave, not when ending while parked", () => {
    const leave = "https://cdn.listeningroom.club/assets/maps/sounds/leave.mp3"
    const sim = start(
      branchMap((map) => {
        mapSites(map)[0]!.narrativeSounds = [{ trigger: "departure", url: leave }]
      }),
    )
    stepUntil(sim, () => sim.state.sites["welcome-center"]?.phase === "parked")
    expect(sim.effects.some(({ effect }) => effect.type === "sound")).toBe(false)
    stepUntil(sim, () => sim.state.sites["welcome-center"]?.phase === "visited")
    expect(sim.effects.map(({ effect }) => effect)).toContainEqual({ type: "sound", url: leave })

    const parked = start(
      branchMap((map) => {
        mapSites(map)[0]!.narrativeSounds = [{ trigger: "departure", url: leave }]
      }),
    )
    stepUntil(parked, () => parked.state.sites["welcome-center"]?.phase === "parked")
    parked.effects = []
    expect(parked.apply(endTrip)).toBe(true)
    expect(
      parked.effects.some(({ effect }) => effect.type === "sound" && effect.url === leave),
    ).toBe(false)
  })

  it("ending the trip while parked does not apply departure beats", () => {
    const sim = start(
      branchMap((map) => {
        const welcome = mapSites(map)[0]!
        welcome.beats = [{ at: "departure", outcomes: [{ kind: "unlock", layer: "local-tips" }] }]
      }),
    )
    stepUntil(sim, () => sim.state.sites["welcome-center"]?.phase === "parked")
    expect(sim.apply(endTrip)).toBe(true)
    expect(sim.state.status).toBe("stranded")
    expect(sim.state.layers["local-tips"]?.phase).toBe("locked")
    expect(logged(sim, "layer", "unlocked", "Local tips")).toBe(false)
  })

  it("locked content never shows, polls, or fires", () => {
    const sim = start(branchMap((map) => delete mapSites(map)[0]!.beats))
    const seen = new Set<string>()
    stepUntil(sim, () => {
      storeSites(sim).forEach((id) => seen.add(id))
      return sim.state.status !== "driving"
    })
    expect(seen.has("hidden-falls")).toBe(false)
    expect(sim.state.sites["hidden-falls"]).toMatchObject({ phase: "ahead", revealed: false })
    expect(sim.state.scriptedFired).not.toContain("busker")
    expect(logged(sim, "incident", undefined, "Roadside busker")).toBe(false)
  })

  it("unlocking after the van passed layer content marks it missed, firing nothing", () => {
    const sim = start(branchMap((map) => delete mapSites(map)[0]!.beats))
    stepUntil(sim, () => sim.mile() >= 11)
    expect(sim.apply(openTripMap(LOCAL_MAP, ADA))).toBe(true)
    expect(sim.state.sites["hidden-falls"]!.phase).toBe("bypassed")
    expect(sim.state.scriptedFired).toContain("busker")
    expect(sim.thresholds().some((t) => t.payload.siteId === "hidden-falls")).toBe(false)
    runToEnd(sim)
    expect(logged(sim, "incident", undefined, "Roadside busker")).toBe(false)
    expect(storeSites(sim)).not.toContain("hidden-falls")
  })
})

describe("trip maps (ADR 0227)", () => {
  it("one use unlocks every opted-in locked layer, and a second use is refused", () => {
    const map = branchMap((m) => {
      delete mapSites(m)[0]!.beats
      m.layers!.push({ id: "more-tips", name: "More tips", icon: "📍", maps: ["local"] })
      m.layers!.push({ id: "elsewhere", name: "Elsewhere", icon: "🧭" })
    })
    const sim = start(map)
    expect(routeItemUse(sim.state, LOCAL_MAP, sim.map, sim.now)).toEqual({
      kind: "unlock-layers",
      shortId: LOCAL_MAP,
    })
    expect(sim.apply(openTripMap(LOCAL_MAP, ADA))).toBe(true)
    expect(sim.state.layers["local-tips"]!.phase).toBe("unlocked")
    expect(sim.state.layers["more-tips"]!.phase).toBe("unlocked")
    expect(sim.state.layers["elsewhere"]!.phase).toBe("locked")
    expect(sim.signs()).toContain("Local tips")
    expect(routeItemUse(sim.state, LOCAL_MAP, sim.map, sim.now)).toEqual({
      kind: "refused",
      message: "This map has nothing more to show you.",
    })
    expect(sim.apply(openTripMap(LOCAL_MAP, ADA))).toBe(false)
  })

  it("skips a layer a site already unlocked and opens the rest", () => {
    const map = branchMap((m) => {
      m.layers!.push({ id: "more-tips", name: "More tips", icon: "📍", maps: ["local"] })
    })
    const sim = start(map)
    stepUntil(sim, () => sim.state.layers["local-tips"]?.phase === "unlocked")
    expect(sim.state.layers["more-tips"]!.phase).toBe("locked")
    const before = sim.log.filter((e) => e.kind === "layer").length
    expect(sim.apply(openTripMap(LOCAL_MAP, ADA))).toBe(true)
    expect(sim.state.layers["more-tips"]!.phase).toBe("unlocked")
    expect(sim.log.filter((e) => e.kind === "layer").length).toBe(before + 1)
  })

  it("opens a layer whose unlocking site the van passed: stops ahead appear, stops behind are missed", () => {
    const sim = start(branchMap((m) => delete mapSites(m)[0]!.beats))
    sim.votes["gas-stop"] = { stop: 2, skip: 0 }
    stepUntil(sim, () => sim.state.sites["gas-stop"]?.phase === "parked")
    expect(sim.state.sites["gas-stop"]!.phase).toBe("parked")
    expect(sim.state.layers["local-tips"]!.phase).toBe("locked")
    expect(storeSites(sim)).not.toContain("swimming-hole")
    expect(sim.apply(openTripMap(LOCAL_MAP, ADA))).toBe(true)
    expect(sim.state.sites["hidden-falls"]!.phase).toBe("bypassed")
    expect(sim.state.sites["swimming-hole"]!.phase).toBe("ahead")
    sim.votes["swimming-hole"] = { stop: 2, skip: 0 }
    runToEnd(sim)
    expect(sim.state.sites["swimming-hole"]).toMatchObject({ phase: "visited", revealed: true })
  })

  it("refuses a map the loaded trip doesn't define, and outside a trip", () => {
    const sim = start()
    expect(routeItemUse(sim.state, "map-elsewhere", sim.map, sim.now)).toEqual({
      kind: "refused",
      message: "This map is for a different trip.",
    })
    expect(routeItemUse(null, LOCAL_MAP, sim.map, sim.now).kind).toBe("refused")
  })
})

describe("trip guide and layer locks (ADR 0222)", () => {
  it("Trip Guide names the non-secret stops ahead and is refused once there's nothing new", () => {
    const sim = start()
    expect(routeItemUse(sim.state, "trip-guide", sim.map, sim.now).kind).toBe("reveal-ahead")
    expect(sim.apply(revealAhead("trip-guide", ADA))).toBe(true)
    // Diner is on the path and `secret: false`; the Gas Stop is secret until revealed;
    // Hidden Falls is in a locked layer; the Overlook is on a fork nobody has taken.
    expect(sim.state.sites["diner"]!.revealed).toBe(true)
    expect(sim.state.sites["gas-stop"]!.revealed).toBe(false)
    expect(sim.state.sites["hidden-falls"]!.revealed).toBe(false)
    expect(sim.state.sites["overlook"]!.revealed).toBe(false)
    expect(routeItemUse(sim.state, "trip-guide", sim.map, sim.now).kind).toBe("refused")
  })

  it("locking cancels an open vote on the layer's content; a decided stop still parks", () => {
    const lockAt = (mile: number) =>
      branchMap((map) => {
        map.stops.push({
          kind: "event",
          id: "closed-sign",
          name: "Closed sign",
          icon: "🚫",
          mile,
          beats: [{ at: "arrival", outcomes: [{ kind: "lock", layer: "local-tips" }] }],
        })
      })
    const open = start(lockAt(7))
    stepUntil(open, () => open.state.sites["hidden-falls"]!.phase === "polling")
    const pollId = open.state.sites["hidden-falls"]!.vote!.pollId
    stepUntil(open, () => logged(open, "layer", "locked"))
    expect(open.state.sites["hidden-falls"]!.phase).toBe("ahead")
    expect(
      open.effects.some(({ effect }) => effect.type === "close-poll" && effect.pollId === pollId),
    ).toBe(true)
    runToEnd(open)
    expect(open.state.sites["hidden-falls"]!.visitedAt).toBeUndefined()

    const decided = start(lockAt(7.5))
    decided.votes["hidden-falls"] = { stop: 3, skip: 0 }
    stepUntil(decided, () => logged(decided, "layer", "locked"))
    expect(decided.state.sites["hidden-falls"]!.phase).toBe("stopping")
    runToEnd(decided)
    expect(decided.state.sites["hidden-falls"]!.phase).toBe("visited")
  })
})

describe("routes and junctions (ADR 0222)", () => {
  it("a 'take' vote turns at the fork, bypasses the parent stretch, and rejoins", () => {
    const sim = start()
    sim.tallies["junction:scenic-byway"] = [3, 1]
    stepUntil(sim, () => sim.state.junctions["scenic-byway"]!.phase === "take")
    // ETA and fuel follow the decided path at once.
    expect(sim.state.routeMiles).toBe(27)
    runToEnd(sim)
    expect(sim.state.path.map((leg) => leg.route)).toEqual(["main", "scenic-byway", "main"])
    expect(sim.state.junctions["scenic-byway"]!.phase).toBe("taken")
    expect(sim.state.sites["diner"]!.phase).toBe("bypassed")
    expect(sim.state.sites["overlook"]!.revealed).toBe(true)
    expect(storeSites(sim)).not.toContain("diner")
    expect(sim.state.status).toBe("arrived")
  })

  it("puts a shortcut's question on the exit poll", () => {
    const sim = start(
      branchMap((map) => {
        const byway = map.routes![0]!
        if (byway.entry.kind === "vote") byway.entry.question = "Cut through the canyon?"
      }),
    )
    stepUntil(sim, () => sim.state.junctions["scenic-byway"]!.phase === "polling")
    expect(sim.polls[0]).toMatchObject({
      question: "Cut through the canyon?",
      presentation: {
        eyebrow: "JUNCTION",
        headline: "SCENIC BYWAY",
        body: "Cut through the canyon?",
      },
    })
  })

  it("a 'stay' vote passes the fork, and the route's content never shows", () => {
    const sim = start()
    sim.tallies["junction:scenic-byway"] = [0, 2]
    const seen = new Set<string>()
    stepUntil(sim, () => {
      storeSites(sim).forEach((id) => seen.add(id))
      return sim.state.status !== "driving"
    })
    expect(sim.state.junctions["scenic-byway"]!.phase).toBe("passed")
    expect(seen.has("overlook")).toBe(false)
    expect(sim.state.routeMiles).toBe(30)
    expect(sim.state.sites["diner"]!.phase).not.toBe("bypassed")
  })

  it("an undecided default-'take' fork shows nothing of its route before the vote resolves", () => {
    const sim = start(
      branchMap((map) => {
        const byway = map.routes![0]!
        if (byway.entry.kind === "vote") byway.entry.default = "take"
      }),
    )
    stepUntil(sim, () => sim.state.junctions["scenic-byway"]!.phase === "polling")
    const store = buildTripStore(sim.state, sim.map, sim.current, sim.now)
    expect(store.sites.map((s) => s.id)).not.toContain("overlook")
    expect(store.routeMiles).toBe(30)
    expect(store.junctions).toEqual([
      expect.objectContaining({ routeId: "scenic-byway", state: "polling", name: "Scenic Byway" }),
    ])
    expect(sim.polls[0]?.presentation?.body).toBeUndefined()
    // No votes: the default takes it.
    stepUntil(sim, () => sim.state.junctions["scenic-byway"]!.phase !== "polling")
    expect(sim.state.junctions["scenic-byway"]).toMatchObject({ phase: "take", defaulted: true })
  })

  it("a route that returns to its fork, and one that ends at its own destination", () => {
    const loop = start(
      branchMap((map) => {
        map.routes![0] = { ...map.routes![0]!, end: { kind: "rejoin", mile: 14 }, driveMinutes: 3 }
      }),
    )
    loop.tallies["junction:scenic-byway"] = [1, 0]
    runToEnd(loop)
    expect(loop.state.path.map((l) => [l.route, l.fromMile])).toEqual([
      ["main", 0],
      ["scenic-byway", 0],
      ["main", 14],
    ])
    expect(loop.state.sites["diner"]!.phase).not.toBe("bypassed")
    expect(loop.state.routeMiles).toBe(33)

    const away = start(
      branchMap((map) => {
        map.routes![0] = { ...map.routes![0]!, end: { kind: "destination" }, driveMinutes: 6 }
        map.stops.push({
          kind: "site",
          id: "lake",
          name: "Lakeside Stage",
          description: "Plan B.",
          icon: "🏕️",
          mile: 6,
          route: "scenic-byway",
          role: "destination",
        })
      }),
    )
    away.tallies["junction:scenic-byway"] = [1, 0]
    runToEnd(away)
    expect(away.state.status).toBe("arrived")
    expect(away.state.sites["lake"]!.phase).toBe("visited")
    expect(away.state.sites["arena"]!.phase).not.toBe("visited")
    expect(away.state.routeMiles).toBe(20)
  })

  it("a tow during an open junction vote settles it from the tally and tows along that path", () => {
    const sim = start(
      branchMap((map) => {
        mapSites(map).find((s) => s.id === "overlook")!.services = { mechanic: true }
        map.stops.push({
          kind: "event",
          id: "smoke",
          name: "Engine failure",
          icon: "🔧",
          mile: 13.1,
          beats: [{ at: "arrival", outcomes: [{ kind: "tow" }] }],
        })
      }),
    )
    sim.tallies["junction:scenic-byway"] = [4, 0]
    stepUntil(sim, () => sim.state.incident?.incident === "smoke")
    expect(sim.state.junctions["scenic-byway"]).toMatchObject({ phase: "take", votes: [4, 0] })
    expect(sim.state.incident!.steps.some((s) => s.kind === "tow" && s.siteId === "overlook")).toBe(
      true,
    )
    stepUntil(sim, () => sim.state.sites["overlook"]!.phase === "parked")
    expect(sim.state.junctions["scenic-byway"]!.phase).toBe("taken")
    expect(sim.state.path.at(-1)!.route).toBe("scenic-byway")
  })

  it("a tow carries the van across a rejoin", () => {
    const sim = start(
      branchMap((map) => {
        map.stops.push({
          kind: "site",
          id: "garage",
          name: "Hank's Garage",
          description: "Open late.",
          icon: "🔧",
          mile: 24.5,
          services: { mechanic: true },
        })
        map.stops.push({
          kind: "event",
          id: "smoke",
          name: "Engine failure",
          icon: "🔧",
          mile: 1,
          route: "scenic-byway",
          beats: [{ at: "arrival", outcomes: [{ kind: "tow" }] }],
        })
      }),
    )
    sim.tallies["junction:scenic-byway"] = [2, 0]
    stepUntil(sim, () => sim.state.sites["garage"]!.phase === "parked")
    expect(sim.state.path.map((l) => l.route)).toEqual(["main", "scenic-byway", "main"])
    expect(sim.state.sites["diner"]!.phase).toBe("bypassed")
    expect(logged(sim, "junction", "rejoined")).toBe(true)
  })
})

describe("event polls (ADR 0295)", () => {
  it("a stop choice holds the van until its vote closes; a tie takes the default", () => {
    const sim = start()
    sim.tallies["junction:scenic-byway"] = [0, 1]
    stepUntil(sim, () => sim.state.incident?.incident === "road-closed")
    expect(sim.current.mph).toBe(0)
    expect(sim.polls.map((p) => p.target.kind)).toEqual(["story"])
    const key = "story:event:road-closed:detour"
    sim.tallies[key] = [2, 2]
    stepUntil(sim, () => logged(sim, "choice"))
    expect(sim.log.find((e) => e.kind === "choice")).toMatchObject({
      winner: "wait",
      defaulted: true,
    })
    expect(sim.state.junctions["detour"]!.phase).toBe("ahead")
  })

  it("a divert option takes the fork ahead; a host skip closes the vote with the tally", () => {
    const sim = start()
    sim.tallies["junction:scenic-byway"] = [0, 1]
    stepUntil(sim, () => sim.state.incident?.incident === "road-closed")
    sim.tallies["story:event:road-closed:detour"] = [3, 0]
    expect(sim.apply(skipIncidentStep)).toBe(true)
    expect(sim.log.find((e) => e.kind === "choice")).toMatchObject({
      winner: "detour",
      defaulted: false,
    })
    expect(sim.state.junctions["detour"]!.phase).toBe("take")
    expect(sim.state.routeMiles).toBe(32)
    runToEnd(sim)
    expect(sim.state.path.map((l) => l.route)).toEqual(["main", "detour", "main"])
  })

  it("a crawl ends on its own time while the event waits for its vote", () => {
    const sim = start(
      branchMap((map) => {
        map.stops.push({
          kind: "event",
          id: "parade",
          name: "Parade",
          icon: "🎉",
          mile: 5,
          beats: [
            {
              at: "arrival",
              outcomes: [
                {
                  kind: "poll",
                  id: "ask",
                  question: "Join the parade?",
                  minutes: 2 / 3,
                  default: "no",
                  options: [
                    { id: "yes", label: "Join in" },
                    { id: "no", label: "Wave" },
                  ],
                },
                { kind: "challenge", id: "crowd", pace: 0.5, holdUntilMinutes: 0.25 },
              ],
            },
          ],
        })
      }),
    )
    stepUntil(sim, () => sim.state.incident?.incident === "parade")
    expect(sim.polls[0]?.presentation?.body).toBe("Join the parade?")
    const started = sim.now
    expect(sim.current.mph).toBe(30)
    sim.runUntil(started + 20_000)
    // The crawl's 15 s are up, but the vote is still open: the event keeps the slot.
    expect(sim.state.incident?.incident).toBe("parade")
    expect(sim.current.mph).toBe(60)
    stepUntil(sim, () => !sim.state.incident)
    expect(sim.now).toBeGreaterThanOrEqual(started + 40_000)
    expect(logged(sim, "choice")).toBe(true)
  })

  it("a narrative-only choice keeps the van driving but holds the incident slot", () => {
    const sim = start(
      branchMap((map) => {
        map.stops.push({
          kind: "event",
          id: "hitch",
          name: "Hitchhiker",
          icon: "👍",
          mile: 5,
          beats: [
            {
              at: "arrival",
              outcomes: [
                {
                  kind: "poll",
                  id: "ask",
                  question: "Pick them up?",
                  minutes: 0.5,
                  default: "no",
                  options: [
                    { id: "yes", label: "Sure" },
                    { id: "no", label: "Not today" },
                  ],
                },
              ],
            },
          ],
        })
      }),
    )
    stepUntil(sim, () => sim.state.incident?.incident === "hitch")
    expect(sim.current.mph).toBe(60)
    expect(sim.apply(triggerIncident("traffic-jam"))).toBe(true)
    expect(sim.state.incidentQueue.map((q) => q.incident)).toEqual(["traffic-jam"])
    stepUntil(sim, () => sim.state.incident?.incident === "traffic-jam")
    expect(logged(sim, "choice")).toBe(true)
  })

  it("a busy room retries the choice's poll, then falls back to the default", () => {
    const sim = start()
    sim.tallies["junction:scenic-byway"] = [0, 1]
    stepUntil(sim, () => sim.state.junctions["scenic-byway"]!.phase === "passed")
    sim.pollBusy = true
    stepUntil(sim, () => logged(sim, "choice"))
    expect(sim.polls).toEqual([])
    expect(sim.log.find((e) => e.kind === "choice")).toMatchObject({
      winner: "wait",
      defaulted: true,
    })
  })
})

describe("flow guards", () => {
  it("ignores a divert to a fork behind the van", () => {
    const sim = start()
    sim.tallies["junction:scenic-byway"] = [0, 1]
    stepUntil(sim, () => sim.state.junctions["scenic-byway"]!.phase === "passed")
    const ctx = contextFor(sim.state, sim.map, sim.now)
    expect(
      dispatch({ type: "DIVERT", routeId: "scenic-byway", by: { kind: "event", id: "x" } })(
        sim.state,
        ctx,
      ),
    ).toBeNull()
  })

  it("starts with every layer locked and every fork ahead", () => {
    const sim = new TripSim(SAMPLE_BRANCH_MAP, T0)
    expect(sim.state.layers).toEqual({
      "local-tips": { phase: "locked" },
      ridge: { phase: "locked" },
    })
    expect(sim.state.junctions).toEqual({
      "scenic-byway": { phase: "ahead" },
      detour: { phase: "ahead" },
    })
    expect(sim.state.routeMiles).toBe(30)
    expect(MIN).toBe(60_000)
  })
})

describe("key items and conditions (ADR 0230)", () => {
  const PASS = "trail-pass"
  const FOUND = /tears off a trail pass/
  const CASE = /lifeguard spots the trail pass/
  const FALLBACK = "The water's cold. Nobody admits it."

  function bodies(sim: TripSim): string[] {
    return sim.effects.flatMap(({ effect }) =>
      effect.type === "narrate" ? [effect.body] : effect.type === "sign" ? [effect.title] : [],
    )
  }

  /** Stop at Hidden Falls (it gives the Trail Pass on departure) and at the Swimming Hole. */
  function toSwimmingHole(sim: TripSim, stopAtFalls: boolean): void {
    sim.votes["hidden-falls"] = stopAtFalls ? { stop: 2, skip: 0 } : { stop: 0, skip: 2 }
    sim.votes["swimming-hole"] = { stop: 2, skip: 0 }
    stepUntil(sim, () => sim.state.sites["swimming-hole"]?.phase === "parked")
    expect(sim.state.sites["swimming-hole"]?.phase).toBe("parked")
  }

  it("leaving Hidden Falls puts the key in the van: depart narrative, found narrative, Back on the road", () => {
    const sim = start(
      branchMap((map) => {
        const falls = mapSites(map).find((s) => s.id === "hidden-falls")!
        falls.beats = [
          {
            at: "departure",
            narrative: "Mist on the windshield.",
            outcomes: [{ kind: "give-key", key: PASS }],
          },
        ]
      }),
    )
    sim.votes["hidden-falls"] = { stop: 2, skip: 0 }
    stepUntil(sim, () => sim.state.sites["hidden-falls"]?.phase === "parked")
    expect(sim.state.keyItems).toEqual({})
    stepUntil(sim, () => sim.state.sites["hidden-falls"]?.phase === "visited")
    expect(sim.state.keyItems[PASS]).toEqual({
      at: sim.now,
      by: { kind: "site", id: "hidden-falls" },
    })
    const lines = bodies(sim)
    const depart = lines.indexOf("Mist on the windshield.")
    const found = lines.findIndex((line) => FOUND.test(line))
    const back = lines.lastIndexOf("Back on the road")
    expect(depart).toBeGreaterThanOrEqual(0)
    expect(found).toBe(depart + 1)
    expect(back).toBe(found + 1)

    // The Van tab lists it with its giver.
    const sheet = buildTripStore(sim.state, sim.map, sim.current, sim.now).vanSheet
    expect(sheet.keyItems).toEqual([
      {
        id: PASS,
        name: "Trail Pass",
        icon: "🎟️",
        description: "A ranger's pass from Hidden Falls.",
        givenBy: "Hidden Falls",
        at: sim.now,
      },
    ])
  })

  it("arriving with the key posts the matching narrative case and unlocks the layer", () => {
    const sim = start()
    toSwimmingHole(sim, true)
    const lines = bodies(sim)
    expect(lines.some((line) => CASE.test(line))).toBe(true)
    expect(lines).not.toContain(FALLBACK)
    expect(sim.state.layers.ridge?.phase).toBe("unlocked")
    expect(sim.state.sites["swimming-hole"]?.arrivalNarrative).toMatch(CASE)
    expect(sim.given).toEqual([])
    // The Trip tab replays the beat that posted, not the fallback narrative.
    const store = buildTripStore(sim.state, sim.map, sim.current, sim.now)
    expect(store.sites.find((s) => s.id === "swimming-hole")?.narrative).toMatch(CASE)
    expect(store.sites.map((s) => s.id)).toContain("ridge-lookout")
  })

  it("arriving without the key posts the fallback, leaves the layer locked, and hands one traveler a Trip Guide", () => {
    const sim = start()
    toSwimmingHole(sim, false)
    expect(sim.state.keyItems).toEqual({})
    const lines = bodies(sim)
    expect(lines).toContain(FALLBACK)
    expect(lines.some((line) => CASE.test(line))).toBe(false)
    expect(sim.state.layers.ridge?.phase).toBe("locked")
    expect(sim.state.sites["swimming-hole"]?.arrivalNarrative).toBe(FALLBACK)
    expect(sim.given).toHaveLength(1)
    expect(sim.given[0]).toMatchObject({ item: "road-trip:trip-guide", qty: 1 })
    expect(["ada", "bo", "cy"]).toContain(sim.given[0]!.userId)
    expect(
      buildTripStore(sim.state, sim.map, sim.current, sim.now).vanSheet.keyItems,
    ).toBeUndefined()
  })

  it("give-item to everyone calls giveItem once per online traveler; random calls it once", () => {
    const everyone = start(
      branchMap((map) => {
        mapSites(map)
          .find((s) => s.id === "welcome-center")!
          .beats!.push({
            at: "arrival",
            outcomes: [
              {
                kind: "give-item",
                item: "road-trip:fix-a-flat",
                to: "everyone",
                qty: 2,
              },
            ],
          })
      }),
    )
    const giveItem = vi.fn()
    everyone.giveItem = giveItem
    everyone.online = ["ada", "bo"]
    stepUntil(everyone, () => everyone.state.sites["welcome-center"]?.phase === "parked")
    expect(giveItem.mock.calls).toEqual([
      ["ada", "road-trip:fix-a-flat", 2],
      ["bo", "road-trip:fix-a-flat", 2],
    ])

    const random = start(
      branchMap((map) => {
        mapSites(map)
          .find((s) => s.id === "welcome-center")!
          .beats!.push({
            at: "arrival",
            outcomes: [
              {
                kind: "give-item",
                item: "road-trip:fix-a-flat",
                to: "random",
              },
            ],
          })
      }),
    )
    const once = vi.fn()
    random.giveItem = once
    stepUntil(random, () => random.state.sites["welcome-center"]?.phase === "parked")
    expect(once).toHaveBeenCalledTimes(1)
    expect(once.mock.calls[0]![2]).toBe(1)
  })

  it("give-coin credits wallets for everyone online or one random traveler (ADR 0255)", () => {
    const everyone = start(
      branchMap((map) => {
        mapSites(map)
          .find((s) => s.id === "welcome-center")!
          .beats!.push({
            at: "arrival",
            outcomes: [{ kind: "give-coin", amount: 40, to: "everyone" }],
          })
      }),
    )
    everyone.online = ["ada", "bo"]
    const before = {
      ada: everyone.wallets.ada!,
      bo: everyone.wallets.bo!,
      cy: everyone.wallets.cy!,
    }
    stepUntil(everyone, () => everyone.state.sites["welcome-center"]?.phase === "parked")
    expect(everyone.wallets.ada).toBe(before.ada + 40)
    expect(everyone.wallets.bo).toBe(before.bo + 40)
    expect(everyone.wallets.cy).toBe(before.cy)
    expect(
      everyone.effects.some(
        (entry) =>
          entry.effect.type === "give-coins" &&
          entry.effect.amount === 40 &&
          entry.recipients?.length === 2,
      ),
    ).toBe(true)

    const random = start(
      branchMap((map) => {
        mapSites(map)
          .find((s) => s.id === "welcome-center")!
          .beats!.push({
            at: "arrival",
            outcomes: [{ kind: "give-coin", amount: 15, to: "random" }],
          })
      }),
    )
    const walletsBefore = { ...random.wallets }
    stepUntil(random, () => random.state.sites["welcome-center"]?.phase === "parked")
    const credited = Object.keys(random.wallets).filter(
      (userId) => (random.wallets[userId] ?? 0) > (walletsBefore[userId] ?? 0),
    )
    expect(credited).toHaveLength(1)
    expect(random.wallets[credited[0]!]).toBe((walletsBefore[credited[0]!] ?? 0) + 15)
  })

  it("take-key removes the key from the van", () => {
    const sim = start(
      branchMap((map) => {
        mapSites(map).find((s) => s.id === "gas-stop")!.beats = [
          { at: "arrival", outcomes: [{ kind: "take-key", key: PASS }] },
        ]
      }),
    )
    sim.votes["hidden-falls"] = { stop: 2, skip: 0 }
    sim.votes["gas-stop"] = { stop: 2, skip: 0 }
    stepUntil(sim, () => sim.state.sites["hidden-falls"]?.phase === "visited")
    expect(sim.state.keyItems[PASS]).toBeDefined()
    stepUntil(sim, () => sim.state.sites["gas-stop"]?.phase === "parked")
    expect(sim.state.keyItems).toEqual({})
  })

  it("giving a key the van already holds changes nothing and posts no second narrative", () => {
    const sim = start()
    expect(sim.setKeyItem(PASS, true)).toBe(true)
    expect(bodies(sim).filter((line) => FOUND.test(line))).toHaveLength(1)
    const held = sim.state.keyItems[PASS]
    expect(held?.by).toEqual({ kind: "host" })
    sim.votes["hidden-falls"] = { stop: 2, skip: 0 }
    stepUntil(sim, () => sim.state.sites["hidden-falls"]?.phase === "visited")
    expect(sim.state.sites["hidden-falls"]?.phase).toBe("visited")
    expect(sim.state.keyItems[PASS]).toEqual(held)
    expect(bodies(sim).filter((line) => FOUND.test(line))).toHaveLength(1)
    expect(sim.setKeyItem(PASS, true)).toBe(false)
  })

  it("checks every when against the trip as the outcome list started (snapshot)", () => {
    const sim = start(
      branchMap((map) => {
        mapSites(map).find((s) => s.id === "welcome-center")!.beats = [
          {
            at: "arrival",
            outcomes: [
              { kind: "give-key", key: PASS, narrative: "The clerk hands over a pass." },
              { kind: "unlock", layer: "local-tips", when: { has: PASS } },
            ],
          },
        ]
      }),
    )
    stepUntil(sim, () => sim.state.sites["welcome-center"]?.phase === "parked")
    expect(sim.state.keyItems[PASS]).toBeDefined()
    expect(sim.state.layers["local-tips"]?.phase).toBe("locked")
    // The outcome's own narrative replaces the key's found narrative.
    const lines = bodies(sim)
    expect(lines).toContain("The clerk hands over a pass.")
    expect(lines.some((line) => FOUND.test(line))).toBe(false)
  })

  it("a departure beat when is checked at leave before departure outcomes run", () => {
    const sim = start(
      branchMap((map) => {
        const falls = mapSites(map).find((s) => s.id === "hidden-falls")!
        falls.beats = [
          { at: "departure", when: { not: { has: PASS } }, narrative: "Back to the van." },
          { at: "departure", when: { has: PASS }, narrative: "Pass already on the visor." },
          { at: "departure", outcomes: [{ kind: "give-key", key: PASS }] },
        ]
      }),
    )
    sim.votes["hidden-falls"] = { stop: 2, skip: 0 }
    stepUntil(sim, () => sim.state.sites["hidden-falls"]?.phase === "visited")
    const lines = bodies(sim)
    expect(lines).toContain("Back to the van.")
    expect(lines).not.toContain("Pass already on the visor.")
    expect(sim.state.sites["hidden-falls"]?.departNarrative).toBe("Back to the van.")
  })

  it("a trip state saved before key items reads with an empty van", () => {
    const sim = new TripSim(SAMPLE_BRANCH_MAP, T0)
    const { keyItems: _none, ...saved } = sim.state
    const normalized = normalizeTripState(saved as TripState)
    expect(normalized.keyItems).toEqual({})
    expect(normalizeTripState(sim.state)).toBe(sim.state)
  })
})

describe("site story beats (ADR 0245)", () => {
  const MIN = 60_000
  const CD = "encrypted-cd"

  function jarvisMap(): TripMapInput {
    return branchMap((map) => {
      map.keyItems = [
        ...(map.keyItems ?? []),
        { id: CD, name: "Encrypted CD", icon: "💿", description: "A scratched disc." },
      ]
      const site = mapSites(map).find((s) => s.id === "welcome-center")!
      site.parkMinutes = 5
      site.beats = [
        {
          at: "arrival",
          when: { not: { has: CD } },
          narrative: "Empty parking lot.",
          narrativeVariant: "site",
        },
        {
          at: "arrival",
          when: { has: CD },
          narrative: "Jarvis spots the Encrypted CD.",
          narrativeVariant: "site",
        },
        {
          at: 1,
          when: { has: CD },
          narrative: "Jarvis takes the CD behind the counter.",
          narrativeVariant: "site",
          outcomes: [{ kind: "take-key", key: CD }],
        },
        {
          at: 4,
          when: { has: CD },
          narrative: "Jarvis hands everyone a CD player.",
          narrativeVariant: "site",
          outcomes: [{ kind: "give-item", item: "item-shops:cd-player", to: "everyone" }],
        },
        {
          at: "departure",
          narrative: "Jarvis hands you a map.",
          narrativeVariant: "success",
          outcomes: [{ kind: "unlock", layer: "local-tips" }],
        },
      ]
    })
  }

  function bodies(sim: TripSim): string[] {
    return sim.effects.flatMap(({ effect }) =>
      effect.type === "narrate" ? [effect.body] : effect.type === "sign" ? [effect.title] : [],
    )
  }

  it("arms elapsed beats at arrival so +4 min still fires after +1 min takes the key", () => {
    const sim = start(jarvisMap())
    sim.online = ["ada", "bo"]
    sim.setKeyItem(CD, true)
    stepUntil(sim, () => sim.state.sites["welcome-center"]?.phase === "parked")
    expect(bodies(sim)).toContain("Jarvis spots the Encrypted CD.")
    expect(bodies(sim)).not.toContain("Empty parking lot.")
    expect(sim.state.keyItems[CD]).toBeDefined()

    const parkedAt = sim.now
    sim.runUntil(parkedAt + 1.5 * MIN)
    expect(sim.state.keyItems[CD]).toBeUndefined()
    expect(bodies(sim)).toContain("Jarvis takes the CD behind the counter.")
    expect(sim.given).toEqual([])

    sim.runUntil(parkedAt + 4.5 * MIN)
    expect(bodies(sim)).toContain("Jarvis hands everyone a CD player.")
    expect(sim.given).toEqual([
      { userId: "ada", item: "item-shops:cd-player", qty: 1 },
      { userId: "bo", item: "item-shops:cd-player", qty: 1 },
    ])

    stepUntil(sim, () => sim.state.sites["welcome-center"]?.phase === "visited")
    expect(bodies(sim)).toContain("Jarvis hands you a map.")
    expect(sim.state.layers["local-tips"]?.phase).toBe("unlocked")
  })

  it("leaving before 1 minute skips both the take and the gift; departure still unlocks", () => {
    const sim = start(jarvisMap())
    sim.online = ["ada", "bo"]
    sim.setKeyItem(CD, true)
    stepUntil(sim, () => sim.state.sites["welcome-center"]?.phase === "parked")
    const parkedAt = sim.now
    sim.runUntil(parkedAt + 30_000)
    expect(sim.apply(finishPark())).toBe(true)

    expect(sim.state.keyItems[CD]).toBeDefined()
    expect(sim.given).toEqual([])
    expect(sim.state.beatRuns).toEqual([])
    expect(bodies(sim)).not.toContain("Jarvis takes the CD behind the counter.")
    expect(bodies(sim)).not.toContain("Jarvis hands everyone a CD player.")
    expect(bodies(sim)).toContain("Jarvis hands you a map.")
    expect(sim.state.layers["local-tips"]?.phase).toBe("unlocked")
  })

  it("leaving after 1 minute but before 4 minutes keeps the take and skips only the gift", () => {
    const sim = start(jarvisMap())
    sim.online = ["ada", "bo"]
    sim.setKeyItem(CD, true)
    stepUntil(sim, () => sim.state.sites["welcome-center"]?.phase === "parked")
    const parkedAt = sim.now
    sim.runUntil(parkedAt + 2 * MIN)
    expect(sim.state.keyItems[CD]).toBeUndefined()
    expect(sim.apply(finishPark())).toBe(true)

    expect(sim.given).toEqual([])
    expect(sim.state.beatRuns).toEqual([])
    expect(bodies(sim)).toContain("Jarvis takes the CD behind the counter.")
    expect(bodies(sim)).not.toContain("Jarvis hands everyone a CD player.")
    expect(sim.state.layers["local-tips"]?.phase).toBe("unlocked")
  })

  it("arriving without the CD posts the fallback line and does not arm the CD beats", () => {
    const sim = start(jarvisMap())
    sim.online = ["ada", "bo"]
    stepUntil(sim, () => sim.state.sites["welcome-center"]?.phase === "visited")
    expect(bodies(sim)).toContain("Empty parking lot.")
    expect(bodies(sim)).not.toContain("Jarvis spots the Encrypted CD.")
    expect(bodies(sim)).not.toContain("Jarvis takes the CD behind the counter.")
    expect(bodies(sim)).not.toContain("Jarvis hands everyone a CD player.")
    expect(sim.given).toEqual([])
    expect(sim.state.layers["local-tips"]?.phase).toBe("unlocked")
  })
})

describe("elapsed beat whenAt (ADR 0261)", () => {
  const MIN = 60_000
  const SNACKS = "snacks"
  const THANKS = "mikes-thanks"

  function bodies(sim: TripSim): string[] {
    return sim.effects.flatMap(({ effect }) =>
      effect.type === "narrate" ? [effect.body] : effect.type === "sign" ? [effect.title] : [],
    )
  }

  function catalinoMap(rewardWhenAt: "arrival" | "now" | undefined): TripMapInput {
    return branchMap((map) => {
      map.keyItems = [
        ...(map.keyItems ?? []),
        { id: SNACKS, name: "Snacks", icon: "🥨" },
        { id: THANKS, name: "Mike's Appreciation", icon: "🦏" },
      ]
      const site = mapSites(map).find((s) => s.id === "welcome-center")!
      site.parkMinutes = 5
      site.beats = [
        {
          at: 0.25,
          when: { has: SNACKS },
          narrative: "Mike takes the snacks.",
          outcomes: [
            { kind: "take-key", key: SNACKS },
            { kind: "give-key", key: THANKS },
          ],
        },
        {
          at: 0.75,
          when: { has: THANKS },
          ...(rewardWhenAt ? { whenAt: rewardWhenAt } : {}),
          narrative: "Mike fits Deluxe Tires.",
          outcomes: [{ kind: "install-part", part: "road-trip:road-grip-tires", by: "Mike" }],
        },
        {
          at: 1.5,
          when: { has: SNACKS },
          whenAt: "now",
          narrative: "Still holding snacks? Unexpected.",
        },
      ]
    })
  }

  it("whenAt now fires after an earlier beat granted the key", () => {
    const sim = start(catalinoMap("now"))
    sim.setKeyItem(SNACKS, true)
    stepUntil(sim, () => sim.state.sites["welcome-center"]?.phase === "parked")
    const parkedAt = sim.now
    const run = sim.state.beatRuns.find(
      (r) => r.target.kind === "site" && r.target.id === "welcome-center",
    )
    // 0.25 (has snacks at park), 0.75 (now, even without thanks yet), 1.5 (now).
    expect(run?.armed.length).toBe(3)

    sim.runUntil(parkedAt + 0.3 * MIN)
    expect(sim.state.keyItems[THANKS]).toBeDefined()
    expect(bodies(sim)).toContain("Mike takes the snacks.")

    sim.runUntil(parkedAt + 0.8 * MIN)
    expect(bodies(sim)).toContain("Mike fits Deluxe Tires.")
    expect(sim.state.parts.tires?.partId).toBe("road-grip-tires")
  })

  it("whenAt now skips when the key was taken before the minute", () => {
    const sim = start(catalinoMap("now"))
    sim.setKeyItem(SNACKS, true)
    stepUntil(sim, () => sim.state.sites["welcome-center"]?.phase === "parked")
    const parkedAt = sim.now
    sim.runUntil(parkedAt + 1.6 * MIN)
    expect(bodies(sim)).not.toContain("Still holding snacks? Unexpected.")
  })

  it("whenAt now does not fire late if the grant happens after the minute", () => {
    const sim = start(
      branchMap((map) => {
        map.keyItems = [
          ...(map.keyItems ?? []),
          { id: THANKS, name: "Mike's Appreciation", icon: "🦏" },
        ]
        const site = mapSites(map).find((s) => s.id === "welcome-center")!
        site.parkMinutes = 5
        site.beats = [
          {
            at: 0.5,
            when: { has: THANKS },
            whenAt: "now",
            narrative: "Too early for thanks.",
          },
          {
            at: 1,
            narrative: "Mike hands over appreciation.",
            outcomes: [{ kind: "give-key", key: THANKS }],
          },
        ]
      }),
    )
    stepUntil(sim, () => sim.state.sites["welcome-center"]?.phase === "parked")
    const parkedAt = sim.now
    sim.runUntil(parkedAt + 0.6 * MIN)
    expect(bodies(sim)).not.toContain("Too early for thanks.")
    sim.runUntil(parkedAt + 1.1 * MIN)
    expect(sim.state.keyItems[THANKS]).toBeDefined()
    expect(bodies(sim)).toContain("Mike hands over appreciation.")
    expect(bodies(sim)).not.toContain("Too early for thanks.")
  })

  it("omitted whenAt still fires after take-key (arrival snapshot)", () => {
    const sim = start(catalinoMap(undefined))
    sim.setKeyItem(SNACKS, true)
    stepUntil(sim, () => sim.state.sites["welcome-center"]?.phase === "parked")
    // Thanks is not held at park, so the reward beat never arms.
    const run = sim.state.beatRuns.find(
      (r) => r.target.kind === "site" && r.target.id === "welcome-center",
    )
    expect(run?.armed).not.toContain(1)
    const parkedAt = sim.now
    sim.runUntil(parkedAt + 0.8 * MIN)
    expect(bodies(sim)).not.toContain("Mike fits Deluxe Tires.")
  })
})

describe("elapsed story polls keep later beats (ADR 0252)", () => {
  const MIN = 60_000

  it("a yes vote on a mid-stay poll does not drop the stay on the next step", () => {
    const sim = start(
      branchMap((map) => {
        const site = mapSites(map).find((s) => s.id === "welcome-center")!
        site.parkMinutes = 6
        site.beats = [
          {
            at: 0.5,
            outcomes: [
              {
                kind: "poll",
                id: "trainee-tuneup",
                question: "Let the trainee tune up the van?",
                options: [
                  { id: "yes", label: "Yes" },
                  { id: "no", label: "No" },
                ],
                default: "no",
                minutes: 1,
              },
            ],
          },
          {
            at: 1.5,
            when: { chose: "trainee-tuneup", option: "yes" },
            narrative: "Give us some time.",
          },
          {
            at: 4,
            when: { chose: "trainee-tuneup", option: "no" },
            narrative: "Take care.",
            outcomes: [{ kind: "depart" }],
          },
          {
            at: 5,
            when: { chose: "trainee-tuneup", option: "yes" },
            narrative: "Good to go.",
          },
        ]
      }),
    )
    stepUntil(sim, () => sim.state.sites["welcome-center"]?.phase === "parked")
    stepUntil(sim, () => sim.polls.some((p) => p.target.kind === "story"))
    expect(sim.polls.some((p) => p.target.kind === "story")).toBe(true)
    sim.tallies["story:site:welcome-center:trainee-tuneup"] = [1, 0]
    const closed = sim.stepNext()
    expect(closed?.event.kind).toBe("poll-close")
    expect(sim.state.sites["welcome-center"]?.phase).toBe("parked")
    const run = sim.state.beatRuns.find(
      (r) => r.target.kind === "site" && r.target.id === "welcome-center",
    )
    expect(run?.decisions).toEqual({ "trainee-tuneup": "yes" })
    sim.stepNext()
    const lines = sim.effects.flatMap(({ effect }) =>
      effect.type === "narrate" ? [effect.body] : [],
    )
    expect(sim.state.sites["welcome-center"]?.phase).toBe("parked")
    expect(lines).toContain("Give us some time.")
    expect(lines).not.toContain("Take care.")
    const parkedAt = run?.startedAt ?? sim.now
    sim.runUntil(parkedAt + 5.1 * MIN)
    expect(
      sim.effects.some(({ effect }) => effect.type === "narrate" && effect.body === "Good to go."),
    ).toBe(true)
    expect(sim.state.sites["welcome-center"]?.phase).toBe("parked")
  })

  it("a yes vote whose follow-up minute has already passed speaks and pays on the close", () => {
    const sim = start(
      branchMap((map) => {
        map.keyItems = [
          ...(map.keyItems ?? []),
          { id: "encrypted-cd", name: "Encrypted CD", icon: "💽" },
        ]
        const site = mapSites(map).find((s) => s.id === "welcome-center")!
        site.parkMinutes = 5
        site.beats = [
          {
            at: 1,
            narrative: "Sell the Encrypted CD?",
            outcomes: [
              {
                kind: "poll",
                id: "room-vote",
                question: "Sell the Encrypted CD?",
                options: [
                  { id: "yes", label: "Yes" },
                  { id: "no", label: "No" },
                ],
                default: "no",
                minutes: 1,
              },
            ],
          },
          {
            at: 2,
            when: { chose: "room-vote", option: "yes" },
            narrative: "Pleasure doing business with you.",
            outcomes: [{ kind: "take-key", key: "encrypted-cd" }],
          },
        ]
      }),
    )
    expect(sim.setKeyItem("encrypted-cd", true)).toBe(true)
    stepUntil(sim, () => sim.state.sites["welcome-center"]?.phase === "parked")
    stepUntil(sim, () => sim.polls.some((p) => p.target.kind === "story"))
    sim.tallies["story:site:welcome-center:room-vote"] = [1, 0]
    const closed = sim.stepNext()
    expect(closed?.event.kind).toBe("poll-close")
    const lines = (closed?.effects ?? []).flatMap((effect) =>
      effect.type === "narrate" ? [effect.body] : [],
    )
    expect(lines).toContain("Pleasure doing business with you.")
    expect(sim.state.keyItems["encrypted-cd"]).toBeUndefined()
    expect(sim.state.sites["welcome-center"]?.phase).toBe("parked")
  })
})

describe("depart from a story beat (ADR 0253)", () => {
  const MIN = 60_000

  it("leaves when the beat fires and skips later elapsed beats", () => {
    const sim = start(
      branchMap((map) => {
        const site = mapSites(map).find((s) => s.id === "welcome-center")!
        site.parkMinutes = 5
        site.beats = [
          { at: 1, narrative: "Nothing to stay for.", outcomes: [{ kind: "depart" }] },
          { at: 4, narrative: "This should not play." },
          { at: "departure", narrative: "The van pulls out." },
        ]
      }),
    )
    stepUntil(sim, () => sim.state.sites["welcome-center"]?.phase === "parked")
    const parkedAt = sim.now
    sim.runUntil(parkedAt + 1.1 * MIN)
    expect(sim.state.sites["welcome-center"]?.phase).toBe("visited")
    const lines = sim.effects.flatMap(({ effect }) =>
      effect.type === "narrate" ? [effect.body] : [],
    )
    expect(lines).toContain("Nothing to stay for.")
    expect(lines).toContain("The van pulls out.")
    expect(lines).not.toContain("This should not play.")
    expect(sim.state.sites["welcome-center"]?.elapsedNarrative).toBe("Nothing to stay for.")
    expect(
      buildTripStore(sim.state, sim.map, sim.current, sim.now).sites.find(
        (site) => site.id === "welcome-center",
      )?.elapsedNarrative,
    ).toBe("Nothing to stay for.")
    sim.runUntil(parkedAt + 5 * MIN)
    expect(
      sim.effects.some(
        ({ effect }) => effect.type === "narrate" && effect.body === "This should not play.",
      ),
    ).toBe(false)
  })
})

describe("story beat polls (ADR 0252)", () => {
  const MIN = 60_000
  const POLL = {
    kind: "poll" as const,
    id: "rookie-work",
    question: "Let the rookie try?",
    options: [
      { id: "yes", label: "Yes" },
      { id: "no", label: "No" },
    ],
    default: "no",
    minutes: 1,
  }
  const STORY_KEY = "story:site:welcome-center:rookie-work"

  function rookieMap(): TripMapInput {
    return branchMap((map) => {
      const site = mapSites(map).find((s) => s.id === "welcome-center")!
      site.parkMinutes = 5
      site.beats = [
        { at: "arrival", outcomes: [POLL] },
        {
          at: 2,
          when: { chose: "rookie-work", option: "yes" },
          narrative: "The rookie jams the clutch.",
          narrativeVariant: "warning",
          outcomes: [{ kind: "van-effect", effect: "speed", factor: 0.5, minutes: 5 }],
        },
        {
          at: 2,
          when: { chose: "rookie-work", option: "no" },
          narrative: "They wave the rookie off.",
          narrativeVariant: "info",
        },
        {
          at: "departure",
          when: { chose: "rookie-work", option: "yes" },
          narrative: "Leaving with a grinding gearbox.",
        },
        {
          at: "departure",
          when: { chose: "rookie-work", option: "no" },
          narrative: "Leaving unscathed.",
        },
      ]
    })
  }

  function bodies(sim: TripSim): string[] {
    return sim.effects.flatMap(({ effect }) =>
      effect.type === "narrate" ? [effect.body] : effect.type === "sign" ? [effect.title] : [],
    )
  }

  it("a yes vote arms the later mishap beat and applies its van-effect", () => {
    const sim = start(rookieMap())
    stepUntil(sim, () => sim.state.sites["welcome-center"]?.phase === "parked")
    expect(sim.polls.some((p) => p.target.kind === "story")).toBe(true)
    const run = sim.state.beatRuns.find(
      (r) => r.target.kind === "site" && r.target.id === "welcome-center",
    )
    expect(run?.waiting?.length).toBeGreaterThan(0)
    expect(run?.decisions).toBeUndefined()

    sim.tallies[STORY_KEY] = [3, 0]
    const parkedAt = sim.now
    sim.runUntil(parkedAt + 1.1 * MIN)
    const decided = sim.state.beatRuns.find(
      (r) => r.target.kind === "site" && r.target.id === "welcome-center",
    )
    expect(decided?.decisions).toEqual({ "rookie-work": "yes" })
    expect(decided?.waiting).toBeUndefined()
    expect(bodies(sim)).not.toContain("The rookie jams the clutch.")

    sim.runUntil(parkedAt + 2.1 * MIN)
    expect(bodies(sim)).toContain("The rookie jams the clutch.")
    expect(bodies(sim)).not.toContain("They wave the rookie off.")
    expect(sim.state.grants.some((g) => g.effect === "speed" && g.factor === 0.5)).toBe(true)
  })

  it("a timeout with no votes takes the default and arms the matching beat", () => {
    const sim = start(rookieMap())
    stepUntil(sim, () => sim.state.sites["welcome-center"]?.phase === "parked")
    const parkedAt = sim.now
    sim.runUntil(parkedAt + 1.1 * MIN)
    const decided = sim.state.beatRuns.find(
      (r) => r.target.kind === "site" && r.target.id === "welcome-center",
    )
    expect(decided?.decisions).toEqual({ "rookie-work": "no" })
    sim.runUntil(parkedAt + 2.1 * MIN)
    expect(bodies(sim)).toContain("They wave the rookie off.")
    expect(bodies(sim)).not.toContain("The rookie jams the clutch.")
    expect(sim.state.grants.some((g) => g.effect === "speed")).toBe(false)
  })

  it("leaving before the poll closes resolves it on the default for departure beats", () => {
    const sim = start(rookieMap())
    stepUntil(sim, () => sim.state.sites["welcome-center"]?.phase === "parked")
    expect(sim.polls.some((p) => p.target.kind === "story")).toBe(true)
    sim.tallies[STORY_KEY] = [0, 0]
    expect(sim.apply(finishPark())).toBe(true)
    expect(sim.polls.some((p) => p.target.kind === "story")).toBe(false)
    expect(bodies(sim)).toContain("Leaving unscathed.")
    expect(bodies(sim)).not.toContain("Leaving with a grinding gearbox.")
    expect(bodies(sim)).not.toContain("The rookie jams the clutch.")
    expect(sim.state.beatRuns).toEqual([])
  })
})

describe("adjust shop prices from a story beat (ADR 0262)", () => {
  const MIN = 60_000

  it("scales the parked shop, multiplies a second beat, and clears on leave", () => {
    const sim = start(
      branchMap((map) => {
        const site = mapSites(map).find((s) => s.id === "gas-stop")!
        site.parkMinutes = 5
        site.skipPoll = { default: "stop" }
        site.beats = [
          { at: "arrival", outcomes: [{ kind: "adjust-price", percent: -20 }] },
          { at: 1, outcomes: [{ kind: "adjust-price", percent: 50 }] },
          { at: 2, outcomes: [{ kind: "adjust-price", percent: -100 }] },
        ]
      }),
    )
    stepUntil(sim, () => sim.state.sites["gas-stop"]?.phase === "parked")
    expect(sim.state.sites["gas-stop"]?.shopPriceScale).toBeCloseTo(0.8)
    const first = sim.effects.filter((e) => e.effect.type === "adjust-price")
    expect(first).toHaveLength(1)
    expect(first[0]!.effect).toMatchObject({
      type: "adjust-price",
      percent: -20,
      priceScale: 0.8,
    })

    const parkedAt = sim.now
    sim.runUntil(parkedAt + 1.1 * MIN)
    expect(sim.state.sites["gas-stop"]?.shopPriceScale).toBeCloseTo(1.2)
    sim.runUntil(parkedAt + 2.1 * MIN)
    expect(sim.state.sites["gas-stop"]?.shopPriceScale).toBe(0)

    stepUntil(sim, () => sim.state.sites["gas-stop"]?.phase === "visited")
    expect(sim.state.sites["gas-stop"]?.shopPriceScale).toBeUndefined()
  })

  it("is a no-op when the parked stop has no open shop", () => {
    const sim = start(
      branchMap((map) => {
        mapSites(map).find((s) => s.id === "welcome-center")!.parkMinutes = 5
      }),
    )
    stepUntil(sim, () => sim.state.sites["welcome-center"]?.phase === "parked")
    const before = sim.effects.length
    sim.apply(
      dispatch({
        type: "APPLY_OUTCOMES",
        outcomes: [{ kind: "adjust-price", percent: -25 }],
        source: { kind: "site", id: "welcome-center" },
      }),
    )
    expect(sim.state.sites["welcome-center"]?.shopPriceScale).toBeUndefined()
    expect(sim.effects.slice(before).some(({ effect }) => effect.type === "adjust-price")).toBe(
      false,
    )
  })
})

describe("reveal a stop from a story beat (ADR 0259)", () => {
  const MIN = 60_000

  function bodies(sim: TripSim): string[] {
    return sim.effects.flatMap(({ effect }) => (effect.type === "narrate" ? [effect.body] : []))
  }

  function snacksMap(edit?: (map: TripMapInput) => void): TripMapInput {
    return branchMap((map) => {
      const site = mapSites(map).find((s) => s.id === "welcome-center")!
      site.parkMinutes = 5
      site.beats = [
        {
          at: 0.5,
          outcomes: [
            {
              kind: "poll",
              id: "room-vote",
              question: "Take the snacks?",
              options: [
                { id: "yes", label: "Yes" },
                { id: "no", label: "No" },
              ],
              default: "no",
              minutes: 1,
            },
          ],
        },
        {
          at: 2,
          when: { chose: "room-vote", option: "yes" },
          narrative: "Take these to the Gas Stop.",
          outcomes: [{ kind: "reveal", site: "gas-stop" }],
        },
        {
          at: 2,
          when: { chose: "room-vote", option: "no" },
          narrative: "Suit yourself.",
        },
      ]
      edit?.(map)
    })
  }

  it("a yes vote reveals a secret stop ahead on the route line", () => {
    const sim = start(snacksMap())
    stepUntil(sim, () => sim.state.sites["welcome-center"]?.phase === "parked")
    expect(storeSites(sim)).not.toContain("gas-stop")
    expect(sim.state.sites["gas-stop"]?.revealed).toBe(false)

    stepUntil(sim, () => sim.polls.some((p) => p.target.kind === "story"))
    sim.tallies["story:site:welcome-center:room-vote"] = [1, 0]
    sim.stepNext()
    const parkedAt = sim.state.beatRuns.find(
      (r) => r.target.kind === "site" && r.target.id === "welcome-center",
    )?.startedAt
    expect(parkedAt).toBeDefined()
    sim.runUntil((parkedAt ?? sim.now) + 2.1 * MIN)

    expect(sim.state.sites["gas-stop"]).toMatchObject({ revealed: true })
    expect(logged(sim, "site", "revealed", "Gas Stop")).toBe(true)
    const store = buildTripStore(sim.state, sim.map, sim.current, sim.now)
    expect(store.sites.find((s) => s.id === "gas-stop")).toMatchObject({
      name: "Gas Stop",
      icon: "⛽",
    })
    expect(
      sim.effects.some(
        ({ effect }) => effect.type === "sign" && effect.title === "Coming up: Gas Stop",
      ),
    ).toBe(true)
  })

  it("a no vote leaves the secret stop hidden", () => {
    const sim = start(snacksMap())
    stepUntil(sim, () => sim.state.sites["welcome-center"]?.phase === "parked")
    stepUntil(sim, () => sim.polls.some((p) => p.target.kind === "story"))
    sim.tallies["story:site:welcome-center:room-vote"] = [0, 1]
    sim.stepNext()
    const parkedAt = sim.state.beatRuns.find(
      (r) => r.target.kind === "site" && r.target.id === "welcome-center",
    )?.startedAt
    sim.runUntil((parkedAt ?? sim.now) + 2.1 * MIN)

    expect(sim.state.sites["gas-stop"]?.revealed).toBe(false)
    expect(storeSites(sim)).not.toContain("gas-stop")
    expect(bodies(sim)).toContain("Suit yourself.")
    expect(bodies(sim)).not.toContain("Take these to the Gas Stop.")
  })

  it("revealing a stop off the current path is a no-op", () => {
    const sim = start(
      snacksMap((map) => {
        const site = mapSites(map).find((s) => s.id === "welcome-center")!
        const yes = site.beats!.find(
          (beat) =>
            typeof beat.at === "number" &&
            beat.when &&
            "chose" in beat.when &&
            beat.when.option === "yes",
        )!
        yes.outcomes = [{ kind: "reveal", site: "overlook" }]
      }),
    )
    stepUntil(sim, () => sim.state.sites["welcome-center"]?.phase === "parked")
    stepUntil(sim, () => sim.polls.some((p) => p.target.kind === "story"))
    sim.tallies["story:site:welcome-center:room-vote"] = [1, 0]
    sim.stepNext()
    const parkedAt = sim.state.beatRuns.find(
      (r) => r.target.kind === "site" && r.target.id === "welcome-center",
    )?.startedAt
    sim.runUntil((parkedAt ?? sim.now) + 2.1 * MIN)

    // Fork sites stay in runtime but off the path map, so SITE_REVEAL finds nothing.
    expect(sim.state.sites["overlook"]?.revealed).toBe(false)
    expect(storeSites(sim)).not.toContain("overlook")
    expect(logged(sim, "site", "revealed", "Valley Overlook")).toBe(false)
  })
})
