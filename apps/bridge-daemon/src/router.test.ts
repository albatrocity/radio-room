import { describe, expect, it } from "vitest"
import { isFinished } from "./router"

describe("isFinished", () => {
  const at = (state: "playing" | "paused" | "stopped", progressMs: number | null) =>
    isFinished({ state, progressMs, durationMs: 5000, trackId: "1" })

  it("is true only when paused on the last frame", () => {
    expect(at("paused", 5000)).toBe(true)
    expect(at("paused", 2000)).toBe(false)
    expect(at("playing", 5000)).toBe(false)
    expect(at("paused", null)).toBe(false)
  })
})
