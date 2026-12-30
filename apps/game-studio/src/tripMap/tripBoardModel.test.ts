import { mapSites, mapEvents,
  GENERIC_SITE_PRESETS,
  MAIN_ROUTE_ID,
  SAMPLE_BRANCH_MAP,
  SAMPLE_TRIP_MAP,
} from "@repo/road-trip-map"
import { describe, expect, it } from "vitest"
import { trackLayout } from "./branchesDraft"
import {
  boardEntriesForLane,
  gapInsertInfo,
  rejoinMileForRow,
  segmentHeightPx,
  siteSectionPresence,
} from "./tripBoardModel"
import {
  addBlankSite,
  addEventFromStarter,
  addSiteFromPreset,
} from "./tripMapDraft"

describe("tripBoardModel", () => {
  it("orders sites, mile-events, and forks by mile for a lane", () => {
    const entries = boardEntriesForLane(SAMPLE_BRANCH_MAP, MAIN_ROUTE_ID)
    expect(entries.length).toBeGreaterThan(0)
    for (let i = 1; i < entries.length; i++) {
      expect(entries[i]!.mile).toBeGreaterThanOrEqual(entries[i - 1]!.mile)
    }
    expect(entries.some((e) => e.kind === "fork")).toBe(true)
    expect(entries.some((e) => e.kind === "site")).toBe(true)
  })

  it("clamps segment height between 28 and 420 px", () => {
    expect(segmentHeightPx(0, 100)).toBe(28)
    expect(segmentHeightPx(1000, 100)).toBe(420)
    const short = segmentHeightPx(5, 100)
    const medium = segmentHeightPx(12, 100)
    const long = segmentHeightPx(25, 100)
    expect(short).toBeGreaterThan(28)
    expect(medium).toBeGreaterThan(short)
    expect(long).toBeGreaterThan(medium)
    expect(long).toBeLessThan(420)
  })

  it("computes rejoin mile for rejoining alt routes", () => {
    const { rows } = trackLayout(SAMPLE_BRANCH_MAP)
    const mainRow = rows.find((r) => r.route === MAIN_ROUTE_ID)!
    expect(rejoinMileForRow(rows, mainRow)).toBeNull()
    const altRow = rows.find((r) => r.route !== MAIN_ROUTE_ID && r.end && "route" in r.end)
    if (altRow) {
      expect(rejoinMileForRow(rows, altRow)).toBeTypeOf("number")
    }
  })

  it("computes midpoint placement and blocks sites when gap is too narrow", () => {
    const wide = gapInsertInfo(SAMPLE_TRIP_MAP, MAIN_ROUTE_ID, 10, 20)
    expect(wide.mile).toBe(15)
    expect(wide.canInsertSite).toBe(true)
    expect(wide.siteBlockedReason).toBeUndefined()

    const tightMap = {
      ...SAMPLE_TRIP_MAP,
      stops: [
        { kind: "site" as const, id: "a", name: "A", description: "A", icon: "📍", mile: 10 },
        { kind: "site" as const, id: "b", name: "B", description: "B", icon: "📍", mile: 10.1 },
      ],
    }
    const narrow = gapInsertInfo(tightMap, MAIN_ROUTE_ID, 10, 10.1)
    expect(narrow.mile).toBe(10.1)
    expect(narrow.canInsertSite).toBe(false)
    expect(narrow.siteBlockedReason).toContain("0.1")
  })

  it("tracks site section presence", () => {
    const bareSite = { kind: "site" as const, id: "s", name: "S", description: "D", icon: "📍", mile: 5 }
    expect(siteSectionPresence(bareSite)).toEqual({
      beats: false,
      lore: false,
      look: false,
      audio: false,
      shop: false,
      services: false,
    })
  })

  it("places new sites and events at explicit mile and route when given", () => {
    const altId = SAMPLE_BRANCH_MAP.routes![0]!.id
    const blankSite = addBlankSite(
      SAMPLE_BRANCH_MAP,
      { name: "Roadside Stand", slug: "roadside-stand" },
      { mile: 4.5, route: altId },
    )
    expect(blankSite.ok).toBe(true)
    if (blankSite.ok) {
      const added = mapSites(blankSite.draft).find((s) => s.id === "roadside-stand")
      expect(added?.mile).toBe(4.5)
      expect(added?.route).toBe(altId)
    }

    const nonDestPreset = GENERIC_SITE_PRESETS.find((p) => p.site.role !== "destination")!
    const presetSite = addSiteFromPreset(SAMPLE_BRANCH_MAP, nonDestPreset, {
      mile: 3.2,
      route: altId,
    })
    const addedPreset = mapSites(presetSite.draft).find((s) => s.id === presetSite.siteId)
    expect(addedPreset?.mile).toBe(3.2)
    expect(addedPreset?.route).toBe(altId)

    const blankEv = addEventFromStarter(SAMPLE_BRANCH_MAP, "story", { mile: 2.5, route: altId })
    const addedEv = mapEvents(blankEv.draft).find((e) => e.id === blankEv.eventId)
    expect(addedEv?.mile).toBe(2.5)
    expect(addedEv?.route).toBe(altId)

    const presetEv = addEventFromStarter(SAMPLE_BRANCH_MAP, "traffic-jam", {
      mile: 1.5,
      route: altId,
    })
    const addedPresetEv = mapEvents(presetEv.draft).find((e) => e.id === presetEv.eventId)
    expect(addedPresetEv?.mile).toBe(1.5)
    expect(addedPresetEv?.route).toBe(altId)
  })
})
