import { describe, expect, it, vi } from "vitest"
import type { TripStore, TripStoreSite } from "@repo/road-trip-map"
import {
  formatDriveCountdown,
  junctionLabel,
  junctionPin,
  refillingGallons,
  routeLabel,
  siteStateLabel,
  stripContext,
  stripReadout,
  stripWindow,
  tripLog,
  vanAlerts,
  vanPhase,
} from "./tripView"

vi.mock("../../../../hooks/useActors", () => ({ useNow: () => 0 }))
vi.mock("../../context", () => ({ usePluginComponentContext: () => ({ store: {} }) }))

const NOW = 1_000_000

function trip(overrides: Partial<TripStore> = {}): TripStore {
  return {
    status: "driving",
    tripId: "t1",
    mapTitle: "Coast Run",
    routeMiles: 100,
    sites: [],
    van: { anchorAt: NOW, anchorMile: 0, mph: 60 },
    fuel: {
      anchorAt: NOW,
      anchorGallons: 10,
      gallonsPerMile: 0.05,
      drivingGallonsPerMile: 0.05,
      tank: 10,
      lowPct: 0.2,
    },
    funds: { mode: "automatic" },
    costScale: 1,
    eta: { projectedArrivalAt: null, targetArrivalAt: null },
    vanSheet: { parts: [], baseMph: 60, cruisingMph: 60, speedFactors: [], mpgFactors: [], queued: 0 },
    visitedCount: 0,
    siteCount: 1,
    ...overrides,
  }
}

const diner = (state: TripStoreSite["state"] = "ahead"): TripStoreSite => ({
  id: "diner",
  mile: 10,
  state,
  name: "Diner",
  icon: "🍔",
})

describe("formatDriveCountdown", () => {
  it("shows seconds under an hour", () => {
    expect(formatDriveCountdown(12 * 60_000 + 7_000)).toBe("12:07")
  })

  it("rounds up so it never reads 0:00 early", () => {
    expect(formatDriveCountdown(400)).toBe("0:01")
    expect(formatDriveCountdown(-5)).toBe("0:00")
  })

  it("rolls over to hours", () => {
    expect(formatDriveCountdown(3 * 3_600_000 + 5_000)).toBe("3:00:05")
    expect(formatDriveCountdown(3_600_000 + 61_000)).toBe("1:01:01")
  })
})

describe("vanPhase", () => {
  it("reads trip status first", () => {
    expect(vanPhase(trip({ status: "loaded" }), 0)).toBe("ready")
    expect(vanPhase(trip({ status: "late" }), 0)).toBe("arrived")
    expect(vanPhase(trip({ status: "stranded" }), 0)).toBe("ended")
  })

  it("is exiting only when the next site is stopping", () => {
    expect(vanPhase(trip({ sites: [diner("polling")] }), 0)).toBe("cruising")
    expect(vanPhase(trip({ sites: [diner("stopping")] }), 0)).toBe("exiting")
  })

  it("is parked while live parked, held when otherwise stopped", () => {
    const parked = trip({
      van: { anchorAt: NOW, anchorMile: 10, mph: 0 },
      live: { kind: "parked", label: "Diner", siteId: "diner", endsAt: NOW + 90_000, shopOpen: false },
    })
    expect(vanPhase(parked, 10)).toBe("parked")
    expect(vanPhase(trip({ van: { anchorAt: NOW, anchorMile: 0, mph: 0 } }), 0)).toBe("held")
  })
})

