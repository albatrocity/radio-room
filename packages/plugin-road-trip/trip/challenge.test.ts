import { describe, expect, it } from "vitest"
import { mapSites, SAMPLE_TRIP_MAP, type TripMapInput, type TripOutcome } from "@repo/road-trip-map"
import { dispatch } from "./flow"
import { buildTripStore } from "./projection"
import { MIN, T0, TripSim } from "./testSim"
import { matchOpenChallenge } from "./challengeMatch"
import { installPart, triggerIncident, useIncidentItem } from "./incidents"
import { openChallenges } from "./state"
import { abandonChallenges, depart, finishPark } from "./transitions"

const TRACK = {
  source: "spotify",
  id: "abc",
  title: "Space Oddity",
  artist: "David Bowie",
}

const CHALLENGE: Extract<TripOutcome, { kind: "challenge" }> = {
  kind: "challenge",
  id: "troll-song",
  prompt: "Name the song stuck in my head",
  resolutions: [{ kind: "answer", acceptedAnswers: ["Space Oddity", "space oddity"] }],
  expectedMinutes: 5,
  onSolve: {
    narrative: "The troll steps aside.",
    outcomes: [{ kind: "enqueue", at: "next", track: TRACK }],
  },
}

function gated(mutate?: (map: TripMapInput) => void): TripMapInput {
  const map = structuredClone(SAMPLE_TRIP_MAP)
  map.stops = map.stops.filter(
    (site) => site.kind !== "site" || (!site.services?.mechanic && !site.services?.gas),
  )
  map.stops = [...mapSites(map)]
  map.route.tanksPerTrip = 0.8
  const stand = mapSites(map).find((site) => site.id === "farmers-market")!
  stand.mandatory = true
  stand.parkMinutes = 2
  stand.beats = [
    { at: "arrival", narrative: "A troll blocks the road.", outcomes: [CHALLENGE] },
    { at: 3, when: { solved: "troll-song" }, narrative: "He hums it once more." },
    {
      at: "departure",
      when: { not: { solved: "troll-song" } },
      narrative: "The troll is still humming as you leave.",
    },
  ]
  mutate?.(map)
  return map
}

function parkAtStand(sim: TripSim): void {
  expect(sim.apply(depart)).toBe(true)
  sim.runUntil(T0 + 8 * MIN)
  expect(sim.state.sites["farmers-market"]?.phase).toBe("parked")
}

