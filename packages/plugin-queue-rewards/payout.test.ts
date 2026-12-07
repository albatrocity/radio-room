import { describe, expect, test } from "vitest"
import { queuePayout } from "./payout"

describe("queuePayout", () => {
  test("first queue pays the full base even with decay", () => {
    expect(queuePayout(5, 1, 1)).toBe(5)
  })

  test("decay 0 always pays the base", () => {
    expect(queuePayout(5, 1, 0)).toBe(5)
    expect(queuePayout(5, 10, 0)).toBe(5)
    expect(queuePayout(5, 100, 0)).toBe(5)
  })

  test("second queue with decay 1 pays 3", () => {
    expect(queuePayout(5, 2, 1)).toBe(3)
  })

  test("sequence is non-increasing at base 5 decay 1", () => {
    const amounts = [1, 2, 10, 100].map((n) => queuePayout(5, n, 1))
    expect(amounts).toEqual([5, 3, 2, 1])
    for (let i = 1; i < amounts.length; i++) {
      expect(amounts[i]!).toBeLessThanOrEqual(amounts[i - 1]!)
    }
  })

  test("non-positive base or n returns 0", () => {
    expect(queuePayout(0, 1, 1)).toBe(0)
    expect(queuePayout(5, 0, 1)).toBe(0)
    expect(queuePayout(-1, 1, 1)).toBe(0)
  })
})