describe("stripReadout", () => {
  it("shows the next site and a ticking countdown while cruising", () => {
    expect(stripReadout(trip({ sites: [diner()] }), 0, NOW)).toEqual({
      status: "Cruising",
      destination: "Diner",
      countdown: "10:00",
    })
  })

  it("shows the speed instead of an unrevealed destination", () => {
    const readout = stripReadout(trip({ sites: [{ id: "x", mile: 5, state: "unrevealed" }] }), 0, NOW)
    expect(readout).toEqual({ status: "Cruising", destination: "60 mph" })
  })

  it("shows the speed when no site is ahead", () => {
    expect(stripReadout(trip({ sites: [] }), 0, NOW)).toEqual({
      status: "Cruising",
      destination: "60 mph",
    })
  })

  it("counts down the stop while parked", () => {
    const parked = trip({
      van: { anchorAt: NOW, anchorMile: 10, mph: 0 },
      live: { kind: "parked", label: "Diner", siteId: "diner", endsAt: NOW + 90_000, shopOpen: true },
    })
    expect(stripReadout(parked, 10, NOW)).toEqual({
      status: "Parked",
      destination: "Diner · shop open",
      countdown: "1:30",
    })
  })

  it("uses a site's parked status instead of Parked", () => {
    const parked = trip({
      van: { anchorAt: NOW, anchorMile: 10, mph: 0 },
      live: {
        kind: "parked",
        label: "Moon Crater",
        siteId: "crater",
        endsAt: NOW + 90_000,
        shopOpen: false,
        status: "Investigating",
      },
    })
    expect(stripReadout(parked, 10, NOW).status).toBe("Investigating")
    expect(stripContext(parked, 10, NOW)).toBe("Investigating · Moon Crater · back on the road in 1:30")
  })

  it("labels a parked site with its status, and Visited once the van has left", () => {
    const parked = diner("parked")
    parked.parkedStatus = "Investigating"
    expect(siteStateLabel(parked)).toBe("Investigating")
    expect(siteStateLabel({ ...parked, state: "visited", parkedStatus: undefined })).toBe("Visited")
  })

  it("keeps the incident headline even while the van rolls", () => {
    const towing = trip({
      live: {
        kind: "incident",
        label: "",
        incident: "engine-failure",
        name: "Engine failure",
        icon: "🔧",
      },
    })
    expect(stripReadout(towing, 0, NOW, "cruising")).toEqual({
      status: "🔧 Engine failure",
      destination: "60 mph",
    })
  })

  it("shows the speed through a slowdown, and the fix only once stopped", () => {
    const live = {
      kind: "incident" as const,
      label: "",
      incident: "traffic-jam",
      name: "Traffic jam",
      icon: "🚗",
      resolvesWith: ["road-trip:cb-radio"],
    }
    const crawling = trip({ live, van: { anchorAt: NOW, anchorMile: 0, mph: 12 } })
    expect(stripReadout(crawling, 0, NOW).destination).toBe("12 mph")
    const stopped = trip({ live, van: { anchorAt: NOW, anchorMile: 0, mph: 0 } })
    expect(stripReadout(stopped, 0, NOW).destination).toBe("CB Radio?")
  })

  it("puts a wait headline beside the countdown and keeps the event name", () => {
    const fixing = trip({
      van: { anchorAt: NOW, anchorMile: 9, mph: 0 },
      live: {
        kind: "incident",
        label: "",
        incident: "flat-at-9",
        name: "Fixing the flat",
        eventName: "Blown tire",
        icon: "🛞",
        endsAt: NOW + 90_000,
      },
    })
    expect(stripReadout(fixing, 9, NOW)).toEqual({
      status: "🛞 Blown tire",
      destination: "Fixing the flat",
      countdown: "1:30",
    })
    expect(stripContext(fixing, 9, NOW)).toBe("🛞 Blown tire · Fixing the flat · 1:30")
  })

  it("reads a custom event's name and icon from the store", () => {
    const fog = trip({
      live: { kind: "incident", label: "", incident: "fog-bank", name: "Fog bank", icon: "🌫️" },
      van: { anchorAt: NOW, anchorMile: 0, mph: 30 },
    })
    expect(stripReadout(fog, 0, NOW).status).toBe("🌫️ Fog bank")
  })
})

