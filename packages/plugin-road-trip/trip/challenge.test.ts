import { describe, expect, it } from "vitest"
import { SAMPLE_TRIP_MAP, type TripMapInput, type TripOutcome } from "@repo/road-trip-map"
import { dispatch } from "./flow"
import { buildTripStore } from "./projection"
import { MIN, T0, TripSim } from "./testSim"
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
  map.sites = map.sites.filter((site) => !site.services?.mechanic && !site.services?.gas)
  delete map.events
  map.route.tanksPerTrip = 0.8
  const stand = map.sites.find((site) => site.id === "farmers-market")!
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
        ({ effect }) =>
          effect.type === "narrate" && effect.body.includes("still humming"),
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
        const stand = map.sites.find((site) => site.id === "farmers-market")!
        stand.beats = [
          { at: "arrival", outcomes: [CHALLENGE, { kind: "depart" }] },
        ]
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
        const stand = map.sites.find((site) => site.id === "farmers-market")!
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
        const stand = map.sites.find((site) => site.id === "farmers-market")!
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
        const stand = map.sites.find((site) => site.id === "farmers-market")!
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
