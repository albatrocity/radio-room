import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { playSegmentThemeAudio } from "./playSegmentThemeAudio"
import type { AppContext } from "@repo/types"

const m = vi.hoisted(() => ({
  getBridgeRpcClient: vi.fn(),
  playUrlOnBridge: vi.fn(),
  getUrlPlaybackOnBridge: vi.fn(),
  getRoomPlaybackController: vi.fn(),
  setUserPause: vi.fn(),
  getUserPause: vi.fn(),
  clearUserPause: vi.fn(),
  clearPlaybackStateCache: vi.fn(),
  redisSet: vi.fn(),
  redisGet: vi.fn(),
  redisDel: vi.fn(),
}))

vi.mock("@repo/adapter-bridge", () => ({
  getBridgeRpcClient: m.getBridgeRpcClient,
  playUrlOnBridge: m.playUrlOnBridge,
  getUrlPlaybackOnBridge: m.getUrlPlaybackOnBridge,
}))

vi.mock("../services/AdapterService", () => ({
  AdapterService: class {
    getRoomPlaybackController = m.getRoomPlaybackController
  },
}))

vi.mock("../services/DJService", () => ({
  clearPlaybackStateCache: m.clearPlaybackStateCache,
}))

vi.mock("./playback/userPause", () => ({
  setUserPause: m.setUserPause,
  getUserPause: m.getUserPause,
  clearUserPause: m.clearUserPause,
}))

function makeContext(): AppContext {
  return {
    redis: {
      pubClient: {
        set: m.redisSet,
        get: m.redisGet,
        del: m.redisDel,
      },
    },
  } as unknown as AppContext
}