describe("event challenges (ADR 0295)", () => {
  const pulledOver = {
    kind: "incident" as const,
    label: "",
    incident: "pulled-over",
    name: "License and registration?",
    eventName: "Pulled over",
    icon: "🚓",
  }

  it("reads as stopped, never parked, with what the room is asked for", () => {
    const stopped = trip({
      van: { anchorAt: NOW, anchorMile: 2, mph: 0 },
      live: { ...pulledOver, endsAt: NOW + 90_000 },
    })
    expect(vanPhase(stopped, 2)).toBe("held")
    expect(stripReadout(stopped, 2, NOW)).toEqual({
      status: "🚓 Pulled over",
      destination: "License and registration?",
      countdown: "1:30",
    })
  })

  it("keeps cruising while the van crawls", () => {
    const crawling = trip({
      van: { anchorAt: NOW, anchorMile: 2, mph: 24 },
      live: { ...pulledOver, moving: true },
    })
    expect(vanPhase(crawling, 2)).toBe("cruising")
    expect(stripReadout(crawling, 2, NOW).destination).toBe("24 mph")
  })
})

describe("tripLog", () => {
  it("slots van events between sites by mile, after a site at the same mile", () => {
    const sites: TripStoreSite[] = [
      { id: "a", mile: 2, state: "visited" },
      { id: "b", mile: 5, state: "ahead" },
    ]
    const events = [
      { at: NOW, mile: 0, text: "turbo" },
      { at: NOW, mile: 2, text: "jam" },
      { at: NOW, mile: 3, text: "cleared" },
    ]
    const order = tripLog(trip({ sites, events })).map((row) =>
      row.kind === "site" ? row.site.id : row.kind === "event" ? row.event.text : row.junction.routeId,
    )
    expect(order).toEqual(["turbo", "a", "jam", "cleared", "b"])
  })

  it("slots voted forks in by mile, ahead of a site at the same mile", () => {
    const sites: TripStoreSite[] = [
      { id: "a", mile: 2, state: "visited" },
      { id: "b", mile: 5, state: "ahead" },
    ]
    const junctions = [
      { routeId: "late", mile: 9, state: "polling" as const },
      { routeId: "byway", mile: 5, state: "take" as const, name: "Scenic Byway" },
    ]
    const order = tripLog(trip({ sites, junctions })).map((row) =>
      row.kind === "site" ? row.site.id : row.kind === "event" ? row.event.text : row.junction.routeId,
    )
    expect(order).toEqual(["a", "byway", "b", "late"])
  })
})

describe("forks and routes (ADR 0222)", () => {
  it("names the alternate route the van is on", () => {
    expect(routeLabel(trip())).toBeNull()
    expect(routeLabel(trip({ route: { id: "byway", name: "Scenic Byway", icon: "🌲" } }))).toBe(
      "🌲 Scenic Byway",
    )
  })

  it("labels forks, keeping a mystery fork nameless", () => {
    expect(junctionLabel({ routeId: "x", mile: 5, state: "polling", name: "Scenic Byway" })).toBe(
      "Scenic Byway · Voting",
    )
    expect(junctionLabel({ routeId: "x", mile: 5, state: "polling" })).toBe("A turn-off · Voting")
    expect(junctionPin({ routeId: "x", mile: 5, state: "polling" })).toBe("❓")
    expect(junctionLabel({ routeId: "x", mile: 5, state: "take", name: "Scenic Byway" })).toBe(
      "Taking Scenic Byway",
    )
  })

  it("puts an open fork vote in the strip context when it comes before the next site", () => {
    const sites: TripStoreSite[] = [{ id: "far", mile: 50, state: "ahead", name: "Far" }]
    const voting = trip({
      sites,
      junctions: [{ routeId: "byway", mile: 10, state: "polling", name: "Scenic Byway" }],
    })
    expect(stripContext(voting, 0, NOW)).toBe("Fork ahead: Scenic Byway · 10:00")
    const decided = trip({
      sites,
      junctions: [{ routeId: "byway", mile: 10, state: "stay", name: "Scenic Byway" }],
    })
    expect(stripContext(decided, 0, NOW)).toBe("Next: Far · 50:00")
  })
})

