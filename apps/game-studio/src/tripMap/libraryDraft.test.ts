import { describe, expect, it } from "vitest"
import {
  isDestination,
  mapSites,
  parseTripMap,
  SAMPLE_BRANCH_MAP,
  SAMPLE_TRIP_MAP,
  TRIP_CHARACTERS_MAX,
  type LibrarySite,
  type TripMapInput,
} from "@repo/road-trip-map"
import { addCharacterFromLibrary, addSiteFromLibrary, describeAddedSite } from "./libraryDraft"
import { mapJson } from "./tripMapDraft"

const DINER: LibrarySite = {
  site: {
    name: "Moon Diner",
    icon: "🍳",
    description: "Eggs all day.",
    shop: { offers: [{ definitionId: "road-trip:fix-a-flat" }] },
  },
  characters: [
    { name: "Cook", icon: "👩‍🍳", isHome: true },
    { name: "Drifter", icon: "🧳", isHome: false },
  ],
  droppedOffers: 0,
}

function draftWith(characters: TripMapInput["characters"]): TripMapInput {
  return { ...structuredClone(SAMPLE_TRIP_MAP), characters }
}

const siteOf = (draft: TripMapInput, id: string) => mapSites(draft).find((s) => s.id === id)!

describe("addSiteFromLibrary (ADR 0296)", () => {
  it("copies the site and its people under new ids, and the map still parses", () => {
    const source = structuredClone(DINER)
    const draft = draftWith([{ id: "character", name: "Someone else" }])
    const next = addSiteFromLibrary(draft, source)
    expect(next.siteId).toBe("moon-diner")
    expect(next.added).toEqual(["Cook", "Drifter"])
    expect(next.draft.characters).toEqual([
      { id: "character", name: "Someone else" },
      { id: "character-2", name: "Cook", icon: "👩‍🍳", homeSiteId: "moon-diner" },
      { id: "character-3", name: "Drifter", icon: "🧳" },
    ])
    expect(isDestination(siteOf(next.draft, "moon-diner"))).toBe(false)
    const { issues } = parseTripMap(mapJson(next.draft))
    expect(issues.filter((i) => i.severity === "error")).toEqual([])
    expect(source).toEqual(DINER)
    expect(siteOf(next.draft, "moon-diner").shop).not.toBe(source.site.shop)
  })

  it("gives a second copy its own id without repeating its people", () => {
    const first = addSiteFromLibrary(draftWith(undefined), DINER)
    const second = addSiteFromLibrary(first.draft, DINER)
    expect(second.siteId).toBe("moon-diner-2")
    expect(second.added).toEqual([])
    expect(second.draft.characters).toEqual(first.draft.characters)
  })

  it("moves in someone of the same name only when they have no home", () => {
    const homeless = addSiteFromLibrary(draftWith([{ id: "chef", name: " cook " }]), DINER)
    expect(homeless.draft.characters![0]).toMatchObject({ id: "chef", homeSiteId: "moon-diner" })
    const housed = draftWith([{ id: "chef", name: "Cook", homeSiteId: "elsewhere" }])
    expect(addSiteFromLibrary(housed, DINER).draft.characters![0]!.homeSiteId).toBe("elsewhere")
  })

  it("lands at the placement", () => {
    const draft = structuredClone(SAMPLE_BRANCH_MAP)
    const route = draft.routes![0]!.id
    const layer = draft.layers![0]!.id
    const next = addSiteFromLibrary(draft, DINER, { mile: 1, route, layer })
    expect(siteOf(next.draft, next.siteId)).toMatchObject({ mile: 1, route, layer })
  })

  it("adds the site but skips people past the character limit", () => {
    const full = Array.from({ length: TRIP_CHARACTERS_MAX - 1 }, (_, i) => ({
      id: `c-${i}`,
      name: `Person ${i}`,
    }))
    const next = addSiteFromLibrary(draftWith(full), DINER)
    expect(next.added).toEqual(["Cook"])
    expect(next.skipped).toEqual(["Drifter"])
    expect(next.draft.characters).toHaveLength(TRIP_CHARACTERS_MAX)
    expect(describeAddedSite({ ...DINER, droppedOffers: 1 }, next)).toEqual({
      title: "Added Moon Diner with Cook",
      description:
        "1 trip-specific offer was left out. Not added, because a map holds 24 characters: Drifter.",
    })
  })
})

it("addCharacterFromLibrary assigns a new id", () => {
  const next = addCharacterFromLibrary(draftWith([{ id: "character", name: "A" }]), {
    name: "Bertie",
    icon: "🎧",
  })
  expect(next.draft.characters![1]).toEqual({ id: "character-2", name: "Bertie", icon: "🎧" })
})
