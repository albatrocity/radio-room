import { describe, expect, it } from "vitest"
import { lintTripMap } from "./lint"
import { SAMPLE_BRANCH_MAP } from "./sampleBranchMap"
import { TRIP_CHARACTERS_MAX, tripMapSchema, type TripMapInput } from "./schema"
import { mapSites } from "./stops"

function withCharacters(patch: Partial<TripMapInput> = {}): TripMapInput {
  const input = structuredClone(SAMPLE_BRANCH_MAP)
  return { ...input, ...patch }
}

describe("trip characters (ADR 0254)", () => {
  it("parses a character roster with optional portrait and home site", () => {
    const map = tripMapSchema.parse(
      withCharacters({
        characters: [
          {
            id: "clerk",
            name: "Record Clerk",
            icon: "🎧",
            imageUrl: "https://cdn.example/clerk.png",
            homeSiteId: "diner",
          },
        ],
      }),
    )
    expect(map.characters).toEqual([
      {
        id: "clerk",
        name: "Record Clerk",
        icon: "🎧",
        imageUrl: "https://cdn.example/clerk.png",
        homeSiteId: "diner",
      },
    ])
  })

  it("defaults the character icon", () => {
    const map = tripMapSchema.parse(
      withCharacters({ characters: [{ id: "clerk", name: "Clerk" }] }),
    )
    expect(map.characters?.[0]?.icon).toBe("🗣️")
  })

  it("errors on duplicate character ids", () => {
    const map = tripMapSchema.parse(
      withCharacters({
        characters: [
          { id: "clerk", name: "One" },
          { id: "clerk", name: "Two" },
        ],
      }),
    )
    const issue = lintTripMap(map).find((i) => i.code === "duplicate-character-id")
    expect(issue).toMatchObject({ severity: "error", path: "characters.1.id" })
  })

  it("errors on an unknown home site", () => {
    const map = tripMapSchema.parse(
      withCharacters({
        characters: [{ id: "clerk", name: "Clerk", homeSiteId: "nowhere" }],
      }),
    )
    const issue = lintTripMap(map).find((i) => i.code === "unknown-character-home")
    expect(issue).toMatchObject({ severity: "error", path: "characters.0.homeSiteId" })
  })

  it("errors on an unknown beat speaker", () => {
    const input = withCharacters({
      characters: [{ id: "clerk", name: "Clerk" }],
    })
    const diner = mapSites(input).find((s) => s.id === "diner")!
    diner.beats = [{ at: "arrival", narrative: "Hi.", speaker: "ghost" }]
    const map = tripMapSchema.parse(input)
    const issue = lintTripMap(map).find((i) => i.code === "unknown-speaker")
    expect(issue).toMatchObject({
      severity: "error",
      path: expect.stringMatching(/\.beats\.\d+\.speaker$/),
    })
  })

  it("accepts 24 characters and rejects 25 (ADR 0265)", () => {
    const characters = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ id: `c${i}`, name: `C${i}` }))
    expect(TRIP_CHARACTERS_MAX).toBe(24)
    expect(tripMapSchema.safeParse(withCharacters({ characters: characters(24) })).success).toBe(
      true,
    )
    expect(tripMapSchema.safeParse(withCharacters({ characters: characters(25) })).success).toBe(
      false,
    )
  })

  it("accepts a known speaker on a site beat", () => {
    const input = withCharacters({
      characters: [{ id: "clerk", name: "Clerk" }],
    })
    const diner = mapSites(input).find((s) => s.id === "diner")!
    diner.beats = [{ at: "arrival", narrative: "Hi.", speaker: "clerk" }]
    expect(
      lintTripMap(tripMapSchema.parse(input)).filter((i) => i.code === "unknown-speaker"),
    ).toEqual([])
  })
})
