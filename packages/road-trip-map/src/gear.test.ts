import { describe, expect, it } from "vitest"
import { BOOK_IDS } from "./books"
import { challengeCrawl, fittedPartFor, GEAR, gearVias, solvesOnUse, towTimeScale } from "./gear"
import { INCIDENT_PRESETS } from "./incidents"
import type { StoryChallengeOutcome } from "./schema"
import { storyChallengesOnBeats } from "./schema"
import { VAN_ITEM_IDS } from "./van"

function challengeOf(id: "traffic-jam" | "blown-tire"): StoryChallengeOutcome {
  return storyChallengesOnBeats(INCIDENT_PRESETS[id].beats)[0]!.challenge
}

const jam = challengeOf("traffic-jam")
const flat = challengeOf("blown-tire")

describe("gear (ADR 0295)", () => {
  it("the catalog says what each item does", () => {
    expect(GEAR.map((item) => [item.shortId, item.gear.kind])).toEqual([
      ["fix-a-flat", "use"],
      ["cb-radio", "use"],
      ["road-grip-tires", "fitted"],
      ["obnoxious-horn", "ease"],
      ["defensive-driving", "ease"],
      ["basics-of-automobile-mechanics", "repairs"],
      ["advanced-automobile-mechanics", "repairs"],
    ])
  })

  it("an item helps only a challenge that lists it", () => {
    expect(solvesOnUse(flat, "fix-a-flat")?.name).toBe("Fix-a-Flat")
    expect(solvesOnUse(flat, "cb-radio")).toBeUndefined()
    expect(solvesOnUse(jam, "obnoxious-horn")).toBeUndefined()
    expect(fittedPartFor(flat, ["turbocharger", "road-grip-tires"])?.shortId).toBe(
      "road-grip-tires",
    )
    expect(fittedPartFor(jam, ["road-grip-tires"])).toBeUndefined()
    expect(gearVias(jam)).toEqual(["cb-radio"])
  })

  it("the horn and Defensive Driving ease a jam; the better one wins and gets the credit", () => {
    expect(challengeCrawl(jam, { parts: [] })).toEqual({ factor: 0.4, durationScale: 1 })
    expect(challengeCrawl(jam, { parts: [VAN_ITEM_IDS.horn] })).toEqual({
      factor: 0.55,
      durationScale: 0.75,
    })
    const knowledge = { "defensive-driving": 1 }
    expect(challengeCrawl(jam, { parts: [], knowledge })).toEqual({
      factor: 0.5,
      durationScale: 1,
      credit: BOOK_IDS.defensiveDriving,
    })
    expect(challengeCrawl(jam, { parts: [VAN_ITEM_IDS.horn], knowledge })).toEqual({
      factor: 0.55,
      durationScale: 0.75,
    })
  })

  it("gear only ever helps: a light crawl keeps its own pace", () => {
    expect(challengeCrawl({ ...jam, pace: 0.8 }, { parts: [VAN_ITEM_IDS.horn] })).toMatchObject({
      factor: 0.8,
      durationScale: 0.75,
    })
  })

  it("mechanics books shorten a tow that lists them, by level", () => {
    const tow = { gear: [BOOK_IDS.basicMechanics, BOOK_IDS.advancedMechanics] }
    expect(towTimeScale(tow, undefined)).toEqual({ scale: 1 })
    expect(towTimeScale(tow, { mechanics: 1 })).toEqual({
      scale: 0.75,
      credit: BOOK_IDS.basicMechanics,
    })
    expect(towTimeScale(tow, { mechanics: 2 })).toEqual({
      scale: 0.5,
      credit: BOOK_IDS.advancedMechanics,
    })
    expect(towTimeScale({}, { mechanics: 2 })).toEqual({ scale: 1 })
  })
})
