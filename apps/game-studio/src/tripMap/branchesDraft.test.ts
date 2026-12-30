import { describe, expect, it } from "vitest"
import { mapSites, mapEvents, beatOutcomes,
  parseTripMap,
  SAMPLE_BRANCH_MAP,
  SAMPLE_TRIP_MAP,
  type TripMapInput,
} from "@repo/road-trip-map"
import {
  addAltRoute,
  addCharacter,
  addKeyItem,
  addLayer,
  addTripMap,
  moveRouteEnd,
  moveRouteFork,
  removeAltRoute,
  removeCharacter,
  removeKeyItem,
  removeLayer,
  removeTripMap,
  scaleTripDrive,
  trackLayout,
  updateAltRoute,
  updateCharacter,
  updateKeyItem,
  updateLayer,
  updateTripMap,
} from "./branchesDraft"
import { mapJson, moveSite, offerCatalogFor, parseDraft, updateSite } from "./tripMapDraft"

function ok(draft: TripMapInput) {
  const parsed = parseTripMap(mapJson(draft))
  expect(parsed.issues.filter((i) => i.severity === "error")).toEqual([])
  return parsed
}

describe("trip map drafts (ADR 0227)", () => {
  it("adds a map a layer opts into and a site sells, and the draft parses with its offer", () => {
    let draft = structuredClone(SAMPLE_TRIP_MAP)
    const layer = addLayer(draft)
    draft = layer.draft
    const added = addTripMap(draft)
    draft = updateTripMap(added.draft, added.mapId, { name: "Back roads" })
    draft = updateLayer(draft, layer.layerId, { maps: [added.mapId] })
    draft = updateSite(draft, "gas-n-go", {
      shop: { offers: [{ definitionId: `road-trip:map-${added.mapId}` }] },
    })
    const parsed = parseDraft(draft, Date.now())
    expect(parsed.issues.filter((i) => i.severity === "error")).toEqual([])
    expect(offerCatalogFor(draft).map((o) => o.name)).toContain("Back roads")
  })

  it("removing a map drops it from layers and site shops", () => {
    const draft = removeTripMap(structuredClone(SAMPLE_BRANCH_MAP), "local")
    expect(draft.maps).toBeUndefined()
    expect(draft.layers![0]!.maps).toBeUndefined()
    expect(mapSites(draft).find((s) => s.id === "gas-stop")!.shop!.offers).toEqual([])
  })
})

describe("character drafts (ADR 0254)", () => {
  it("adds a character, assigns it as a beat speaker, and clears speaker on remove", () => {
    let draft = structuredClone(SAMPLE_TRIP_MAP)
    const added = addCharacter(draft)
    draft = updateCharacter(added.draft, added.characterId, {
      name: "Record Clerk",
      icon: "🎧",
      homeSiteId: "gas-n-go",
    })
    draft = updateSite(draft, "gas-n-go", {
      beats: [{ at: "arrival", narrative: "Hi.", speaker: added.characterId }],
    })
    expect(
      parseDraft(draft, Date.now()).issues.filter((issue) => issue.severity === "error"),
    ).toEqual([])
    draft = removeCharacter(draft, added.characterId)
    expect(draft.characters).toBeUndefined()
    const gas = mapSites(draft).find((site) => site.id === "gas-n-go")!
    expect(gas.beats?.[0]?.speaker).toBeUndefined()
    expect(gas.beats?.[0]?.narrative).toBe("Hi.")
  })

  it("clears a removed character from challenge results too", () => {
    const added = addCharacter(structuredClone(SAMPLE_TRIP_MAP))
    const draft = updateSite(added.draft, "gas-n-go", {
      beats: [
        {
          at: "arrival",
          outcomes: [
            {
              kind: "challenge",
              id: "papers",
              holdUntilMinutes: 1,
              resolutions: [{ kind: "answer", acceptedAnswers: ["glovebox"] }],
              onSolve: { narrative: "Drive safe.", speaker: added.characterId },
              onExpire: { narrative: "Move along.", speaker: added.characterId },
            },
          ],
        },
      ],
    })
    ok(draft)
    const removed = removeCharacter(draft, added.characterId)
    ok(removed)
    const gas = mapSites(removed).find((site) => site.id === "gas-n-go")!
    expect(gas.beats?.[0]?.outcomes?.[0]).toMatchObject({
      onSolve: { narrative: "Drive safe." },
      onExpire: { narrative: "Move along." },
    })
    expect(JSON.stringify(removed)).not.toContain(added.characterId)
  })
})

