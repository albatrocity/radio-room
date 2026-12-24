import type { AppContext, PlaybackControllerApi } from "@repo/types"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { recordPlayTrackStart, resetPlayTrackStartsForTests } from "./advanceWatchdog"
import { createBridgeAdvanceJob } from "./bridgeAdvance"
import type { BridgeCapabilityCache } from "./capability"

const item = (id: string) => ({ track: { title: id, mediaSource: { trackId: id }, urls: [{ type: "resource", url: id }] } })
const room = vi.hoisted(() => ({ dispatched: null as unknown, queue: [] as unknown[], paused: false }))

vi.mock("@repo/server/operations/data", () => ({
  findRoom: async () => ({}),
  getDispatchedTrack: async () => room.dispatched,
  setDispatchedTrack: async ({ item }: { item: unknown }) => void (room.dispatched = item),
  clearDispatchedTrack: async () => void (room.dispatched = null),
  getQueue: async () => room.queue,
  popNextFromQueue: async () => room.queue.shift(),
  addToQueue: async () => undefined,
  buildQueueChangedData: async () => ({}),
  persistMessage: async () => undefined,
}))
vi.mock("@repo/server/lib/roomTypeHelpers", () => ({
  isAppControlledPlayback: () => true,
  isQueueAutoAdvanceEnabled: () => true,
}))
vi.mock("@repo/server/lib/systemMessage", () => ({ default: (content: string) => ({ content }) }))
vi.mock("@repo/server/operations/playback/handlePlaybackStateChange", () => ({
  handlePlaybackStateChange: async () => undefined,
}))
vi.mock("@repo/server/operations/playback/handlePlaybackVolumeChange", () => ({
  handlePlaybackVolumeChange: async () => undefined,
}))
vi.mock("@repo/server/operations/playback/userPause", () => ({
  getUserPause: async () => (room.paused ? {} : null),
  clearUserPause: async () => undefined,
}))
vi.mock("./spotifyTokenProvisioner", () => ({ ensureSpotifyTokenProvisioned: async () => undefined }))

const loaded = (state: string, progressMs: number) => ({ state, track: { id: "a" }, progressMs, durationMs: 200_000 })

function setUp() {
  const playback = { current: loaded("paused", 0) }
  const playTrack = vi.fn(async (_uri: string) => undefined)
  const emit = vi.fn(async () => undefined)
  const job = createBridgeAdvanceJob({
    context: {
      redis: { pubClient: { get: async () => null, del: async () => 0 } },
      systemEvents: { emit },
    } as unknown as AppContext,
    roomId: "r",
    userId: "u",
    playTrack,
    getPlaybackApi: async () => ({ getPlayback: async () => playback.current }) as unknown as PlaybackControllerApi,
    getActiveSource: async () => "spotify",
    capability: {
      onEvent: () => undefined,
      consumeLastEnded: () => null,
      getLastState: () => null,
      clearLastPlaybackSignals: () => undefined,
    } as unknown as BridgeCapabilityCache,
  })
  const run = async (seconds: number) => {
    for (let i = 0; i < seconds; i++) {
      vi.setSystemTime(Date.now() + 1000)
      await job.handler({ api: {}, context: {} } as never)
    }
  }
  room.dispatched = item("a")
  room.queue = [item("b")]
  room.paused = false
  recordPlayTrackStart("r", { leftTrackId: "z", dispatchedTrackId: "a" })
  return { playback, playTrack, emit, run }
}

describe("a commanded track that stays loaded and paused", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.spyOn(console, "log").mockImplementation(() => {})
    vi.spyOn(console, "warn").mockImplementation(() => {})
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    resetPlayTrackStartsForTests()
  })

  it("is skipped with a message, but not before Bridge has tried to play it again", async () => {
    const { playTrack, emit, run } = setUp()
    await run(14)
    expect(playTrack).not.toHaveBeenCalled()
    await run(8)
    expect(playTrack).toHaveBeenCalledExactlyOnceWith("b")
    expect(emit).toHaveBeenCalledWith(
      "r",
      "MESSAGE_RECEIVED",
      expect.objectContaining({ message: { content: "Couldn't play a — skipping to the next track" } }),
    )
  })

  it("waits for the DJ who paused it", async () => {
    const { playTrack, run } = setUp()
    room.paused = true
    await run(60)
    expect(playTrack).not.toHaveBeenCalled()
  })

  it("is not skipped once it was heard, whoever pauses it", async () => {
    const { playback, playTrack, run } = setUp()
    playback.current = loaded("playing", 5_000)
    await run(5)
    playback.current = loaded("paused", 6_000)
    await run(60)
    expect(playTrack).not.toHaveBeenCalled()
  })
})
