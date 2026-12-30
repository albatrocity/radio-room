import { describe, expect, it } from "vitest"
import { BOOK_IDS, bookAt, bookCreditLine, joinNames, readOutcome, tripBook } from "./books"

describe("readOutcome", () => {
  it("learns the next level, knows a lower one, and skips nothing", () => {
    expect(readOutcome(0, 1)).toBe("learn")
    expect(readOutcome(1, 2)).toBe("learn")
    expect(readOutcome(1, 1)).toBe("known")
    expect(readOutcome(2, 1)).toBe("known")
    expect(readOutcome(0, 2)).toBe("over-head")
  })
})

describe("book catalog", () => {
  it("levels the mechanics series", () => {
    expect(bookAt("mechanics", 1)?.shortId).toBe(BOOK_IDS.basicMechanics)
    expect(bookAt("mechanics", 2)?.shortId).toBe(BOOK_IDS.advancedMechanics)
    expect(tripBook(BOOK_IDS.advancedMechanics)?.rarity).toBe("rare")
  })

  it("credits readers by name", () => {
    expect(joinNames(["Doug"])).toBe("Doug")
    expect(joinNames(["Doug", "Sam"])).toBe("Doug and Sam")
    expect(joinNames(["Doug", "Sam", "Lee"])).toBe("Doug, Sam, and Lee")
    expect(bookCreditLine(tripBook(BOOK_IDS.basicMechanics)!, ["Doug"])).toBe(
      "Doug read The Basics of Automobile Mechanics, so this takes 25% less time.",
    )
    expect(bookCreditLine(tripBook(BOOK_IDS.defensiveDriving)!, ["Doug", "Sam"])).toBe(
      "Doug and Sam read Defensive Driving, so the jam isn't quite so slow.",
    )
  })
})
