import { describe, expect, it } from "vitest"
import { compareBeatAt } from "@repo/road-trip-map"
import { beatAtBetween, nextAppendedBeatAt } from "./StoryBeatList"

describe("beatAtBetween", () => {
  it("picks a timing that sorts between its neighbors", () => {
    const cases: [Parameters<typeof beatAtBetween>[0], Parameters<typeof beatAtBetween>[1], unknown][] = [
      ["arrival", "arrival", "arrival"],
      [2, 2, 2],
      ["arrival", 3, 1.5],
      [1, 4, 2.5],
      [1, 1.5, 1.25],
      [5, "departure", 6],
      ["arrival", "departure", "arrival"],
      ["departure", "departure", "departure"],
    ]
    for (const [before, after, expected] of cases) {
      const at = beatAtBetween(before, after)
      expect(at).toBe(expected)
      expect(compareBeatAt(before, at)).toBeLessThanOrEqual(0)
      expect(compareBeatAt(at, after)).toBeLessThanOrEqual(0)
    }
  })
})

describe("nextAppendedBeatAt", () => {
  it("follows the chronologically last beat", () => {
    expect(nextAppendedBeatAt([])).toBe("arrival")
    expect(nextAppendedBeatAt([{ at: "arrival" }])).toBe(1)
    expect(nextAppendedBeatAt([{ at: 2 }])).toBe(3)
    expect(nextAppendedBeatAt([{ at: 239.5 }])).toBe(240)
    expect(nextAppendedBeatAt([{ at: 240 }])).toBe(240)
    expect(nextAppendedBeatAt([{ at: "departure" }])).toBe("departure")
    expect(nextAppendedBeatAt([{ at: "departure" }], false)).toBe(1)
    // Display order: timed beat is last even when authored first.
    expect(nextAppendedBeatAt([{ at: 5 }, { at: "arrival" }])).toBe(6)
    expect(nextAppendedBeatAt([{ at: "departure" }, { at: 2 }])).toBe("departure")
  })
})
