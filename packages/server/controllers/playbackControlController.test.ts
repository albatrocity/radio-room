import { appContextFactory } from "@repo/factories"
import type { Request, Response } from "express"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { controlPlayback, getPlaybackControls } from "./playbackControlController"

const mocks = vi.hoisted(() => ({
  room: { id: "r", creator: "dj", type: "radio", playbackMode: "app-controlled", queueAutoAdvance: true } as Record<string, unknown>,
  queue: [] as unknown[],
  state: "playing",
  getPlaybackState: vi.fn(),
  togglePlayback: vi.fn(),
  playQueuedTrack: vi.fn(),
  setRoomSettings: vi.fn(),
}))
vi.mock("../operations/data", () => ({
  findRoom: async ({ roomId }: { roomId: string }) => (roomId === "r" ? mocks.room : null),
  getQueue: async () => mocks.queue,
  getAllPluginConfigs: async () => ({ p: {} }),
}))
vi.mock("../operations/data/admins", () => ({
  isRoomAdmin: async ({ userId, roomCreator }: { userId: string; roomCreator: string }) => userId === roomCreator,
}))
vi.mock("../services/DJService", () => ({ DJService: vi.fn(function () { return mocks }), clearPlaybackStateCache: vi.fn() }))
vi.mock("../services/AdminService", () => ({ AdminService: vi.fn(function () { return mocks }) }))
vi.mock("../lib/roomTypeHelpers", () => ({
  isAppControlledPlayback: (room: { playbackMode: string }) => room.playbackMode === "app-controlled",
  isQueueAutoAdvanceEnabled: (room: { queueAutoAdvance: boolean }) => room.queueAutoAdvance,
}))

const emit = vi.fn()
async function call(handler: (req: Request, res: Response) => Promise<unknown>, body: unknown = {}, user: string | null = "dj", id = "r") {
  const res = { code: 200, body: null as any, status(c: number) { this.code = c; return this }, send(b: unknown) { this.body = b; return this } }
  const context = { ...appContextFactory.build(), systemEvents: { emit } }
  await handler(
    { params: { id }, body, context, platformUser: user ? { id: user } : undefined } as unknown as Request,
    res as unknown as Response,
  )
  return res
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.room.playbackMode = "app-controlled"
  mocks.state = "playing"
  mocks.queue = [
    { locked: true, track: { id: "held", title: "Held" } },
    { track: { id: "n", title: "Next" } },
    { track: { id: "l", title: "Later" } },
  ]
  mocks.getPlaybackState.mockImplementation(async () => ({ success: true, state: mocks.state, canResume: true }))
  mocks.togglePlayback.mockResolvedValue({ success: true })
  mocks.playQueuedTrack.mockResolvedValue({ success: true })
  mocks.setRoomSettings.mockImplementation(async (_r, _u, values) => ({ room: { ...mocks.room, ...values } }))
})

describe("playback controls over HTTP", () => {
  it("describes the player and the queue, without held tracks", async () => {
    const res = await call(getPlaybackControls)
    expect(res.body).toEqual({ available: true, state: "playing", canResume: true, autoAdvance: true, queued: 2, next: "Next" })
  })

  it("still answers while the player cannot be read, and for rooms that do not control playback", async () => {
    mocks.getPlaybackState.mockResolvedValue({ success: false, message: "x" })
    expect((await call(getPlaybackControls)).body).toMatchObject({ available: true, state: null, canResume: false })
    mocks.room.playbackMode = "spotify-controlled"
    expect((await call(getPlaybackControls)).body).toEqual({ available: false })
    expect((await call(controlPlayback, { action: "play" })).code).toBe(409)
  })

  it("is only for admins of a room that exists", async () => {
    for (const handler of [getPlaybackControls, controlPlayback]) {
      expect((await call(handler, { action: "skip" }, null)).code).toBe(401)
      expect((await call(handler, { action: "skip" }, "guest")).code).toBe(403)
      expect((await call(handler, { action: "skip" }, "dj", "gone")).code).toBe(404)
    }
    expect(mocks.playQueuedTrack).not.toHaveBeenCalled()
  })

  it("pauses and plays, and does nothing when someone else was first", async () => {
    expect((await call(controlPlayback, { action: "pause" })).body.state).toBe("paused")
    expect(mocks.togglePlayback).toHaveBeenCalledExactlyOnceWith("r", "dj")
    await call(controlPlayback, { action: "play" })
    expect(mocks.togglePlayback).toHaveBeenCalledTimes(1)
    mocks.state = "paused"
    expect((await call(controlPlayback, { action: "play" })).body.state).toBe("playing")
    expect(mocks.togglePlayback).toHaveBeenCalledTimes(2)
  })

  it("skips to the first track that is not held, and says when there is none", async () => {
    await call(controlPlayback, { action: "skip" })
    expect(mocks.playQueuedTrack).toHaveBeenCalledExactlyOnceWith("r", "dj", "n")
    mocks.queue = []
    const res = await call(controlPlayback, { action: "skip" })
    expect([res.code, res.body]).toEqual([409, { error: "The queue is empty" }])
  })

  it("changes auto-advance and tells the room", async () => {
    const res = await call(controlPlayback, { autoAdvance: false })
    expect(mocks.setRoomSettings).toHaveBeenCalledWith("r", "dj", { queueAutoAdvance: false })
    expect(res.body.autoAdvance).toBe(false)
    expect(emit).toHaveBeenCalledWith("r", "ROOM_SETTINGS_UPDATED", expect.objectContaining({ pluginConfigs: { p: {} } }))
  })

  it("refuses anything else", async () => {
    for (const body of [{}, { action: "stop" }, { autoAdvance: "no" }]) expect((await call(controlPlayback, body)).code).toBe(400)
  })
})