describe("stop challenges (ADR 0274)", () => {
  it("holds the van after the park clock, then leaves on solve", () => {
    const sim = new TripSim(gated())
    parkAtStand(sim)
    expect(sim.state.blockers.some((b) => b.kind === "challenge")).toBe(true)
    expect(sim.state.beatRuns[0]?.challenges?.["troll-song"]?.phase).toBe("open")

    sim.runUntil(T0 + 10 * MIN)
    expect(sim.state.sites["farmers-market"]?.phase).toBe("parked")
    expect(sim.state.blockers.some((b) => b.kind === "parked")).toBe(false)
    expect(sim.state.blockers.some((b) => b.kind === "challenge")).toBe(true)
    expect(sim.state.leg?.mph).toBe(0)

    const store = buildTripStore(sim.state, sim.map, sim.current, sim.now)
    expect(store.live).toMatchObject({ kind: "challenge", siteId: "farmers-market" })
    expect(JSON.stringify(store)).not.toContain("acceptedAnswers")
    expect(JSON.stringify(store)).not.toContain("Space Oddity")
    expect(store.eta.projectedArrivalAt).toBeNull()

    expect(
      sim.apply(
        dispatch({
          type: "CHALLENGE_SOLVED",
          target: { kind: "site", id: "farmers-market" },
          id: "troll-song",
          by: "ada",
          via: "answer",
        }),
      ),
    ).toBe(true)
    expect(sim.state.sites["farmers-market"]?.phase).toBe("visited")
    expect(sim.effects.some(({ effect }) => effect.type === "enqueue")).toBe(true)
    const enqueue = sim.effects.find(({ effect }) => effect.type === "enqueue")?.effect
    expect(enqueue).toMatchObject({ type: "enqueue", addedBy: "ada", track: TRACK })
    expect(sim.log.some((entry) => entry.kind === "challenge" && entry.phase === "solved")).toBe(
      true,
    )
  })

  it("Leave now drops the hold without enqueueing", () => {
    const sim = new TripSim(gated())
    parkAtStand(sim)
    expect(sim.apply(abandonChallenges())).toBe(true)
    expect(sim.state.sites["farmers-market"]?.phase).toBe("visited")
    expect(sim.effects.some(({ effect }) => effect.type === "enqueue")).toBe(false)
    expect(sim.log.some((entry) => entry.kind === "challenge" && entry.phase === "abandoned")).toBe(
      true,
    )
    expect(
      sim.effects.some(
        ({ effect }) => effect.type === "narrate" && effect.body.includes("still humming"),
      ),
    ).toBe(true)
  })

  it("host Mark solved runs onSolve including enqueue", () => {
    const sim = new TripSim(gated())
    parkAtStand(sim)
    expect(
      sim.apply(
        dispatch({
          type: "CHALLENGE_SOLVED",
          target: { kind: "site", id: "farmers-market" },
          id: "troll-song",
          by: "host",
          via: "host",
        }),
      ),
    ).toBe(true)
    const enqueue = sim.effects.find(({ effect }) => effect.type === "enqueue")?.effect
    expect(enqueue).toMatchObject({ type: "enqueue", track: TRACK })
    expect(enqueue && "addedBy" in enqueue ? enqueue.addedBy : undefined).toBeUndefined()
  })

  it("a depart beat waits while the challenge is open", () => {
    const sim = new TripSim(
      gated((map) => {
        const stand = mapSites(map).find((site) => site.id === "farmers-market")!
        stand.beats = [{ at: "arrival", outcomes: [CHALLENGE, { kind: "depart" }] }]
      }),
    )
    parkAtStand(sim)
    expect(sim.state.sites["farmers-market"]?.phase).toBe("parked")
    expect(sim.state.blockers.some((b) => b.kind === "challenge")).toBe(true)
    expect(sim.state.blockers.some((b) => b.kind === "parked")).toBe(false)
    expect(sim.apply(finishPark("farmers-market"))).toBe(false)
    expect(sim.state.sites["farmers-market"]?.phase).toBe("parked")
  })

  it("holdUntilMinutes abandons the challenge and leaves", () => {
    const sim = new TripSim(
      gated((map) => {
        const stand = mapSites(map).find((site) => site.id === "farmers-market")!
        stand.beats = [
          {
            at: "arrival",
            outcomes: [{ ...CHALLENGE, holdUntilMinutes: 3 }],
          },
        ]
      }),
    )
    parkAtStand(sim)
    sim.runUntil(T0 + 11 * MIN)
    expect(sim.state.sites["farmers-market"]?.phase).toBe("visited")
    expect(sim.effects.some(({ effect }) => effect.type === "enqueue")).toBe(false)
  })

  it("a not-solved hint fires while the challenge is open", () => {
    const sim = new TripSim(
      gated((map) => {
        const stand = mapSites(map).find((site) => site.id === "farmers-market")!
        stand.beats = [
          { at: "arrival", outcomes: [CHALLENGE] },
          { at: 3, when: { not: { solved: "troll-song" } }, narrative: "Hint: it's about space." },
        ]
      }),
    )
    parkAtStand(sim)
    sim.runUntil(T0 + 20 * MIN)
    expect(sim.state.sites["farmers-market"]?.phase).toBe("parked")
    expect(
      sim.effects.some(
        ({ effect }) => effect.type === "narrate" && effect.body.includes("about space"),
      ),
    ).toBe(true)
  })

  it("a not-solved hint skips once the room solves it first", () => {
    const sim = new TripSim(
      gated((map) => {
        const stand = mapSites(map).find((site) => site.id === "farmers-market")!
        stand.parkMinutes = 10
        stand.beats = [
          { at: "arrival", outcomes: [CHALLENGE] },
          { at: 5, when: { not: { solved: "troll-song" } }, narrative: "Hint: it's about space." },
          { at: 6, when: { solved: "troll-song" }, narrative: "He hums it once more." },
        ]
      }),
    )
    parkAtStand(sim)
    expect(
      sim.apply(
        dispatch({
          type: "CHALLENGE_SOLVED",
          target: { kind: "site", id: "farmers-market" },
          id: "troll-song",
          by: "ada",
          via: "answer",
        }),
      ),
    ).toBe(true)
    sim.runUntil(T0 + 30 * MIN)
    const said = (text: string) =>
      sim.effects.some(({ effect }) => effect.type === "narrate" && effect.body.includes(text))
    expect(said("about space")).toBe(false)
    expect(said("hums it once more")).toBe(true)
  })
})