describe("key item drafts (ADR 0230)", () => {
  it("adds a key a site gives on departure and sells, and removing it drops both", () => {
    let draft = structuredClone(SAMPLE_TRIP_MAP)
    const added = addKeyItem(draft)
    draft = updateKeyItem(added.draft, added.keyId, {
      name: "Ticket stub",
      foundNarrative: "Tucked in the visor.",
    })
    expect(offerCatalogFor(draft).map((option) => option.name)).toContain("Ticket stub")
    draft = updateSite(draft, "gas-n-go", {
      beats: [{ at: "departure", outcomes: [{ kind: "give-key", key: added.keyId }] }],
      shop: { offers: [{ definitionId: `road-trip:key-${added.keyId}` }] },
    })
    expect(
      parseDraft(draft, Date.now()).issues.filter((issue) => issue.severity === "error"),
    ).toEqual([])
    draft = removeKeyItem(draft, added.keyId)
    expect(draft.keyItems).toBeUndefined()
    const gas = mapSites(draft).find((site) => site.id === "gas-n-go")!
    expect(gas.beats?.flatMap((b) => b.outcomes ?? [])).toEqual([])
    expect(gas.shop!.offers).toEqual([])
  })
})

describe("branch drafts (ADR 0222)", () => {
  it("stamps a shortcut and a layer, drags the handles, and round-trips through parseTripMap", () => {
    let draft = structuredClone(SAMPLE_TRIP_MAP)
    const route = addAltRoute(draft)
    draft = route.draft
    const layer = addLayer(draft)
    draft = layer.draft
    draft = moveRouteFork(draft, route.routeId, 2.04)
    draft = moveRouteEnd(draft, route.routeId, 9.96)
    draft = updateSite(draft, "record-store", { layer: layer.layerId, beats: undefined })
    draft = updateSite(draft, "gas-n-go", {
      beats: [{ at: "arrival", outcomes: [{ kind: "unlock", layer: layer.layerId }] }],
    })
    const shortcut = draft.routes!.find((r) => r.id === route.routeId)!
    expect(shortcut.from.mile).toBe(2)
    expect(shortcut.end).toEqual({ kind: "rejoin", mile: 10 })
    const parsed = ok(draft)
    expect(parsed.map?.routes?.[0]?.id).toBe(route.routeId)
  })

  it("clamps pins and handles to their own route", () => {
    let draft = structuredClone(SAMPLE_BRANCH_MAP)
    draft = moveSite(draft, "overlook", 40)
    expect(mapSites(draft).find((s) => s.id === "overlook")!.mile).toBe(4.9)
    draft = moveRouteFork(draft, "scenic-byway", 99)
    expect(draft.routes![0]!.from.mile).toBe(29.9)
  })

  it("keeps a route destination pinned to the route's end", () => {
    let draft = structuredClone(SAMPLE_BRANCH_MAP)
    draft = updateAltRoute(draft, "scenic-byway", { end: { kind: "destination" } })
    draft = updateSite(draft, "overlook", { role: "destination" })
    draft = updateAltRoute(draft, "scenic-byway", { driveMinutes: 7 })
    expect(mapSites(draft).find((s) => s.id === "overlook")!.mile).toBe(7)
  })

  it("removing a route drops its content and the outcomes that divert to it", () => {
    const draft = removeAltRoute(structuredClone(SAMPLE_BRANCH_MAP), "detour")
    expect(draft.routes?.map((r) => r.id)).toEqual(["scenic-byway"])
    const poll = beatOutcomes(mapEvents(draft).find((e) => e.id === "road-closed")!.beats).find(
      ({ outcome }) => outcome.kind === "poll",
    )!.outcome
    expect(poll.kind === "poll" && poll.options.flatMap((o) => o.outcomes ?? [])).toEqual([])
    ok(draft)
  })

  it("removing a layer keeps its stops on the road and drops its unlocks", () => {
    let draft = structuredClone(SAMPLE_BRANCH_MAP)
    draft = updateSite(draft, "gas-stop", {
      beats: [{ at: "departure", outcomes: [{ kind: "lock", layer: "local-tips" }] }],
    })
    draft = removeLayer(draft, "local-tips")
    // The sample's Ridge path layer (ADR 0230) stays.
    expect(draft.layers?.map((l) => l.id)).toEqual(["ridge"])
    expect(mapSites(draft).find((s) => s.id === "hidden-falls")!.layer).toBeUndefined()
    expect(
      mapSites(draft).find((s) => s.id === "welcome-center")!.beats?.flatMap((b) => b.outcomes ?? []),
    ).toEqual([])
    expect(
      mapSites(draft).find((s) => s.id === "gas-stop")!.beats?.flatMap((b) => b.outcomes ?? []),
    ).toEqual([])
    ok(draft)
  })

  it("lays routes out on one mile scale, each starting at its fork", () => {
    const { rows, scale } = trackLayout(structuredClone(SAMPLE_BRANCH_MAP))
    expect(rows.map((r) => [r.route, r.x, r.length])).toEqual([
      ["main", 0, 30],
      ["scenic-byway", 14, 5],
      ["detour", 24, 4],
    ])
    expect(scale).toBe(30)
  })
})

