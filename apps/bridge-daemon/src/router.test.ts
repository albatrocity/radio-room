import { describe, expect, it } from "vitest"
import type { Driver } from "./drivers/Driver"
import { isFinished, Router } from "./router"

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

describe("playingSource", () => {
  it("follows the music between Spotify and the other players", async () => {
    let spotifyActive = false
    const spotify = {
      isActive: () => spotifyActive,
      markOtherSourceActive: () => (spotifyActive = false),
    }
    const youtube = {
      source: "youtube",
      load: async () => {},
      play: async () => {},
      pause: async () => {},
      onStateChange: () => {},
      onEnded: () => {},
    } as unknown as Driver
    const args = [new Map([["youtube", youtube]]), {}, { publish: async () => {} }, "r1", spotify]
    const router = new Router(...(args as unknown as ConstructorParameters<typeof Router>))
    expect(router.playingSource()).toBeNull()

    await router.playTrack({ source: "youtube", trackId: "1" })
    expect(router.playingSource()).toBe("youtube")
    spotifyActive = true
    expect(router.playingSource()).toBe("spotify")
    await router.playTrack({ source: "youtube", trackId: "2" })
    expect(router.playingSource()).toBe("youtube")
  })
})