type Challenge = Extract<TripOutcome, { kind: "challenge" }>
type Beat = NonNullable<TripMapInput["stops"][number]["beats"]>[number]
const ADA = { userId: "ada", name: "Ada" }

const PAPERS: Challenge = {
  kind: "challenge",
  id: "papers",
  prompt: "License and registration?",
  resolutions: [{ kind: "answer", acceptedAnswers: ["glovebox"] }],
  onSolve: { narrative: "Drive safe, folks." },
}

describe("event challenges (ADR 0295)", () => {
  /** A road with nothing on it but one event at mile 2 (60 mph, so two minutes in). */
  function road(challenge: Partial<Challenge> = {}, beats: Beat[] = []): TripSim {
    const map = structuredClone(SAMPLE_TRIP_MAP)
    map.stops = [
      ...mapSites(map).filter((site) => site.role === "destination"),
      {
        kind: "event",
        id: "pulled-over",
        name: "Pulled over",
        icon: "🚓",
        mile: 2,
        beats: [
          {
            at: "arrival",
            narrative: "Lights in the mirror.",
            outcomes: [{ ...PAPERS, ...challenge }],
          },
          ...beats,
        ],
      },
    ]
    map.route.tanksPerTrip = 0.5
    const sim = new TripSim(map)
    expect(sim.apply(depart)).toBe(true)
    return sim
  }
  const reach = (sim: TripSim) => {
    sim.runUntil(T0 + 2 * MIN + 1_000)
    expect(sim.state.incident).toMatchObject({ incident: "pulled-over" })
    return sim
  }
  const target = { kind: "event", id: "pulled-over" } as const
  const solve = (via: "answer" | "host", by = "ada") =>
    dispatch({ type: "CHALLENGE_SOLVED", target, id: "papers", by, via })
  const said = (sim: TripSim, text: string) =>
    sim.effects.some(({ effect }) => effect.type === "narrate" && effect.body.includes(text))
  const store = (sim: TripSim) =>
    buildTripStore(sim.state, sim.map, sim.current, sim.now, { costScale: 1, log: sim.log })

  it("holds the van until chat answers, however long that takes", () => {
    const sim = reach(road())
    expect(sim.current.mph).toBe(0)
    expect(said(sim, "Lights in the mirror.")).toBe(true)
    sim.runUntil(T0 + 65 * MIN)
    expect(sim.current.mph).toBe(0)

    expect(matchOpenChallenge(sim.state, sim.map, "no idea")).toBeNull()
    expect(matchOpenChallenge(sim.state, sim.map, "Glovebox!")).toMatchObject({
      target,
      id: "papers",
    })
    expect(sim.apply(solve("answer"))).toBe(true)
    expect(said(sim, "Drive safe, folks.")).toBe(true)
    expect(sim.state.incident).toBeUndefined()
    expect(sim.current.mph).toBe(60)
  })

  it("shows as a live challenge, never as a stop, and keeps its answers secret", () => {
    const sim = road()
    sim.runUntil(T0 + 2 * MIN - 1_000)
    expect(JSON.stringify(store(sim))).not.toContain("Pulled over")
    reach(sim)
    const shown = store(sim)
    expect(shown.live).toMatchObject({
      kind: "incident",
      eventName: "Pulled over",
      name: "License and registration?",
      icon: "🚓",
    })
    expect(shown.live).not.toHaveProperty("moving")
    expect(shown.vanSheet.incident).toMatchObject({ stepKind: "challenge" })
    expect(shown.sites.map((site) => site.id)).not.toContain("pulled-over")
    expect(JSON.stringify(shown)).not.toContain("glovebox")
    expect(JSON.stringify(shown)).not.toContain("Drive safe")
  })

  it("Leave now releases the van without solving it", () => {
    const sim = reach(road())
    expect(sim.apply(abandonChallenges())).toBe(true)
    expect(sim.state.incident).toBeUndefined()
    expect(sim.current.mph).toBe(60)
    expect(said(sim, "Drive safe, folks.")).toBe(false)
    expect(sim.log.find((e) => e.kind === "challenge" && e.phase === "abandoned")).toMatchObject({
      eventId: "pulled-over",
      name: "Pulled over",
    })
  })

  it("Mark solved runs the solved result", () => {
    const sim = reach(road())
    expect(sim.apply(solve("host", "host"))).toBe(true)
    expect(said(sim, "Drive safe, folks.")).toBe(true)
    expect(sim.state.incident).toBeUndefined()
  })

  it("a hint fires only while the challenge is open", () => {
    const hint: Beat = {
      at: 2,
      when: { not: { solved: "papers" } },
      narrative: "He taps the window.",
    }
    const waiting = reach(road({}, [hint]))
    waiting.runUntil(T0 + 5 * MIN)
    expect(said(waiting, "taps the window")).toBe(true)

    const quick = reach(road({}, [hint]))
    quick.apply(solve("answer"))
    quick.runUntil(T0 + 10 * MIN)
    expect(said(quick, "taps the window")).toBe(false)
  })

  it("a listed item solves it when used, and others don't", () => {
    const sim = reach(road({ resolutions: undefined, gear: ["fix-a-flat"] }))
    expect(store(sim).live).toMatchObject({ resolvesWith: ["road-trip:fix-a-flat"] })
    expect(sim.apply(useIncidentItem("cb-radio", ADA))).toBe(false)
    expect(sim.apply(useIncidentItem("fix-a-flat", ADA))).toBe(true)
    expect(sim.state.incident).toBeUndefined()
    expect(said(sim, "Drive safe, folks.")).toBe(true)
  })

  it("a fitted part solves it on the spot", () => {
    const sim = road({ resolutions: undefined, gear: ["fix-a-flat", "road-grip-tires"] })
    sim.apply(installPart("road-grip-tires", ADA))
    sim.runUntil(T0 + 3 * MIN)
    expect(sim.state.scriptedFired).toEqual(["pulled-over"])
    expect(sim.state.incident).toBeUndefined()
    expect(sim.current.mph).toBeGreaterThan(0)
  })

  it("a crawling challenge slows the van and still takes chat answers", () => {
    const sim = reach(road({ pace: 0.5 }))
    expect(sim.current.mph).toBe(30)
    expect(sim.state.blockers).toEqual([])
    expect(matchOpenChallenge(sim.state, sim.map, "glovebox")).toMatchObject({ id: "papers" })
    expect(sim.apply(solve("answer"))).toBe(true)
    expect(sim.current.mph).toBe(60)
  })

  it("a time limit runs onExpire, whose steps hold the van until they finish", () => {
    const sim = reach(
      road({
        holdUntilMinutes: 1,
        onExpire: {
          narrative: "He writes the ticket.",
          outcomes: [
            { kind: "charge", purpose: "roadside", baseCost: 50 },
            { kind: "wait", minutes: 2, status: "Signing the ticket" },
          ],
        },
      }),
    )
    sim.runUntil(T0 + 3 * MIN + 2_000)
    expect(openChallenges(sim.state)).toEqual([])
    expect(said(sim, "He writes the ticket.")).toBe(true)
    expect(said(sim, "Drive safe, folks.")).toBe(false)
    expect(sim.state.fund).toMatchObject({ purpose: "roadside", cost: 50 })
    expect(sim.current.mph).toBe(0)
    sim.runUntil(T0 + 7 * MIN)
    expect(sim.state.incident).toBeUndefined()
    expect(sim.current.mph).toBe(60)
    expect(sim.log.some((e) => e.kind === "challenge" && e.phase === "expired")).toBe(true)
  })

  it("queues behind an event already running", () => {
    const sim = reach(road())
    expect(sim.apply(triggerIncident("traffic-jam"))).toBe(true)
    expect(sim.state.incidentQueue.map((q) => q.incident)).toEqual(["traffic-jam"])
    sim.apply(solve("answer"))
    expect(sim.state.incident).toMatchObject({ incident: "traffic-jam" })
  })

  it("a busy room can't push an event's poll past its own end", () => {
    const sim = road({}, [])
    const stop = sim.map.stops.find((s) => s.id === "pulled-over")!
    stop.beats = [
      {
        at: "arrival",
        outcomes: [
          {
            kind: "poll",
            id: "bribe",
            question: "Offer a donut?",
            minutes: 1,
            default: "no",
            options: [
              { id: "yes", label: "Yes" },
              { id: "no", label: "No" },
            ],
          },
        ],
      },
    ]
    sim.pollBusy = true
    reach(sim)
    sim.runUntil(T0 + 3 * MIN + 5_000)
    expect(sim.log.find((e) => e.kind === "choice")).toMatchObject({ winner: "no" })
    expect(sim.state.incident).toBeUndefined()
  })

  const BRIBE: Extract<TripOutcome, { kind: "poll" }> = {
    kind: "poll",
    id: "bribe",
    question: "Offer a donut?",
    minutes: 1,
    default: "no",
    options: [
      { id: "yes", label: "Yes" },
      { id: "no", label: "No" },
    ],
  }
  /** The same road, with the event's beats (and anything else on it) replaced. */
  const roadWith = (patch: Partial<TripMapInput["stops"][number]>): TripSim => {
    const sim = road()
    Object.assign(sim.map.stops.find((s) => s.id === "pulled-over")!, patch)
    return sim
  }

  it("closes a poll that never got as far as the room, so the van isn't held forever", () => {
    const sim = roadWith({
      parkMinutes: 0.5,
      beats: [{ at: "arrival", outcomes: [BRIBE] }],
    } as Partial<TripMapInput["stops"][number]>)
    // The server stopped between saving the trip and opening the poll.
    const openPoll = sim.openPoll.bind(sim)
    sim.openPoll = () => {}
    reach(sim)
    expect(sim.current.mph).toBe(0)
    sim.openPoll = openPoll
    sim.runUntil(T0 + 3 * MIN + 5_000)
    expect(sim.log.find((e) => e.kind === "choice")).toMatchObject({ winner: "no" })
    expect(sim.state.incident).toBeUndefined()
    expect(sim.current.mph).toBe(60)
  })

  it("a poll-only event's later beats still post after its poll closes", () => {
    const sim = reach(
      roadWith({
        beats: [
          { at: "arrival", outcomes: [BRIBE] },
          { at: 3, when: { chose: "bribe", option: "no" }, narrative: "He remembers you." },
          { at: 4, narrative: "Quiet road." },
          { at: "departure", narrative: "On you go." },
        ],
      }),
    )
    expect(sim.current.mph).toBe(60)
    sim.runUntil(T0 + 3 * MIN + 5_000)
    expect(sim.state.incident).toBeUndefined()
    sim.runUntil(T0 + 8 * MIN)
    expect(said(sim, "He remembers you.")).toBe(true)
    expect(said(sim, "Quiet road.")).toBe(true)
    expect(sim.state.beatRuns).toEqual([])
    expect(JSON.stringify(sim.effects).split("On you go.")).toHaveLength(2)
  })

  it("after a hold clears, follow-ups to the challenge post and plain lines don't", () => {
    const sim = reach(
      road({ holdUntilMinutes: 1 }, [
        { at: 3, when: { not: { solved: "papers" } }, narrative: "You still owe him one." },
        { at: 4, narrative: "Still on the shoulder." },
      ]),
    )
    sim.runUntil(T0 + 9 * MIN)
    expect(said(sim, "You still owe him one.")).toBe(true)
    expect(said(sim, "Still on the shoulder.")).toBe(false)
  })

  it("Leave now drops a follow-up too", () => {
    const sim = reach(
      road({}, [{ at: 3, when: { not: { solved: "papers" } }, narrative: "You owe him one." }]),
    )
    sim.apply(abandonChallenges())
    sim.runUntil(T0 + 9 * MIN)
    expect(said(sim, "You owe him one.")).toBe(false)
  })

  it("departure beats run once when a follow-up beat opens something new", () => {
    const sim = reach(
      roadWith({
        beats: [
          { at: "arrival", outcomes: [BRIBE] },
          { at: 2, outcomes: [PAPERS] },
          { at: "departure", narrative: "On you go." },
        ],
      }),
    )
    sim.runUntil(T0 + 4 * MIN + 5_000)
    expect(sim.current.mph).toBe(0)
    sim.apply(solve("answer"))
    expect(sim.current.mph).toBe(60)
    expect(JSON.stringify(sim.effects).split("On you go.")).toHaveLength(2)
  })

  it("a depart outcome ends an event that only tells a story", () => {
    const sim = roadWith({
      beats: [
        { at: "arrival", narrative: "A busker waves." },
        { at: 0.5, outcomes: [{ kind: "depart" }] },
        { at: 1, narrative: "He's still waving." },
      ],
    })
    sim.runUntil(T0 + 8 * MIN)
    expect(said(sim, "A busker waves.")).toBe(true)
    expect(said(sim, "He's still waving.")).toBe(false)
    expect(sim.state.beatRuns).toEqual([])
  })

  describe("out of fuel", () => {
    /** The tank runs dry at mile 6 and the map's own event answers. */
    const dry = (beats: Beat[]) => {
      const sim = roadWith({ trigger: "fuel", mile: undefined, beats })
      sim.state = {
        ...sim.state,
        lastFill: { ...sim.state.lastFill, gallons: sim.state.tankGallons / 4 },
      }
      for (let i = 0; i < 40 && !sim.state.incident; i++) sim.stepNext()
      expect(sim.state.incident).toMatchObject({ incident: "pulled-over", source: "fuel" })
      return sim
    }
    const filled = (sim: TripSim) =>
      sim.log.some((e) => e.kind === "fuel" && e.level === "filled")

    it("ending without a refuel starts the built-in Out of gas", () => {
      const sim = dry([
        {
          at: "arrival",
          outcomes: [{ ...PAPERS, onSolve: { outcomes: [{ kind: "refuel" }] } }],
        },
      ])
      expect(sim.apply(abandonChallenges())).toBe(true)
      expect(sim.state.incident).toMatchObject({ incident: "out-of-gas" })
      expect(sim.current.mph).toBe(0)
      expect(filled(sim)).toBe(false)
      sim.runUntil(sim.now + 15 * MIN)
      expect(filled(sim)).toBe(true)
      expect(sim.state.incident).toBeUndefined()
    })

    it("a poll option without fuel does too, and the van never rolls while the room votes", () => {
      const refuels = { ...BRIBE, options: [...BRIBE.options] }
      refuels.options[0] = { id: "yes", label: "Yes", outcomes: [{ kind: "refuel" }] }
      const sim = dry([{ at: "arrival", outcomes: [refuels] }])
      expect(sim.current.mph).toBe(0)
      sim.runUntil(sim.now + MIN + 1_000)
      expect(sim.state.incident).toMatchObject({ incident: "out-of-gas" })
      expect(sim.current.mph).toBe(0)
    })

    it("waits for a later beat that brings the fuel", () => {
      const sim = dry([
        { at: "arrival", narrative: "The engine dies." },
        { at: 2, outcomes: [{ kind: "refuel" }] },
      ])
      expect(sim.current.mph).toBe(0)
      expect(store(sim).live).toMatchObject({ kind: "incident" })
      sim.runUntil(sim.now + 15 * MIN)
      expect(filled(sim)).toBe(true)
      expect(sim.log.some((e) => e.kind === "incident" && e.incident === "out-of-gas")).toBe(false)
    })
  })
})