describe("scaleTripDrive", () => {
  it("doubles miles, routes, forks, and rejoins, keeping the destination at the end", () => {
    const result = scaleTripDrive(structuredClone(SAMPLE_BRANCH_MAP), 60)
    if (!result.ok) throw new Error(result.error)
    const { draft } = result
    expect(draft.route.driveMinutes).toBe(60)
    expect(mapSites(draft).map((s) => [s.id, s.mile])).toEqual([
      ["welcome-center", 6],
      ["hidden-falls", 16],
      ["gas-stop", 24],
      ["diner", 40],
      ["swimming-hole", 54],
      ["ridge-lookout", 57],
      ["arena", 60],
      ["overlook", 4],
    ])
    expect(mapEvents(draft).map((e) => [e.id, e.mile])).toEqual([
      ["busker", 20],
      ["road-closed", 46],
    ])
    expect(draft.routes!.map((r) => [r.id, r.driveMinutes, r.from.mile, r.end])).toEqual([
      ["scenic-byway", 10, 28, { kind: "rejoin", mile: 44 }],
      ["detour", 8, 48, { kind: "rejoin", mile: 52 }],
    ])
    ok(draft)
  })

  it("leaves fuel events, stop lengths, and event durations alone", () => {
    const source = structuredClone(SAMPLE_BRANCH_MAP)
    source.stops.find((s) => s.id === "diner")!.parkMinutes = 5
    source.stops.push(
      { kind: "event", id: "dry", name: "Out of gas", icon: "⛽", trigger: "fuel" },
      { kind: "event", id: "jam", name: "Jam", icon: "🚗", mile: 5, parkMinutes: 3 },
    )
    const result = scaleTripDrive(source, 45)
    if (!result.ok) throw new Error(result.error)
    const { draft } = result
    expect(mapEvents(draft).find((e) => e.id === "dry")!.mile).toBeUndefined()
    expect(mapEvents(draft).find((e) => e.id === "jam")).toMatchObject({
      mile: 7.5,
      parkMinutes: 3,
    })
    expect(mapSites(draft).find((s) => s.id === "diner")!.parkMinutes).toBe(5)
    expect(draft.tuning).toEqual(source.tuning)
  })

  it("refuses a drive time that would push an alternate past 24 hours", () => {
    const source = updateAltRoute(structuredClone(SAMPLE_BRANCH_MAP), "scenic-byway", {
      driveMinutes: 60,
    })
    const before = structuredClone(source)
    const result = scaleTripDrive(source, 24 * 60)
    expect(result).toEqual({ ok: false, error: "Scenic Byway would drive longer than 24 hours." })
    expect(source).toEqual(before)
    expect(scaleTripDrive(source, 0).ok).toBe(false)
  })
})
