import { describe, expect, it } from "vitest"
import type { OpenRoomShopRequest } from "@repo/types"
import {
  mapSites,
  SAMPLE_BRANCH_MAP,
  SAMPLE_TRIP_MAP,
  type TripMapInput,
  type TripStore,
} from "@repo/road-trip-map"
import { TripSimRoom, freezeStoreForRoom } from "./simRoom"
import { MIN, T0, TripSim } from "./testSim"
import { depart } from "./transitions"

/** The Phase 1 trip: no gas, no Mechanic, no scripted events. */
function noGas(): TripMapInput {
  const map = structuredClone(SAMPLE_TRIP_MAP)
  map.stops = map.stops.filter(
    (site) => site.kind !== "site" || (!site.services?.gas && !site.services?.mechanic),
  )
  map.stops = [...mapSites(map)]
  map.route.tanksPerTrip = 0.8
  return map
}

function room(input: TripMapInput = noGas()) {
  let wall = T0
  const clock = () => wall
  const sim = new TripSimRoom(input, { roomId: "studio-room", clock })
  return { sim, advanceWall: (ms: number) => (wall += ms) }
}

describe("TripSim.stepNext", () => {
  it("fires exactly one event per call, in the order runUntil fires them", () => {
    const stepped = new TripSim(noGas())
    const ran = new TripSim(noGas())
    stepped.votes["record-store"] = { stop: 3, skip: 5 }
    ran.votes["record-store"] = { stop: 3, skip: 5 }
    stepped.apply(depart)
    ran.apply(depart)
    ran.runUntil(T0 + 30 * MIN)

    const kinds: string[] = []
    for (let i = 0; i < 100; i++) {
      const before = stepped.now
      const step = stepped.stepNext()
      if (!step) break
      expect(step.event.at).toBeGreaterThanOrEqual(before)
      expect(stepped.now).toBe(step.event.at)
      kinds.push(step.event.kind)
    }

    expect(stepped.log).toEqual(ran.log)
    expect(stepped.state.status).toBe("arrived")
    expect(kinds[0]).toBe("reveal")
    expect(kinds).toContain("poll-close")
  })

  it("returns the log and effects produced by that step only", () => {
    const sim = new TripSim(noGas())
    sim.apply(depart)
    const step = sim.stepNext()!
    expect(step.event).toMatchObject({ kind: "reveal", siteId: "record-store", at: T0 + MIN })
    expect(step.log).toEqual([
      expect.objectContaining({ kind: "site", siteId: "record-store", phase: "revealed" }),
    ])
    expect(step.effects.map((e) => e.type)).toEqual(["sign"])
  })

  it("parks with the exit sign, then the narrative, then the shop opening", () => {
    const map = noGas()
    mapSites(map).find((s) => s.id === "record-store")!.beats = [
      ...(mapSites(map).find((s) => s.id === "record-store")!.beats ?? []).filter(
        (b) => b.at !== "arrival",
      ),
      { at: "arrival", narrative: "The bell jangles." },
    ]
    const sim = new TripSim(map)
    sim.votes["record-store"] = { stop: 3, skip: 0 }
    sim.apply(depart)
    for (let i = 0; i < 20; i++) {
      const step = sim.stepNext()
      if (!step) break
      if (step.effects.some((e) => e.type === "open-shop")) {
        expect(step.effects.map((e) => e.type)).toEqual(["sign", "narrate", "open-shop"])
        return
      }
    }
    throw new Error("the van never parked at the record store")
  })

  it("peekNext names nothing before departure", () => {
    expect(new TripSim(noGas()).peekNext()).toBeNull()
  })
})