describe("a poll that ends the stay (ADR 0253)", () => {
  const LEAVE: Extract<TripOutcome, { kind: "poll" }> = {
    kind: "poll",
    id: "go",
    question: "Head out?",
    minutes: 5,
    default: "yes",
    options: [
      { id: "yes", label: "Yes", outcomes: [{ kind: "depart" }] },
      { id: "no", label: "No" },
    ],
  }
  const departures = (sim: TripSim) =>
    sim.log.filter(
      (e) => e.kind === "site" && e.siteId === "farmers-market" && e.phase === "departed",
    )
  const at = (parkMinutes: number, minutes: number) => {
    const sim = new TripSim(
      gated((map) => {
        const stand = mapSites(map).find((site) => site.id === "farmers-market")!
        stand.parkMinutes = parkMinutes
        stand.beats = [{ at: "arrival", outcomes: [{ ...LEAVE, minutes }] }]
      }),
    )
    parkAtStand(sim)
    return sim
  }

  it("departs once when the park time closes the poll", () => {
    const sim = at(2, 5)
    sim.runUntil(T0 + 11 * MIN)
    expect(departures(sim)).toHaveLength(1)
    expect(sim.signs().filter((title) => title === "Back on the road")).toHaveLength(1)
  })

  it("still departs early when the poll closes first", () => {
    const sim = at(20, 1)
    sim.runUntil(T0 + 11 * MIN)
    expect(departures(sim)).toHaveLength(1)
    expect(sim.state.sites["farmers-market"]?.phase).toBe("visited")
  })
})