describe("refillingGallons", () => {
  const refilling = trip()
  refilling.fuel.refill = { fromGallons: 2, startedAt: NOW, endsAt: NOW + 20_000 }

  it("climbs to a full tank across the window before the tank fills", () => {
    expect(refillingGallons(refilling, 2, NOW)).toBe(2)
    expect(refillingGallons(refilling, 2, NOW + 10_000)).toBe(6)
    expect(refillingGallons(refilling, 2, NOW + 30_000)).toBe(10)
  })

  it("climbs no higher than the real level after an instant fill", () => {
    expect(refillingGallons(refilling, 9.5, NOW + 10_000)).toBe(6)
    expect(refillingGallons(refilling, 9.5, NOW + 20_000)).toBe(9.5)
  })

  it("shows the real level with no refill in view", () => {
    expect(refillingGallons(trip(), 3, NOW)).toBe(3)
  })
})

describe("vanAlerts", () => {
  it("marks a low tank and a flat", () => {
    const low = trip({
      fuel: {
        anchorAt: NOW,
        anchorGallons: 1,
        gallonsPerMile: 0.05,
        drivingGallonsPerMile: 0.05,
        tank: 10,
        lowPct: 0.2,
      },
    })
    expect(vanAlerts(low, 1)).toEqual([
      { id: "fuel", label: "Low gas", glyph: "⛽", tone: "warning" },
    ])

    const flat = trip({
      live: {
        kind: "incident",
        label: "",
        incident: "blown-tire",
        name: "Blown tire",
        icon: "🛞",
      },
    })
    expect(vanAlerts(flat, 8)).toEqual([
      { id: "incident", label: "Blown tire", glyph: "🛞", tone: "danger" },
    ])
  })

  it("lets an out-of-gas incident stand in for the fuel mark", () => {
    const dry = trip({
      live: {
        kind: "incident",
        label: "",
        incident: "out-of-gas",
        name: "Out of gas",
        icon: "⛽",
      },
    })
    expect(vanAlerts(dry, 0).map((alert) => alert.id)).toEqual(["incident"])
  })
})

describe("stripWindow", () => {
  it("uses a refuel's published start", () => {
    const refilling = trip({
      fuel: {
        anchorAt: NOW,
        anchorGallons: 2,
        gallonsPerMile: 0,
        drivingGallonsPerMile: 0.05,
        tank: 10,
        lowPct: 0.2,
        refill: { fromGallons: 2, startedAt: NOW, endsAt: NOW + 20_000 },
      },
    })
    expect(stripWindow(refilling, NOW + 1_000)).toMatchObject({
      startAt: NOW,
      endAt: NOW + 20_000,
    })
  })

  it("keeps a parked stop's end and leaves the start for the client to latch", () => {
    const parked = trip({
      live: {
        kind: "parked",
        label: "Diner",
        siteId: "diner",
        endsAt: NOW + 60_000,
        shopOpen: true,
      },
    })
    const window = stripWindow(parked, NOW)
    expect(window?.endAt).toBe(NOW + 60_000)
    expect(window?.startAt).toBeUndefined()
  })

  it("ignores a drive with no hold", () => {
    expect(stripWindow(trip(), NOW)).toBeNull()
  })
})

describe("stripContext", () => {
  it("uses the ticking countdown in the Next sentence", () => {
    expect(stripContext(trip({ sites: [diner()] }), 0, NOW + 0)).toBe("Next: Diner · 10:00")
  })

  it("keeps the fix in the one-line incident sentence", () => {
    const live = {
      kind: "incident" as const,
      label: "",
      incident: "traffic-jam",
      name: "Traffic jam",
      icon: "🚗",
      resolvesWith: ["road-trip:cb-radio"],
    }
    expect(stripContext(trip({ live, van: { anchorAt: NOW, anchorMile: 0, mph: 12 } }), 0, NOW)).toBe(
      "🚗 Traffic jam · CB Radio?",
    )
  })
})
