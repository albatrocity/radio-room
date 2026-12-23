import { describe, expect, it } from "vitest"
import { canOfferAddToQueue } from "./canDj"

const admin = {
  playbackMode: "app-controlled" as const,
  hasNowPlaying: false,
  isAuthenticated: true,
  isDj: false,
  isAdmin: true,
}

describe("canOfferAddToQueue", () => {
  it("lets admins and DJs queue in an app-controlled room with nothing on air", () => {
    expect(canOfferAddToQueue(admin)).toBe(true)
    expect(canOfferAddToQueue({ ...admin, isAdmin: false, isDj: true })).toBe(true)
  })

  it("still needs a playing track in other rooms", () => {
    for (const playbackMode of ["spotify-controlled", undefined] as const) {
      expect(canOfferAddToQueue({ ...admin, playbackMode })).toBe(false)
      expect(canOfferAddToQueue({ ...admin, playbackMode, hasNowPlaying: true })).toBe(true)
    }
  })

  it("never offers it to listeners or signed-out users", () => {
    expect(canOfferAddToQueue({ ...admin, isAdmin: false, hasNowPlaying: true })).toBe(false)
    expect(canOfferAddToQueue({ ...admin, isAuthenticated: false, hasNowPlaying: true })).toBe(false)
  })
})
