import { describe, expect, it } from "vitest"
import {
  deliveryBaseCost,
  eventCanHold,
  eventMotion,
  eventCostEstimate,
  eventFromPreset,
  fuelEvent,
  INCIDENT_PRESETS,
  nearestMechanicAhead,
  outcomeSteps,
  stepOutcomes,
  type StepContext,
} from "./incidents"
import { parseTripMap } from "./parseTripMap"
import { EVENT_STARTERS, eventFromStarter } from "./presets"
import { SAMPLE_BRANCH_MAP } from "./sampleBranchMap"
import { SAMPLE_TRIP_MAP } from "./sampleMap"
import type { IncidentId, TripEvent, TripMapInput } from "./schema"
import { mapEvents, mapSites, sortStops } from "./stops"

const parsed = parseTripMap(SAMPLE_TRIP_MAP)
if (!parsed.ok) throw new Error("sample map must parse")
const map = parsed.map

function presetSteps(id: IncidentId, ctx: StepContext) {
  return stepOutcomes(INCIDENT_PRESETS[id].beats).flatMap((o) => outcomeSteps(map, o, ctx))
}

/** The steps the built-in incidents have always run (ADR 0220), kept as the golden reference. */
describe("incident presets", () => {
  it("a blown tire charges for roadside service, then waits for the change", () => {
    expect(presetSteps("blown-tire", { mile: 1 })).toEqual([
      {
        kind: "fund",
        purpose: "roadside",
        baseCost: 40,
        provider: "roadside service",
        waivable: true,
      },
      { kind: "wait", label: "Changing the tire", ms: 90_000, status: "Fixing the flat" },
    ])
  })

  it("an engine failure tows to the nearest Mechanic ahead, else repairs on the shoulder", () => {
    expect(nearestMechanicAhead(map, 9)?.id).toBe("hanks-garage")
    expect(presetSteps("engine-failure", { mile: 9 })).toEqual([
      { kind: "fund", purpose: "tow", baseCost: 60, provider: "the tow truck", waivable: true },
      { kind: "wait", label: "Waiting for the tow truck", ms: 60_000 },
      { kind: "tow", label: "Towing to Hank's Garage", siteId: "hanks-garage" },
      {
        kind: "fund",
        purpose: "repair",
        baseCost: 100,
        provider: "Hank's Garage",
        waivable: false,
      },
      { kind: "wait", label: "Repairs at Hank's Garage", ms: 120_000 },
    ])
    expect(nearestMechanicAhead(map, 10.5)).toBeUndefined()
    expect(presetSteps("engine-failure", { mile: 10.5 })).toEqual([
      {
        kind: "fund",
        purpose: "repair",
        baseCost: 100,
        provider: "a mobile mechanic",
        waivable: false,
      },
      { kind: "wait", label: "Repairs on the shoulder", ms: 120_000 },
    ])
  })

  it("mechanics shortens every wait of an engine failure; the tow drive is untouched", () => {
    const waits = (knowledge?: StepContext["knowledge"]) =>
      presetSteps("engine-failure", { mile: 9, knowledge }).flatMap((s) =>
        s.kind === "wait" ? [s.ms] : [],
      )
    expect(waits()).toEqual([60_000, 120_000])
    expect(waits({ mechanics: 1 })).toEqual([45_000, 90_000])
    expect(waits({ mechanics: 2 })).toEqual([30_000, 60_000])
  })

  it("an empty tank gets a full delivery plus a fee", () => {
    expect(deliveryBaseCost(map)).toBe(30 + 150)
    expect(presetSteps("out-of-gas", { mile: 7 })).toEqual([
      {
        kind: "fund",
        purpose: "delivery",
        baseCost: 180,
        provider: "the fuel truck",
        waivable: false,
      },
      {
        kind: "wait",
        label: "Waiting for the fuel truck",
        ms: 120_000,
        status: "Refuelling",
        refills: true,
      },
    ])
  })

  it("stamps a preset with an id and a mile; fuel events get no mile", () => {
    expect(eventFromPreset("blown-tire", "flat-2", 4)).toMatchObject({
      kind: "event",
      id: "flat-2",
      presetId: "blown-tire",
      mile: 4,
      name: "Blown tire",
    })
    expect(eventFromPreset("out-of-gas", "dry", 4).mile).toBeUndefined()
  })

  it("an empty tank starts the map's fuel event, else the built-in Out of Gas", () => {
    expect(fuelEvent(map).id).toBe("out-of-gas")
    const custom = { ...eventFromPreset("out-of-gas", "dry"), name: "Bone dry" }
    expect(fuelEvent({ stops: [custom] }).name).toBe("Bone dry")
  })

  it("every starting point in the editor is a map that loads", () => {
    for (const starter of EVENT_STARTERS) {
      const input: TripMapInput = structuredClone(SAMPLE_TRIP_MAP)
      input.stops.push(eventFromStarter(starter, `new-${starter.id}`, 5))
      const result = parseTripMap(input)
      expect(result.issues, starter.id).toEqual([])
    }
  })
})