describe("TripSimRoom", () => {
  it("turns signs into road-sign chat with increasing wall-clock timestamps", () => {
    const { sim } = room()
    sim.depart()
    sim.step()
    expect(sim.messages.map((m) => m.meta?.title)).toEqual([
      "On the road · Concert Run",
      "Coming up: Dusty Boots Records",
    ])
    expect(sim.messages[0]?.meta).toMatchObject({ type: "alert", theme: "road-trip" })
    const [a, b] = sim.messages.map((m) => Date.parse(m.timestamp))
    expect(b!).toBeGreaterThan(a!)
  })

  it("opens a road-sign poll that never expires, and closes it with the studio's votes", () => {
    const { sim } = room()
    sim.depart()
    while (!sim.poll && sim.step());
    expect(sim.openPollSiteId()).toBe("record-store")
    expect(sim.poll).toMatchObject({
      question: "Dusty Boots Records in 2 miles: pull off?",
      closesAt: null,
      presentation: {
        theme: "road-trip",
        headline: "DUSTY BOOTS RECORDS",
        subjectId: "record-store",
      },
    })
    const pollId = sim.poll!.id

    sim.setVotes({ stop: 4, skip: 1 })
    while (sim.poll && sim.step());

    expect(sim.lastClosedPoll?.poll).toMatchObject({ id: pollId, status: "closed" })
    expect(sim.lastClosedPoll?.results).toMatchObject({
      totalVotes: 5,
      winners: [`${pollId}:stop`],
    })
    expect(sim.state.sites["record-store"]?.phase).toBe("stopping")
  })

  function parkAtRecordStore(map: TripMapInput) {
    const { sim } = room(map)
    sim.depart()
    while (!sim.poll && sim.step());
    sim.setVotes({ stop: 1, skip: 0 })
    for (let i = 0; i < 10 && sim.state.sites["record-store"]?.phase !== "parked"; i++) sim.step()
    return sim
  }

  it("posts the exit sign, then the narrative, then the shop's opening message", () => {
    const map = noGas()
    const site = mapSites(map).find((s) => s.id === "record-store")!
    site.beats = [
      ...(site.beats ?? []).filter((b) => b.at !== "arrival"),
      { at: "arrival", narrative: "The bell over the door jangles.", narrativeVariant: "site" },
    ]
    site.shop = { ...site.shop, openingMessage: "Crates are open. Dig in." }
    const sim = parkAtRecordStore(map)
    const exit = sim.messages.findIndex((m) => /Parked for \d+ min/.test(m.content))
    const narrative = sim.messages.findIndex((m) => m.content === "The bell over the door jangles.")
    const shop = sim.messages.findIndex((m) => m.content === "Crates are open. Dig in.")
    expect(exit).toBeGreaterThanOrEqual(0)
    expect(narrative).toBe(exit + 1)
    expect(sim.messages[narrative]?.meta).toMatchObject({ type: "site", icon: "📀" })
    expect(shop).toBe(narrative + 1)
    expect(sim.messages.some((m) => m.content.startsWith("Sells "))).toBe(false)
  })

  it("opens and closes real shop rounds through a shops handler", () => {
    const opened: OpenRoomShopRequest[] = []
    const closed: string[] = []
    const map = noGas()
    mapSites(map).find((s) => s.id === "record-store")!.shop = {
      buybackRate: 0.1,
      openingMessage: "Crates are open.",
    }
    let wall = T0
    const sim = new TripSimRoom(map, {
      roomId: "studio-room",
      clock: () => wall,
      shops: {
        open: (r) => opened.push(r),
        close: (id) => closed.push(id),
        setPriceScale: () => {},
      },
    })
    sim.depart()
    while (!sim.poll && sim.step()) wall += 1
    sim.setVotes({ stop: 1, skip: 0 })
    for (let i = 0; i < 10 && sim.state.sites["record-store"]?.phase !== "parked"; i++) sim.step()
    expect(opened).toEqual([
      expect.objectContaining({
        title: "Dusty Boots Records",
        physicalMedia: { library: { formats: ["LP", "45"] } },
        buybackRate: 0.1,
        openingMessage: "Crates are open.",
      }),
    ])
    expect(sim.openShopScopeId).toBe(opened[0]!.scopeId)
    // The real round posts the opening message; the sim doesn't add a stand-in.
    expect(sim.messages.some((m) => m.content === "Crates are open.")).toBe(false)

    sim.closeOpenShop()
    expect(closed).toEqual([opened[0]!.scopeId])
    expect(sim.openShopScopeId).toBeNull()
  })

  it("posts no shop line when the shop has no opening message", () => {
    const sim = parkAtRecordStore(noGas())
    expect(sim.messages.some((m) => m.meta?.title === "Dusty Boots Records")).toBe(false)
  })

  it("freezes the store on the wall clock so the room doesn't move the van", () => {
    const { sim, advanceWall } = room()
    sim.depart()
    sim.step()
    advanceWall(5_000)
    const trip = sim.storePayload().trip as TripStore
    expect(trip.van).toMatchObject({ anchorAt: T0 + 5_000, mph: 0 })
    expect(trip.van.anchorMile).toBeCloseTo(1, 5)
    expect(trip.fuel).toMatchObject({ anchorAt: T0 + 5_000, gallonsPerMile: 0 })
    expect(trip.vanSheet.cruisingMph).toBeGreaterThan(0)
    // Departed one sim minute ago.
    expect(trip.departedAt).toBe(T0 + 5_000 - MIN)
  })

  it("shifts live countdowns onto the wall clock", () => {
    const store = {
      van: { anchorAt: 0, anchorMile: 3, mph: 60 },
      fuel: { anchorAt: 0, anchorGallons: 5, gallonsPerMile: 0.1 },
      eta: { projectedArrivalAt: 2_000, targetArrivalAt: null },
      live: { kind: "parked", label: "Stand", siteId: "s", endsAt: 1_500, shopOpen: true },
      vanSheet: {
        parts: [],
        baseMph: 60,
        cruisingMph: 60,
        speedFactors: [],
        mpgFactors: [],
        queued: 0,
      },
      sites: [{ id: "s", mile: 3, state: "parked", visitedAt: 900 }],
    } as unknown as TripStore
    const frozen = freezeStoreForRoom(store, 1_000, 50_000)
    expect(frozen.live).toMatchObject({ endsAt: 50_500 })
    expect(frozen.eta.projectedArrivalAt).toBe(51_000)
    expect(frozen.sites[0]?.visitedAt).toBe(49_900)
  })

  it("bumps version on every change and keeps one runId", () => {
    const { sim } = room()
    const first = sim.snapshot()
    sim.depart()
    const second = sim.snapshot()
    expect(second.version).toBeGreaterThan(first.version)
    expect(second.runId).toBe(first.runId)
  })
})

