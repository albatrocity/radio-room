import {
  GENERIC_SITE_PRESETS,
  MAIN_ROUTE_ID,
  SAMPLE_BRANCH_MAP,
  SAMPLE_TRIP_MAP,
} from "@repo/road-trip-map"
import { describe, expect, it } from "vitest"
import { trackLayout } from "./branchesDraft"
import {
  boardEntriesForLane,
  eventSectionPresence,
  gapInsertInfo,
  rejoinMileForRow,
  segmentHeightPx,
  siteSectionPresence,
} from "./tripBoardModel"
import {
  addBlankEvent,
  addBlankSite,
  addEventFromPreset,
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
      sites: [
        { id: "a", name: "A", description: "A", icon: "📍", mile: 10 },
        { id: "b", name: "B", description: "B", icon: "📍", mile: 10.1 },
      ],
    }
    const narrow = gapInsertInfo(tightMap, MAIN_ROUTE_ID, 10, 10.1)
    expect(narrow.mile).toBe(10.1)
    expect(narrow.canInsertSite).toBe(false)
    expect(narrow.siteBlockedReason).toContain("0.1")
  })

  it("tracks site and event section presence", () => {
    const bareSite = { id: "s", name: "S", description: "D", icon: "📍", mile: 5 }
    expect(siteSectionPresence(bareSite)).toEqual({
      arrivalNarrative: false,
      departureNarrative: false,
      onVisit: false,
      onDepart: false,
      lore: false,
      look: false,
      audio: false,
      shop: false,
      services: false,
    })

    const bareEvent = { id: "e", name: "E", icon: "⚠️", mile: 5, narrative: "Hi" }
    expect(eventSectionPresence(bareEvent)).toEqual({
      effect: false,
      resolution: false,
      beats: false,
      outcomes: false,
      clearedNarrative: false,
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
      const added = blankSite.draft.sites.find((s) => s.id === "roadside-stand")
      expect(added?.mile).toBe(4.5)
      expect(added?.route).toBe(altId)
    }

    const nonDestPreset = GENERIC_SITE_PRESETS.find((p) => p.site.role !== "destination")!
    const presetSite = addSiteFromPreset(SAMPLE_BRANCH_MAP, nonDestPreset, {
      mile: 3.2,
      route: altId,
    })
    const addedPreset = presetSite.draft.sites.find((s) => s.id === presetSite.siteId)
    expect(addedPreset?.mile).toBe(3.2)
    expect(addedPreset?.route).toBe(altId)

    const blankEv = addBlankEvent(SAMPLE_BRANCH_MAP, { mile: 2.5, route: altId })
    const addedEv = blankEv.draft.events?.find((e) => e.id === blankEv.eventId)
    expect(addedEv?.mile).toBe(2.5)
    expect(addedEv?.route).toBe(altId)

    const presetEv = addEventFromPreset(SAMPLE_BRANCH_MAP, "traffic-jam", {
      mile: 1.5,
      route: altId,
    })
    const addedPresetEv = presetEv.draft.events?.find((e) => e.id === presetEv.eventId)
    expect(addedPresetEv?.mile).toBe(1.5)
    expect(addedPresetEv?.route).toBe(altId)
  })
})