describe("playSegmentThemeAudio", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    m.redisSet.mockResolvedValue("OK")
    m.redisDel.mockResolvedValue(1)
    m.setUserPause.mockResolvedValue(undefined)
    m.clearUserPause.mockResolvedValue(undefined)
  })

  it("pauses programme, plays theme, resumes when URL player stops", async () => {
    const pause = vi.fn().mockResolvedValue(undefined)
    const play = vi.fn().mockResolvedValue(undefined)
    const getPlayback = vi.fn().mockResolvedValue({
      state: "playing",
      progressMs: 12_000,
      durationMs: 180_000,
      track: { id: "t1" },
    })
    m.getRoomPlaybackController.mockResolvedValue({
      api: { pause, play, getPlayback },
    })

    const fakeRpc = { call: vi.fn(), isPresent: vi.fn() }
    m.getBridgeRpcClient.mockReturnValue(fakeRpc)
    m.playUrlOnBridge.mockResolvedValue({
      ok: true,
      queued: true,
      mode: "replace",
      duck: true,
    })
    m.getUrlPlaybackOnBridge
      .mockResolvedValueOnce({
        ok: true,
        state: { state: "playing", progressMs: 0, durationMs: 1000, observed: true },
      })
      .mockResolvedValueOnce({
        ok: true,
        state: { state: "playing", progressMs: 200, durationMs: 1000, observed: true },
      })
      .mockResolvedValueOnce({
        ok: true,
        state: { state: "stopped", progressMs: null, durationMs: 1000, observed: true },
      })

    m.redisGet.mockResolvedValue(
      JSON.stringify({ token: "will-be-overwritten", pausedAt: Date.now() }),
    )
    // Resume path reads hold — match whatever token was written.
    m.redisSet.mockImplementation(async (_key: string, value: string) => {
      m.redisGet.mockResolvedValue(value)
      return "OK"
    })
    m.getUserPause.mockResolvedValue({
      trackId: "t1",
      progressMs: 12_000,
      durationMs: 180_000,
      pausedAt: Date.now(),
    })

    await playSegmentThemeAudio({
      context: makeContext(),
      roomId: "r1",
      segmentId: "seg-1",
      themeAudioUrl: "https://cdn.example.com/theme.mp3",
    })

    expect(pause).toHaveBeenCalledOnce()
    expect(m.setUserPause).toHaveBeenCalledOnce()
    expect(m.playUrlOnBridge).toHaveBeenCalledWith({
      rpc: fakeRpc,
      url: "https://cdn.example.com/theme.mp3",
      mode: "replace",
      duck: true,
    })
    expect(play).toHaveBeenCalledOnce()
    expect(m.clearUserPause).toHaveBeenCalledOnce()
  })

  it("does not resume when programme was already paused", async () => {
    const pause = vi.fn()
    const play = vi.fn()
    m.getRoomPlaybackController.mockResolvedValue({
      api: {
        pause,
        play,
        getPlayback: vi.fn().mockResolvedValue({ state: "paused", progressMs: 0, track: null }),
      },
    })
    m.getBridgeRpcClient.mockReturnValue({ call: vi.fn(), isPresent: vi.fn() })
    m.playUrlOnBridge.mockResolvedValue({
      ok: true,
      queued: true,
      mode: "replace",
      duck: true,
    })
    m.getUrlPlaybackOnBridge.mockResolvedValue({
      ok: true,
      state: { state: "stopped", progressMs: null, durationMs: 500, observed: true },
    })

    await playSegmentThemeAudio({
      context: makeContext(),
      roomId: "r1",
      segmentId: "seg-1",
      themeAudioUrl: "https://cdn.example.com/theme.mp3",
    })

    expect(pause).not.toHaveBeenCalled()
    expect(play).not.toHaveBeenCalled()
    expect(m.playUrlOnBridge).toHaveBeenCalledOnce()
  })

  it("resumes immediately when playUrl fails after pause", async () => {
    const pause = vi.fn().mockResolvedValue(undefined)
    const play = vi.fn().mockResolvedValue(undefined)
    m.getRoomPlaybackController.mockResolvedValue({
      api: {
        pause,
        play,
        getPlayback: vi.fn().mockResolvedValue({
          state: "playing",
          progressMs: 1000,
          durationMs: 60_000,
          track: { id: "t1" },
        }),
      },
    })
    m.getBridgeRpcClient.mockReturnValue({ call: vi.fn(), isPresent: vi.fn() })
    m.playUrlOnBridge.mockResolvedValue({
      ok: false,
      message: "Bridge daemon not connected",
      presenceMissing: true,
    })
    m.redisSet.mockImplementation(async (_key: string, value: string) => {
      m.redisGet.mockResolvedValue(value)
      return "OK"
    })
    m.getUserPause.mockResolvedValue({
      trackId: "t1",
      progressMs: 1000,
      durationMs: 60_000,
      pausedAt: Date.now(),
    })

    await playSegmentThemeAudio({
      context: makeContext(),
      roomId: "r1",
      segmentId: "seg-1",
      themeAudioUrl: "https://cdn.example.com/theme.mp3",
    })

    expect(pause).toHaveBeenCalledOnce()
    expect(play).toHaveBeenCalledOnce()
    expect(m.clearUserPause).toHaveBeenCalledOnce()
  })

  describe("while waiting for the theme", () => {
    const play = vi.fn()

    beforeEach(() => {
      vi.useFakeTimers()
      play.mockReset().mockResolvedValue(undefined)
      m.getRoomPlaybackController.mockResolvedValue({
        api: {
          pause: vi.fn().mockResolvedValue(undefined),
          play,
          getPlayback: vi.fn().mockResolvedValue({
            state: "playing",
            progressMs: 1000,
            durationMs: 60_000,
            track: { id: "t1" },
          }),
        },
      })
      m.getBridgeRpcClient.mockReturnValue({ call: vi.fn(), isPresent: vi.fn() })
      m.playUrlOnBridge.mockResolvedValue({ ok: true, queued: true, mode: "replace", duck: true })
      m.redisSet.mockImplementation(async (_key: string, value: string) => {
        m.redisGet.mockResolvedValue(value)
        return "OK"
      })
      m.getUserPause.mockResolvedValue({ trackId: "t1", pausedAt: 0 })
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    const theme = (state: string) =>
      m.getUrlPlaybackOnBridge.mockResolvedValue({
        ok: true,
        state: { state, progressMs: null, durationMs: null },
      })
    const start = () =>
      playSegmentThemeAudio({
        context: makeContext(),
        roomId: "r1",
        segmentId: "seg-1",
        themeAudioUrl: "https://cdn.example.com/theme.mp3",
      })

    // A missing file reports "stopped". A clip shorter than the first poll is already held at its end.
    it.each(["stopped", "paused"])("resumes within seconds when it only ever sees %s", async (state) => {
      theme(state)
      const done = start()
      await vi.advanceTimersByTimeAsync(5000)
      expect(play).toHaveBeenCalledOnce()
      await done
    })

    it("keeps waiting while a slow theme is still loading", async () => {
      theme("playing")
      const done = start()
      await vi.advanceTimersByTimeAsync(20_000)
      expect(play).not.toHaveBeenCalled()

      theme("stopped")
      await vi.advanceTimersByTimeAsync(1000)
      expect(play).toHaveBeenCalledOnce()
      await done
    })
  })
})