describe("TripSimRoom key items and handouts (ADR 0230)", () => {
  it("toggles a key item as the host, posting its found narrative once", () => {
    const { sim } = room(SAMPLE_BRANCH_MAP)
    expect(sim.keyItems()).toEqual([
      { id: "trail-pass", name: "Trail Pass", icon: "🎟️", held: false },
    ])
    expect(sim.toggleKeyItem("trail-pass")).toBe(true)
    expect(sim.keyItems()[0]?.held).toBe(true)
    expect(sim.messages.at(-1)?.content).toMatch(/tears off a trail pass/)
    const store = sim.storePayload().trip as TripStore
    expect(store.vanSheet.keyItems?.map((k) => [k.id, k.givenBy])).toEqual([
      ["trail-pass", "The host"],
    ])
    expect(sim.toggleKeyItem("trail-pass")).toBe(true)
    expect(sim.keyItems()[0]?.held).toBe(false)
  })

  it("posts a give-item handout as a road sign naming the traveler", () => {
    const map = structuredClone(SAMPLE_BRANCH_MAP)
    mapSites(map)
      .find((s) => s.id === "welcome-center")!
      .beats!.push({
        at: "arrival",
        outcomes: [{ kind: "give-item", item: "road-trip:fix-a-flat", to: "random" }],
      })
    const { sim } = room(map)
    sim.depart()
    for (let i = 0; i < 50 && sim.state.sites["welcome-center"]?.phase !== "parked"; i++) sim.step()
    const userId = sim.sim.given[0]?.userId
    expect(userId).toBeDefined()
    expect(sim.messages.map((m) => m.meta?.title)).toContain(`${userId} got Fix-a-Flat`)
  })
})

