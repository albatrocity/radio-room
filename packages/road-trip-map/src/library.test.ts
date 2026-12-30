import { describe, expect, it } from "vitest"
import { libraryFromMap } from "./library"
import { SAMPLE_TRIP_MAP } from "./sampleMap"
import { tripMapSchema, type TripMapInput } from "./schema"

type SiteInput = Extract<TripMapInput["stops"][number], { kind: "site" }>

function libraryOf(site: Partial<SiteInput>, patch: Partial<TripMapInput> = {}) {
  const diner: SiteInput = {
    kind: "site",
    id: "diner",
    name: "Diner",
    icon: "🍳",
    description: "Eggs all day.",
    mile: 10,
    ...site,
  }
  return libraryFromMap(
    tripMapSchema.parse({ ...structuredClone(SAMPLE_TRIP_MAP), stops: [diner], ...patch }),
  )
}

describe("libraryFromMap (ADR 0296)", () => {
  it("keeps the place and leaves its placement and story behind", () => {
    const place = {
      name: "Diner",
      icon: "🍳",
      description: "Eggs all day.",
      lore: "Open since 1961.",
      imageUrl: "https://cdn.example/diner.webp",
      model: { url: "https://cdn.example/diner.glb" },
      narrativeSounds: [{ trigger: "arrival" as const, url: "https://cdn.example/bell.mp3" }],
      services: { gas: { pricePerGallon: 5 } },
      shop: { title: "Counter", offers: [{ definitionId: "item-shops:coffee" }] },
    }
    const { sites } = libraryOf({
      ...place,
      presetId: "gas-station",
      route: "scenic",
      layer: "secret",
      role: "destination",
      mandatory: true,
      secret: true,
      revealMiles: 3,
      skipPoll: { mystery: true },
      parkMinutes: 9,
      parkedStatus: "Eating",
      beats: [{ at: "arrival", narrative: "The bell rings." }],
    })
    expect(sites).toEqual([{ site: place, characters: [], droppedOffers: 0 }])
  })

  it("brings residents and speakers with no home, but not visitors from another site", () => {
    const { sites, characters } = libraryOf(
      {
        beats: [
          { at: "arrival", speaker: "drifter", narrative: "Hi." },
          { at: 1, speaker: "visitor", narrative: "Just passing." },
          {
            at: 2,
            outcomes: [
              {
                kind: "challenge",
                id: "quiz",
                onSolve: { speaker: "judge", narrative: "Correct." },
                onExpire: { speaker: "timer", narrative: "Time." },
              },
            ],
          },
        ],
      },
      {
        characters: [
          { id: "cook", name: "Cook", homeSiteId: "diner" },
          { id: "drifter", name: "Drifter" },
          { id: "visitor", name: "Visitor", homeSiteId: "elsewhere" },
          { id: "judge", name: "Judge" },
          { id: "timer", name: "Timer" },
          { id: "stranger", name: "Stranger" },
        ],
      },
    )
    expect(sites[0]!.characters.map((c) => [c.name, c.isHome])).toEqual([
      ["Cook", true],
      ["Drifter", false],
      ["Judge", false],
      ["Timer", false],
    ])
    expect(characters).toHaveLength(6)
    expect(characters[0]).toEqual({ name: "Cook", icon: "🗣️" })
  })

  it("drops offers that depend on the source trip, and counts them", () => {
    const { sites } = libraryOf({
      shop: {
        sample: { count: 4 },
        offers: [
          { definitionId: "item-shops:coffee" },
          { definitionId: "road-trip:fix-a-flat", basePrice: 5 },
          { definitionId: "road-trip:key-ticket" },
          { definitionId: "road-trip:map-local" },
          { definitionId: "item-shops:pie", when: { has: "ticket" } },
        ],
      },
    })
    expect(sites[0]!.droppedOffers).toBe(3)
    expect(sites[0]!.site.shop).toEqual({
      sample: { count: 2, weights: "rarity" },
      offers: [
        { definitionId: "item-shops:coffee" },
        { definitionId: "road-trip:fix-a-flat", basePrice: 5 },
      ],
    })
  })

  it("drops a shop left with nothing to sell, but keeps it beside a record bin", () => {
    const shop = {
      title: "Counter",
      sample: { count: 1 },
      offers: [{ definitionId: "road-trip:map-local" }],
    }
    expect(libraryOf({ shop }).sites[0]!.site).not.toHaveProperty("shop")
    const withBin = libraryOf({ shop, services: { physicalMedia: { library: {} } } })
    expect(withBin.sites[0]!.site.shop).toEqual({ title: "Counter" })
  })
})