describe("steps", () => {
  const event = (outcomes: NonNullable<TripEvent["beats"]>[number]["outcomes"]): TripEvent => ({
    kind: "event",
    id: "x",
    name: "X",
    icon: "x",
    mile: 9,
    beats: [{ at: "arrival", outcomes }],
  })

  it("overrides change costs and waits", () => {
    const pricey = event([{ kind: "tow", towCost: 10, repairCost: 20, repairMinutes: 1 }])
    expect(eventCostEstimate(map, pricey, 9)).toEqual([
      { purpose: "tow", provider: "the tow truck", cost: 10, waivable: true },
      { purpose: "repair", provider: "Hank's Garage", cost: 20, waivable: false },
    ])
    expect(
      outcomeSteps(map, { kind: "refuel", fee: 0, pricePerGallon: 1, waitMinutes: 1 }, { mile: 3 }),
    ).toEqual([
      expect.objectContaining({ kind: "fund", baseCost: 15 }),
      expect.objectContaining({ kind: "wait", ms: 60_000, refills: true }),
    ])
  })

  it("only an event with something to hold for can hold the van", () => {
    expect(eventCanHold(event([]))).toBe(false)
    expect(eventCanHold({ ...event([]), parkMinutes: 2 })).toBe(true)
    expect(eventCanHold(event([{ kind: "wait", minutes: 1 }]))).toBe(true)
    expect(eventCanHold(event([{ kind: "challenge", id: "c", holdUntilMinutes: 1 }]))).toBe(true)
  })

  it("says a poll alone never stops the van", () => {
    const poll = {
      kind: "poll" as const,
      id: "p",
      question: "Go?",
      minutes: 1,
      default: "a",
      options: [
        { id: "a", label: "A" },
        { id: "b", label: "B" },
      ],
    }
    expect(eventMotion(event([]))).toBe("passes")
    expect(eventMotion(event([poll]))).toBe("polls")
    expect(eventMotion({ ...event([poll]), parkMinutes: 2 })).toBe("holds")
    expect(eventMotion(event([poll, { kind: "wait", minutes: 1 }]))).toBe("holds")
    expect(eventMotion(event([{ kind: "challenge", id: "c", pace: 0.5 }]))).toBe("crawls")
  })
})

describe("stops (ADR 0295)", () => {
  it("splits the list by kind and keeps each kind's order", () => {
    expect(mapSites(map).map((s) => s.id)).toEqual([
      "record-store",
      "gas-n-go",
      "farmers-market",
      "hanks-garage",
      "concert",
    ])
    expect(mapEvents(map).map((e) => e.id)).toEqual(["flat-at-9"])
    expect(mapSites(map)).toBe(mapSites(map))
  })

  it("sorts by road, then mile, with fuel events last in their own order", () => {
    const branch = structuredClone(SAMPLE_BRANCH_MAP)
    const shuffled = {
      routes: map.routes,
      stops: [
        eventFromPreset("out-of-gas", "gated"),
        eventFromPreset("out-of-gas", "always"),
        ...branch.stops.slice().reverse(),
      ] as TripEvent[],
    }
    const ids = sortStops(shuffled).map((s) => s.id)
    expect(ids).toEqual([...branch.stops.map((s) => s.id), "gated", "always"])
  })
})