describe("TripSimRoom checkpoints and one-vote stepping (ADR 0244)", () => {
  it("restores mile, log, votes, layer phase, and shop scope from a checkpoint", () => {
    const opened: OpenRoomShopRequest[] = []
    const closed: string[] = []
    let wall = T0
    const sim = new TripSimRoom(SAMPLE_BRANCH_MAP, {
      roomId: "studio-room",
      clock: () => (wall += 10),
      shops: {
        open: (req) => opened.push(req),
        close: (scopeId) => closed.push(scopeId),
        setPriceScale: () => {},
      },
    })
    sim.depart()
    // Step until the first poll opens
    for (let i = 0; i < 30 && !sim.openPollTarget(); i++) sim.step()
    const layerId = sim.layers()[0]!.id
    const saved = sim.capture()
    const savedMile = sim.mile()
    const savedLogLen = sim.log.length
    const savedPollSiteId = sim.openPollSiteId()
    const savedLayerUnlocked = sim.layers()[0]!.unlocked
    const savedShopScope = sim.openShopScopeId

    // Mutate: unlock layer, cast a vote, step forward until parked with a shop open
    sim.toggleLayer(layerId)
    expect(sim.layers()[0]!.unlocked).toBe(!savedLayerUnlocked)
    if (savedPollSiteId) sim.setVotes({ stop: 1, skip: 0 })
    for (let i = 0; i < 40 && !sim.openShopScopeId; i++) sim.step()
    const shopOpenedScope = sim.openShopScopeId
    expect(sim.log.length).toBeGreaterThan(savedLogLen)

    // Restore and verify everything rolls back and closes the opened shop
    sim.restore(saved)
    expect(sim.mile()).toBe(savedMile)
    expect(sim.log.length).toBe(savedLogLen)
    expect(sim.layers()[0]!.unlocked).toBe(savedLayerUnlocked)
    expect(sim.openShopScopeId).toBe(savedShopScope)
    if (savedPollSiteId) expect(sim.votesFor(savedPollSiteId)).toEqual({ stop: 0, skip: 0 })
    if (shopOpenedScope) expect(closed).toContain(shopOpenedScope)
  })

  it("pushes adjust-price onto the sandbox shop and restores the scale on rewind (ADR 0262)", () => {
    const scales: { scopeId: string; priceScale: number }[] = []
    const map = structuredClone(SAMPLE_BRANCH_MAP)
    const site = mapSites(map).find((s) => s.id === "gas-stop")!
    delete site.services
    site.parkMinutes = 5
    site.skipPoll = { default: "stop" }
    site.beats = [{ at: "arrival", outcomes: [{ kind: "adjust-price", percent: -25 }] }]
    let wall = T0
    const sim = new TripSimRoom(map, {
      roomId: "studio-room",
      clock: () => (wall += 10),
      shops: {
        open: () => {},
        close: () => {},
        setPriceScale: (scopeId, priceScale) => scales.push({ scopeId, priceScale }),
      },
    })
    sim.depart()
    const beforePark = sim.capture()
    for (let i = 0; i < 120 && sim.state.sites["gas-stop"]?.phase !== "parked"; i++) {
      if (sim.poll) sim.setVotes({ stop: 1, skip: 0 })
      if (!sim.step()) break
    }
    expect(sim.state.sites["gas-stop"]?.phase).toBe("parked")
    expect(sim.openShopScopeId).toBeTruthy()
    expect(sim.state.sites["gas-stop"]?.shopPriceScale).toBeCloseTo(0.75)
    expect(scales.at(-1)).toMatchObject({ priceScale: 0.75 })
    expect(sim.messages.some((m) => m.content === "25% off everything in the shop.")).toBe(true)

    // Same scope still open: restore before the stop pushes full price back.
    const afterPark = sim.capture()
    sim.restore(afterPark)
    expect(scales.at(-1)).toMatchObject({
      scopeId: sim.openShopScopeId,
      priceScale: 0.75,
    })

    sim.restore(beforePark)
    expect(sim.state.sites["gas-stop"]?.shopPriceScale).toBeUndefined()
  })

  it("closes an exit poll with tally [1, 0] when casting one vote then stepping", () => {
    const { sim } = room()
    sim.depart()
    for (let i = 0; i < 20 && !sim.openPollSiteId(); i++) sim.step()
    const siteId = sim.openPollSiteId()
    expect(siteId).toBeTruthy()
    sim.setVotes({ stop: 1, skip: 0 })
    sim.step()
    expect(sim.openPollSiteId()).toBeNull()
    expect(sim.lastClosedPoll?.results.totalVotes).toBe(1)
    const optionTallies = Object.values(sim.lastClosedPoll?.results.optionTallies ?? {})
    expect(optionTallies).toEqual([1, 0])
  })
})
