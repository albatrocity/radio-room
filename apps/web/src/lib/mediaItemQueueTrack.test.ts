import { describe, expect, it } from "vitest"
import { mediaItemQueueTrack } from "./mediaItemQueueTrack"

describe("mediaItemQueueTrack", () => {
  it("keeps a Spotify record track on Spotify", () => {
    const queued = mediaItemQueueTrack({
      id: "track-say-when",
      title: "...Say When",
      source: "spotify",
    } as Parameters<typeof mediaItemQueueTrack>[0])
    expect(queued).toMatchObject({ id: "track-say-when", source: "spotify" })
  })

  it("keeps a Local library track on Local", () => {
    const queued = mediaItemQueueTrack({
      id: "nd-1",
      title: "I'm a Goner!",
      source: "local",
    } as Parameters<typeof mediaItemQueueTrack>[0])
    expect(queued).toMatchObject({ id: "nd-1", source: "local" })
  })

  it("treats an untagged listing as Local", () => {
    const queued = mediaItemQueueTrack({
      id: "nd-2",
      title: "Untagged",
    } as Parameters<typeof mediaItemQueueTrack>[0])
    expect(queued).toMatchObject({ id: "nd-2", source: "local" })
  })
})
