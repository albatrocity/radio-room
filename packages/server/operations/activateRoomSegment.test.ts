import { describe, it, expect, vi, beforeEach } from "vitest"
import { activateRoomSegment } from "./activateRoomSegment"
import type { AppContext } from "@repo/types"
import type { Room } from "@repo/types/Room"
import {
  applyFetchMetaTransitionEffects,
  enterStreamingMode,
} from "./room/applyFetchMetaTransitionEffects"
import { applySegmentDeputyBulkAction } from "./room/applySegmentDeputyBulkAction"

const m = vi.hoisted(() => ({
  findRoom: vi.fn(),
  saveRoom: vi.fn(),
  isRoomAdmin: vi.fn(),
  findShowById: vi.fn(),
  getTripMap: vi.fn(),
  persistMessage: vi.fn(),
  getPluginConfig: vi.fn(),
  setPluginConfig: vi.fn(),
  setPluginPrivateConfig: vi.fn(),
  deleteAllPluginConfigs: vi.fn(),
  getAllPluginConfigs: vi.fn(),
  getBridgeRpcClient: vi.fn(),
  playUrlOnBridge: vi.fn(),
}))

vi.mock("@repo/adapter-bridge", () => ({
  getBridgeRpcClient: m.getBridgeRpcClient,
  playUrlOnBridge: m.playUrlOnBridge,
}))

vi.mock("../services/SchedulingService", () => ({
  findShowById: m.findShowById,
}))

vi.mock("../services/TripMapService", () => ({
  getTripMap: m.getTripMap,
}))

vi.mock("./data", () => ({
  findRoom: m.findRoom,
  saveRoom: m.saveRoom,
  isRoomAdmin: m.isRoomAdmin,
}))

vi.mock("./data/messages", () => ({
  persistMessage: m.persistMessage,
}))

vi.mock("./data/pluginConfigs", () => ({
  getPluginConfig: m.getPluginConfig,
  setPluginConfig: m.setPluginConfig,
  setPluginPrivateConfig: m.setPluginPrivateConfig,
  deleteAllPluginConfigs: m.deleteAllPluginConfigs,
  getAllPluginConfigs: m.getAllPluginConfigs,
}))

vi.mock("./room/applyFetchMetaTransitionEffects", () => ({
  applyFetchMetaTransitionEffects: vi.fn().mockResolvedValue(undefined),
  enterStreamingMode: vi.fn().mockResolvedValue(undefined),
}))

vi.mock("../lib/streamingMode", () => ({
  isStreamingMode: (room: any) => !!room && !room.fetchMeta && room.type === "radio",
}))

vi.mock("./room/applySegmentDeputyBulkAction", () => ({
  applySegmentDeputyBulkAction: vi.fn().mockResolvedValue(undefined),
}))

function baseRoom(over: Partial<Room> = {}): Room {
  return {
    id: "r1",
    title: "T",
    creator: "u1",
    type: "jukebox",
    fetchMeta: true,
    extraInfo: undefined,
    password: null,
    enableSpotifyLogin: false,
    deputizeOnJoin: false,
    createdAt: "1",
    lastRefreshedAt: "1",
    showId: "show-1",
    ...over,
  }
}

describe("activateRoomSegment", () => {
  const emit = vi.fn()
  const executePluginAction = vi.fn()
  const context = {
    systemEvents: { emit },
    pluginRegistry: {
      syncRoomPlugins: vi.fn().mockResolvedValue(undefined),
      executePluginAction,
    },
    redis: {} as AppContext["redis"],
  } as unknown as AppContext

  beforeEach(() => {
    vi.clearAllMocks()
    m.isRoomAdmin.mockResolvedValue(true)
    m.getPluginConfig.mockResolvedValue(null)
    m.getAllPluginConfigs.mockResolvedValue({})
    m.getTripMap.mockResolvedValue(null)
    executePluginAction.mockResolvedValue({ success: true })
    m.findShowById.mockResolvedValue({
      id: "show-1",
      segments: [
        {
          id: "placement-1",
          segmentId: "seg-1",
          tripMapId: null,
          segment: {
            id: "seg-1",
            title: "Intro",
            pluginPreset: null,
            roomSettingsOverride: null,
            duration: 5,
            status: "ready",
            description: null,
            isRecurring: false,
            createdBy: "u1",
            assignedTo: null,
            assignee: null,
            createdAt: "",
            updatedAt: "",
          },
        },
      ],
    })
    m.findRoom
      .mockResolvedValueOnce(baseRoom({ activeSegmentId: null, announceActiveSegment: false }))
      .mockResolvedValueOnce(baseRoom({ activeSegmentId: "seg-1", announceActiveSegment: false }))
  })

  it("rejects when room has no showId", async () => {
    m.findRoom.mockReset()
    m.findRoom.mockResolvedValueOnce(baseRoom({ showId: null }))
    const r = await activateRoomSegment({
      context,
      roomId: "r1",
      userId: "u1",
      segmentId: "seg-1",
      presetMode: "skip",
    })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.status).toBe(400)
  })

  it("rejects when user is not admin", async () => {
    m.findRoom.mockReset()
    m.findRoom.mockResolvedValueOnce(baseRoom({ creator: "other", showId: "show-1" }))
    m.isRoomAdmin.mockResolvedValueOnce(false)
    const r = await activateRoomSegment({
      context,
      roomId: "r1",
      userId: "u1",
      segmentId: "seg-1",
      presetMode: "skip",
    })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.status).toBe(403)
  })

  it("saves active segment and emits SEGMENT_ACTIVATED", async () => {
    const r = await activateRoomSegment({
      context,
      roomId: "r1",
      userId: "u1",
      segmentId: "seg-1",
      presetMode: "skip",
    })
    expect(r.ok).toBe(true)
    expect(m.saveRoom).toHaveBeenCalledWith(
      expect.objectContaining({
        context,
        room: expect.objectContaining({
          activeSegmentId: "seg-1",
          activeShowSegmentId: "placement-1",
          // Default role mapping (ADR 0212): missing `role` falls back to standard.
          activeSegmentRole: "standard",
        }),
      }),
    )
    expect(emit).toHaveBeenCalledWith(
      "r1",
      "SEGMENT_ACTIVATED",
      expect.objectContaining({
        roomId: "r1",
        showId: "show-1",
        segmentId: "seg-1",
        segmentTitle: "Intro",
      }),
    )
    expect(emit).toHaveBeenCalledWith(
      "r1",
      "ROOM_SETTINGS_UPDATED",
      expect.any(Object),
    )
    expect(vi.mocked(applySegmentDeputyBulkAction)).toHaveBeenCalledWith({
      context,
      roomId: "r1",
      action: undefined,
    })
  })

  it("merges roomSettingsOverride into saveRoom and invokes fetchMeta transition when fetchMeta changes", async () => {
    m.findShowById.mockResolvedValueOnce({
      id: "show-1",
      segments: [
        {
          id: "placement-1",
          segmentId: "seg-1",
          segment: {
            id: "seg-1",
            title: "Intro",
            pluginPreset: null,
            roomSettingsOverride: { deputizeOnJoin: true, fetchMeta: false },
            duration: 5,
            status: "ready",
            description: null,
            isRecurring: false,
            createdBy: "u1",
            assignedTo: null,
            assignee: null,
            createdAt: "",
            updatedAt: "",
          },
        },
      ],
    })
    m.findRoom
      .mockReset()
      .mockResolvedValueOnce(baseRoom({ activeSegmentId: null, announceActiveSegment: false, fetchMeta: true }))
      .mockResolvedValueOnce(
        baseRoom({
          activeSegmentId: "seg-1",
          announceActiveSegment: false,
          deputizeOnJoin: true,
          fetchMeta: false,
        }),
      )

    await activateRoomSegment({
      context,
      roomId: "r1",
      userId: "u1",
      segmentId: "seg-1",
      presetMode: "skip",
    })

    expect(m.saveRoom).toHaveBeenCalledWith(
      expect.objectContaining({
        context,
        room: expect.objectContaining({
          activeSegmentId: "seg-1",
          activeShowSegmentId: "placement-1",
          deputizeOnJoin: true,
          fetchMeta: false,
        }),
      }),
    )
    expect(vi.mocked(applyFetchMetaTransitionEffects)).toHaveBeenCalledWith({
      context,
      roomId: "r1",
      previousFetchMeta: true,
      newFetchMeta: false,
    })
    expect(vi.mocked(applySegmentDeputyBulkAction)).toHaveBeenCalledWith({
      context,
      roomId: "r1",
      action: undefined,
    })
  })

  it("merges queueAutoAdvance from roomSettingsOverride into saveRoom", async () => {
    m.findShowById.mockResolvedValueOnce({
      id: "show-1",
      segments: [
        {
          id: "placement-1",
          segmentId: "seg-1",
          segment: {
            id: "seg-1",
            title: "Talk break",
            pluginPreset: null,
            roomSettingsOverride: { queueAutoAdvance: false },
            duration: 5,
            status: "ready",
            description: null,
            isRecurring: false,
            createdBy: "u1",
            assignedTo: null,
            assignee: null,
            createdAt: "",
            updatedAt: "",
          },
        },
      ],
    })
    m.findRoom
      .mockReset()
      .mockResolvedValueOnce(baseRoom({ activeSegmentId: null, queueAutoAdvance: true }))
      .mockResolvedValueOnce(
        baseRoom({
          activeSegmentId: "seg-1",
          queueAutoAdvance: false,
        }),
      )

    await activateRoomSegment({
      context,
      roomId: "r1",
      userId: "u1",
      segmentId: "seg-1",
      presetMode: "skip",
    })

    expect(m.saveRoom).toHaveBeenCalledWith(
      expect.objectContaining({
        context,
        room: expect.objectContaining({
          activeSegmentId: "seg-1",
          activeShowSegmentId: "placement-1",
          queueAutoAdvance: false,
        }),
      }),
    )
  })

  it("passes deputyBulkAction to applySegmentDeputyBulkAction", async () => {
    m.findShowById.mockResolvedValueOnce({
      id: "show-1",
      segments: [
        {
          id: "placement-1",
          segmentId: "seg-1",
          segment: {
            id: "seg-1",
            title: "Intro",
            pluginPreset: null,
            roomSettingsOverride: { deputyBulkAction: "dedeputize_all" },
            duration: 5,
            status: "ready",
            description: null,
            isRecurring: false,
            createdBy: "u1",
            assignedTo: null,
            assignee: null,
            createdAt: "",
            updatedAt: "",
          },
        },
      ],
    })
    m.findRoom
      .mockReset()
      .mockResolvedValueOnce(baseRoom({ activeSegmentId: null, announceActiveSegment: false }))
      .mockResolvedValueOnce(baseRoom({ activeSegmentId: "seg-1", announceActiveSegment: false }))

    await activateRoomSegment({
      context,
      roomId: "r1",
      userId: "u1",
      segmentId: "seg-1",
      presetMode: "skip",
    })

    expect(vi.mocked(applySegmentDeputyBulkAction)).toHaveBeenCalledWith({
      context,
      roomId: "r1",
      action: "dedeputize_all",
    })
  })

  it("enters streaming mode when fetchMeta is already off (radio room) and segment changes", async () => {
    m.findRoom
      .mockReset()
      .mockResolvedValueOnce(
        baseRoom({
          type: "radio",
          activeSegmentId: "old-seg",
          announceActiveSegment: false,
          fetchMeta: false,
        }),
      )
      .mockResolvedValueOnce(
        baseRoom({
          type: "radio",
          activeSegmentId: "seg-1",
          announceActiveSegment: false,
          fetchMeta: false,
        }),
      )

    await activateRoomSegment({
      context,
      roomId: "r1",
      userId: "u1",
      segmentId: "seg-1",
      presetMode: "skip",
    })

    expect(vi.mocked(applyFetchMetaTransitionEffects)).not.toHaveBeenCalled()
    expect(vi.mocked(enterStreamingMode)).toHaveBeenCalledWith(context, "r1")
  })

  it("does not enter streaming mode when fetchMeta is on and segment changes", async () => {
    m.findRoom
      .mockReset()
      .mockResolvedValueOnce(
        baseRoom({
          activeSegmentId: "old-seg",
          announceActiveSegment: false,
          fetchMeta: true,
        }),
      )
      .mockResolvedValueOnce(
        baseRoom({
          activeSegmentId: "seg-1",
          announceActiveSegment: false,
          fetchMeta: true,
        }),
      )

    await activateRoomSegment({
      context,
      roomId: "r1",
      userId: "u1",
      segmentId: "seg-1",
      presetMode: "skip",
    })

    expect(vi.mocked(applyFetchMetaTransitionEffects)).not.toHaveBeenCalled()
    expect(vi.mocked(enterStreamingMode)).not.toHaveBeenCalled()
  })

  it("does not enter streaming mode for jukebox rooms with fetchMeta off", async () => {
    m.findRoom
      .mockReset()
      .mockResolvedValueOnce(
        baseRoom({
          type: "jukebox",
          activeSegmentId: "old-seg",
          announceActiveSegment: false,
          fetchMeta: false,
        }),
      )
      .mockResolvedValueOnce(
        baseRoom({
          type: "jukebox",
          activeSegmentId: "seg-1",
          announceActiveSegment: false,
          fetchMeta: false,
        }),
      )

    await activateRoomSegment({
      context,
      roomId: "r1",
      userId: "u1",
      segmentId: "seg-1",
      presetMode: "skip",
    })

    expect(vi.mocked(enterStreamingMode)).not.toHaveBeenCalled()
  })

  it("activates a specific placement when showSegmentId is provided", async () => {
    const segmentPayload = {
      id: "seg-1",
      title: "Guess the Tune",
      pluginPreset: null,
      roomSettingsOverride: null,
      duration: 5,
      status: "ready" as const,
      description: null,
      isRecurring: false,
      createdBy: "u1",
      assignedTo: null,
      assignee: null,
      createdAt: "",
      updatedAt: "",
    }
    m.findShowById.mockResolvedValueOnce({
      id: "show-1",
      segments: [
        { id: "placement-1", segmentId: "seg-1", segment: segmentPayload },
        { id: "placement-2", segmentId: "seg-1", segment: segmentPayload },
      ],
    })
    m.findRoom
      .mockReset()
      .mockResolvedValueOnce(
        baseRoom({
          activeSegmentId: "seg-1",
          activeShowSegmentId: "placement-1",
          announceActiveSegment: false,
        }),
      )
      .mockResolvedValueOnce(
        baseRoom({
          activeSegmentId: "seg-1",
          activeShowSegmentId: "placement-2",
          announceActiveSegment: false,
        }),
      )

    const r = await activateRoomSegment({
      context,
      roomId: "r1",
      userId: "u1",
      segmentId: "seg-1",
      showSegmentId: "placement-2",
      presetMode: "skip",
    })

    expect(r.ok).toBe(true)
    expect(m.saveRoom).toHaveBeenCalledWith(
      expect.objectContaining({
        room: expect.objectContaining({
          activeSegmentId: "seg-1",
          activeShowSegmentId: "placement-2",
        }),
      }),
    )
  })

  it("fans out private plugin content to :private and emits CONFIG_CHANGED without leaking it", async () => {
    m.findShowById.mockReset().mockResolvedValueOnce({
      id: "show-1",
      segments: [
        {
          id: "placement-1",
          segmentId: "seg-1",
          segment: {
            id: "seg-1",
            title: "Quiz",
            pluginPreset: {
              presetName: "Quiz night",
              exportedAt: "2026-07-06T00:00:00.000Z",
              version: 1,
              pluginConfigs: { "quiz-sessions": { enabled: true, mode: "inclusive" } },
            },
            privatePluginContent: {
              "quiz-sessions": {
                questions: [{ text: "Capital of France?", acceptedAnswers: ["Paris"] }],
              },
            },
            roomSettingsOverride: null,
            duration: 5,
            status: "ready",
            description: null,
            isRecurring: false,
            createdBy: "u1",
            assignedTo: null,
            assignee: null,
            createdAt: "",
            updatedAt: "",
          },
        },
      ],
    })
    m.findRoom
      .mockReset()
      .mockResolvedValueOnce(baseRoom({ activeSegmentId: null, announceActiveSegment: false }))
      .mockResolvedValueOnce(baseRoom({ activeSegmentId: "seg-1", announceActiveSegment: false }))
    m.getAllPluginConfigs.mockResolvedValue({ "quiz-sessions": { enabled: true, mode: "inclusive" } })

    const r = await activateRoomSegment({
      context,
      roomId: "r1",
      userId: "u1",
      segmentId: "seg-1",
      presetMode: "merge",
    })
    expect(r.ok).toBe(true)

    // Private content is written to the server-only `:private` key via the
    // dedicated private writer (never routed through the public `:config`).
    expect(m.setPluginPrivateConfig).toHaveBeenCalledWith(
      expect.objectContaining({
        context,
        roomId: "r1",
        pluginName: "quiz-sessions",
        config: { questions: [{ text: "Capital of France?", acceptedAnswers: ["Paris"] }] },
      }),
    )

    // The quiz receives CONFIG_CHANGED so it can self-start from merged config.
    expect(emit).toHaveBeenCalledWith(
      "r1",
      "CONFIG_CHANGED",
      expect.objectContaining({ pluginName: "quiz-sessions" }),
    )

    // Private content never appears on any broadcast surface.
    const roomSettingsCall = emit.mock.calls.find((c) => c[1] === "ROOM_SETTINGS_UPDATED")
    expect(roomSettingsCall).toBeTruthy()
    expect(JSON.stringify(roomSettingsCall![2])).not.toContain("acceptedAnswers")
    const configChangedCall = emit.mock.calls.find((c) => c[1] === "CONFIG_CHANGED")
    expect(JSON.stringify(configChangedCall![2])).not.toContain("acceptedAnswers")
  })

  it("rejects when showSegmentId does not match segmentId", async () => {
    m.findShowById.mockResolvedValueOnce({
      id: "show-1",
      segments: [{ id: "placement-1", segmentId: "seg-1", segment: { id: "seg-1", title: "A" } }],
    })
    m.findRoom.mockReset()
    m.findRoom.mockResolvedValueOnce(baseRoom({ showId: "show-1" }))

    const r = await activateRoomSegment({
      context,
      roomId: "r1",
      userId: "u1",
      segmentId: "seg-other",
      showSegmentId: "placement-1",
      presetMode: "skip",
    })

    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error.status).toBe(400)
  })

  it("does not end an open game session when merging plugin presets without gameSessionPreset", async () => {
    const endSession = vi.fn()
    const startSession = vi.fn()
    const ctx = {
      ...context,
      gameSessions: { endSession, startSession },
    } as unknown as AppContext

    m.findShowById.mockReset().mockResolvedValueOnce({
      id: "show-1",
      segments: [
        {
          id: "placement-1",
          segmentId: "seg-1",
          segment: {
            id: "seg-1",
            title: "Quiz",
            pluginPreset: {
              presetName: "Quiz night",
              exportedAt: "2026-07-06T00:00:00.000Z",
              version: 1,
              pluginConfigs: { "quiz-sessions": { enabled: true } },
            },
            gameSessionPreset: null,
            roomSettingsOverride: null,
            duration: 5,
            status: "ready",
            description: null,
            isRecurring: false,
            createdBy: "u1",
            assignedTo: null,
            assignee: null,
            createdAt: "",
            updatedAt: "",
          },
        },
      ],
    })
    m.findRoom
      .mockReset()
      .mockResolvedValueOnce(baseRoom({ activeSegmentId: null, announceActiveSegment: false }))
      .mockResolvedValueOnce(baseRoom({ activeSegmentId: "seg-1", announceActiveSegment: false }))
    m.getAllPluginConfigs.mockResolvedValue({ "quiz-sessions": { enabled: true } })

    const r = await activateRoomSegment({
      context: ctx,
      roomId: "r1",
      userId: "u1",
      segmentId: "seg-1",
      presetMode: "merge",
    })

    expect(r.ok).toBe(true)
    expect(endSession).not.toHaveBeenCalled()
    expect(startSession).not.toHaveBeenCalled()
  })

  it("does not end an open game session when replacing plugin presets without gameSessionPreset", async () => {
    const endSession = vi.fn()
    const startSession = vi.fn()
    const ctx = {
      ...context,
      gameSessions: { endSession, startSession },
    } as unknown as AppContext

    m.findShowById.mockReset().mockResolvedValueOnce({
      id: "show-1",
      segments: [
        {
          id: "placement-1",
          segmentId: "seg-1",
          segment: {
            id: "seg-1",
            title: "Block",
            pluginPreset: {
              presetName: "Replace me",
              exportedAt: "2026-07-06T00:00:00.000Z",
              version: 1,
              pluginConfigs: { "special-words": { words: ["hi"] } },
            },
            roomSettingsOverride: null,
            duration: 5,
            status: "ready",
            description: null,
            isRecurring: false,
            createdBy: "u1",
            assignedTo: null,
            assignee: null,
            createdAt: "",
            updatedAt: "",
          },
        },
      ],
    })
    m.findRoom
      .mockReset()
      .mockResolvedValueOnce(baseRoom({ activeSegmentId: null, announceActiveSegment: false }))
      .mockResolvedValueOnce(baseRoom({ activeSegmentId: "seg-1", announceActiveSegment: false }))
    m.getAllPluginConfigs.mockResolvedValue({ "special-words": { words: ["hi"] } })

    const r = await activateRoomSegment({
      context: ctx,
      roomId: "r1",
      userId: "u1",
      segmentId: "seg-1",
      presetMode: "replace",
    })

    expect(r.ok).toBe(true)
    expect(endSession).not.toHaveBeenCalled()
    expect(startSession).not.toHaveBeenCalled()
  })

  it("starts a game session from gameSessionPreset without calling endSession directly", async () => {
    const endSession = vi.fn()
    const startSession = vi.fn().mockResolvedValue({ id: "gs-1" })
    const ctx = {
      ...context,
      gameSessions: { endSession, startSession },
    } as unknown as AppContext

    m.findShowById.mockReset().mockResolvedValueOnce({
      id: "show-1",
      segments: [
        {
          id: "placement-1",
          segmentId: "seg-1",
          segment: {
            id: "seg-1",
            title: "Contest",
            pluginPreset: null,
            gameSessionPreset: { name: "Round 1", mode: "individual" },
            roomSettingsOverride: null,
            duration: 5,
            status: "ready",
            description: null,
            isRecurring: false,
            createdBy: "u1",
            assignedTo: null,
            assignee: null,
            createdAt: "",
            updatedAt: "",
          },
        },
      ],
    })
    m.findRoom
      .mockReset()
      .mockResolvedValueOnce(baseRoom({ activeSegmentId: null, announceActiveSegment: false }))
      .mockResolvedValueOnce(baseRoom({ activeSegmentId: "seg-1", announceActiveSegment: false }))

    const r = await activateRoomSegment({
      context: ctx,
      roomId: "r1",
      userId: "u1",
      segmentId: "seg-1",
      presetMode: "merge",
    })

    expect(r.ok).toBe(true)
    expect(endSession).not.toHaveBeenCalled()
    expect(startSession).toHaveBeenCalledWith(
      "r1",
      expect.objectContaining({ name: "Round 1", mode: "individual", segmentId: "seg-1" }),
    )
  })

  it("sets activeSegmentRole to voicemail when the segment role is voicemail (ADR 0212)", async () => {
    m.findShowById.mockReset().mockResolvedValueOnce({
      id: "show-1",
      segments: [
        {
          id: "placement-1",
          segmentId: "seg-1",
          segment: {
            id: "seg-1",
            title: "Voicemails",
            pluginPreset: null,
            roomSettingsOverride: null,
            role: "voicemail",
            duration: 5,
            status: "ready",
            description: null,
            isRecurring: false,
            createdBy: "u1",
            assignedTo: null,
            assignee: null,
            createdAt: "",
            updatedAt: "",
          },
        },
      ],
    })
    m.findRoom
      .mockReset()
      .mockResolvedValueOnce(baseRoom({ activeSegmentId: null, announceActiveSegment: false }))
      .mockResolvedValueOnce(
        baseRoom({
          activeSegmentId: "seg-1",
          activeSegmentRole: "voicemail",
          announceActiveSegment: false,
        }),
      )

    const r = await activateRoomSegment({
      context,
      roomId: "r1",
      userId: "u1",
      segmentId: "seg-1",
      presetMode: "skip",
    })

    expect(r.ok).toBe(true)
    expect(m.saveRoom).toHaveBeenCalledWith(
      expect.objectContaining({
        room: expect.objectContaining({
          activeSegmentId: "seg-1",
          activeShowSegmentId: "placement-1",
          activeSegmentRole: "voicemail",
        }),
      }),
    )
  })

  it("overwrites a prior voicemail role with standard when activating a standard segment", async () => {
    m.findShowById.mockReset().mockResolvedValueOnce({
      id: "show-1",
      segments: [
        {
          id: "placement-1",
          segmentId: "seg-1",
          segment: {
            id: "seg-1",
            title: "Intro",
            pluginPreset: null,
            roomSettingsOverride: null,
            role: "standard",
            duration: 5,
            status: "ready",
            description: null,
            isRecurring: false,
            createdBy: "u1",
            assignedTo: null,
            assignee: null,
            createdAt: "",
            updatedAt: "",
          },
        },
      ],
    })
    m.findRoom
      .mockReset()
      .mockResolvedValueOnce(
        baseRoom({
          activeSegmentId: "seg-prev",
          activeSegmentRole: "voicemail",
          announceActiveSegment: false,
        }),
      )
      .mockResolvedValueOnce(
        baseRoom({
          activeSegmentId: "seg-1",
          activeSegmentRole: "standard",
          announceActiveSegment: false,
        }),
      )

    const r = await activateRoomSegment({
      context,
      roomId: "r1",
      userId: "u1",
      segmentId: "seg-1",
      presetMode: "skip",
    })

    expect(r.ok).toBe(true)
    expect(m.saveRoom).toHaveBeenCalledWith(
      expect.objectContaining({
        room: expect.objectContaining({
          activeSegmentId: "seg-1",
          activeSegmentRole: "standard",
        }),
      }),
    )
  })

  it("skips gameSessionPreset start when presetMode is skip", async () => {
    const startSession = vi.fn()
    const ctx = {
      ...context,
      gameSessions: { startSession, endSession: vi.fn() },
    } as unknown as AppContext

    m.findShowById.mockReset().mockResolvedValueOnce({
      id: "show-1",
      segments: [
        {
          id: "placement-1",
          segmentId: "seg-1",
          segment: {
            id: "seg-1",
            title: "Contest",
            pluginPreset: null,
            gameSessionPreset: { name: "Round 1" },
            roomSettingsOverride: null,
            duration: 5,
            status: "ready",
            description: null,
            isRecurring: false,
            createdBy: "u1",
            assignedTo: null,
            assignee: null,
            createdAt: "",
            updatedAt: "",
          },
        },
      ],
    })
    m.findRoom
      .mockReset()
      .mockResolvedValueOnce(baseRoom({ activeSegmentId: null, announceActiveSegment: false }))
      .mockResolvedValueOnce(baseRoom({ activeSegmentId: "seg-1", announceActiveSegment: false }))

    const r = await activateRoomSegment({
      context: ctx,
      roomId: "r1",
      userId: "u1",
      segmentId: "seg-1",
      presetMode: "skip",
    })

    expect(r.ok).toBe(true)
    expect(startSession).not.toHaveBeenCalled()
  })

  it("plays segment themeAudioUrl on the bridge ducked sidechain when set", async () => {
    const fakeRpc = { call: vi.fn(), isPresent: vi.fn() }
    m.getBridgeRpcClient.mockReset().mockReturnValue(fakeRpc)
    m.playUrlOnBridge.mockReset().mockResolvedValue({
      ok: true,
      queued: true,
      mode: "replace",
      duck: true,
    })

    m.findShowById.mockReset().mockResolvedValueOnce({
      id: "show-1",
      segments: [
        {
          id: "placement-1",
          segmentId: "seg-1",
          segment: {
            id: "seg-1",
            title: "Theme Seg",
            pluginPreset: null,
            gameSessionPreset: null,
            roomSettingsOverride: null,
            imageUrl: null,
            themeAudioUrl: "https://cdn.example.com/media/segments/audio/v1/abc.mp3",
            role: "standard",
            duration: 5,
            status: "ready",
            description: null,
            isRecurring: false,
            createdBy: "u1",
            assignedTo: null,
            assignee: null,
            createdAt: "",
            updatedAt: "",
          },
        },
      ],
    })
    m.findRoom
      .mockReset()
      .mockResolvedValueOnce(baseRoom({ activeSegmentId: null, announceActiveSegment: false }))
      .mockResolvedValueOnce(baseRoom({ activeSegmentId: "seg-1", announceActiveSegment: false }))

    const r = await activateRoomSegment({
      context,
      roomId: "r1",
      userId: "u1",
      segmentId: "seg-1",
      presetMode: "skip",
    })

    expect(r.ok).toBe(true)
    expect(m.getBridgeRpcClient).toHaveBeenCalledWith("r1")
    expect(m.playUrlOnBridge).toHaveBeenCalledWith({
      rpc: fakeRpc,
      url: "https://cdn.example.com/media/segments/audio/v1/abc.mp3",
      mode: "replace",
      duck: true,
    })
  })

  it("still activates segment when playUrlOnBridge fails", async () => {
    const fakeRpc = { call: vi.fn(), isPresent: vi.fn() }
    m.getBridgeRpcClient.mockReset().mockReturnValue(fakeRpc)
    m.playUrlOnBridge.mockReset().mockResolvedValue({
      ok: false,
      message: "Bridge daemon not connected",
      presenceMissing: true,
    })

    m.findShowById.mockReset().mockResolvedValueOnce({
      id: "show-1",
      segments: [
        {
          id: "placement-1",
          segmentId: "seg-1",
          segment: {
            id: "seg-1",
            title: "Theme Seg",
            pluginPreset: null,
            gameSessionPreset: null,
            roomSettingsOverride: null,
            imageUrl: null,
            themeAudioUrl: "https://cdn.example.com/media/segments/audio/v1/abc.mp3",
            role: "standard",
            duration: 5,
            status: "ready",
            description: null,
            isRecurring: false,
            createdBy: "u1",
            assignedTo: null,
            assignee: null,
            createdAt: "",
            updatedAt: "",
          },
        },
      ],
    })
    m.findRoom
      .mockReset()
      .mockResolvedValueOnce(baseRoom({ activeSegmentId: null, announceActiveSegment: false }))
      .mockResolvedValueOnce(baseRoom({ activeSegmentId: "seg-1", announceActiveSegment: false }))

    const r = await activateRoomSegment({
      context,
      roomId: "r1",
      userId: "u1",
      segmentId: "seg-1",
      presetMode: "skip",
    })

    expect(r.ok).toBe(true)
    expect(m.playUrlOnBridge).toHaveBeenCalledOnce()
  })

  it("loads a hosted trip map via loadMap when the placement has tripMapId (ADR 0266)", async () => {
    const document = { schemaVersion: 1, id: "holly-jollys", title: "Holly Jollys" }
    m.findShowById.mockResolvedValue({
      id: "show-1",
      segments: [
        {
          id: "placement-1",
          segmentId: "seg-1",
          tripMapId: "holly-jollys",
          segment: {
            id: "seg-1",
            title: "Road trip",
            pluginPreset: null,
            roomSettingsOverride: null,
            duration: 5,
            status: "ready",
            description: null,
            isRecurring: false,
            createdBy: "u1",
            assignedTo: null,
            assignee: null,
            createdAt: "",
            updatedAt: "",
          },
        },
      ],
    })
    m.getTripMap.mockResolvedValue({
      id: "holly-jollys",
      document,
      hash: "abc",
      updatedBy: "u1",
      createdAt: new Date(),
      updatedAt: new Date(),
    })
    executePluginAction.mockResolvedValue({ success: true, message: "Map loaded." })

    const r = await activateRoomSegment({
      context,
      roomId: "r1",
      userId: "u1",
      segmentId: "seg-1",
      showSegmentId: "placement-1",
      presetMode: "skip",
    })

    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(m.getTripMap).toHaveBeenCalledWith("holly-jollys")
    expect(executePluginAction).toHaveBeenCalledWith(
      "r1",
      "road-trip",
      "loadMap",
      { userId: "u1" },
      { mapJson: JSON.stringify(document) },
    )
    expect(r.tripMapLoad).toEqual({ success: true, message: "Map loaded." })
  })

  it("still activates when loadMap refuses after departure", async () => {
    m.findShowById.mockResolvedValue({
      id: "show-1",
      segments: [
        {
          id: "placement-1",
          segmentId: "seg-1",
          tripMapId: "holly-jollys",
          segment: {
            id: "seg-1",
            title: "Road trip",
            pluginPreset: null,
            roomSettingsOverride: null,
            duration: 5,
            status: "ready",
            description: null,
            isRecurring: false,
            createdBy: "u1",
            assignedTo: null,
            assignee: null,
            createdAt: "",
            updatedAt: "",
          },
        },
      ],
    })
    m.getTripMap.mockResolvedValue({
      id: "holly-jollys",
      document: { id: "holly-jollys" },
      hash: "abc",
      updatedBy: "u1",
      createdAt: new Date(),
      updatedAt: new Date(),
    })
    executePluginAction.mockResolvedValue({
      success: false,
      message: "The map is locked once the van departs. Use New trip or Unload map first.",
    })

    const r = await activateRoomSegment({
      context,
      roomId: "r1",
      userId: "u1",
      segmentId: "seg-1",
      showSegmentId: "placement-1",
      presetMode: "skip",
    })

    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.tripMapLoad).toEqual({
      success: false,
      message: "The map is locked once the van departs. Use New trip or Unload map first.",
    })
  })

  it("still activates when the hosted trip map row is missing", async () => {
    m.findShowById.mockResolvedValue({
      id: "show-1",
      segments: [
        {
          id: "placement-1",
          segmentId: "seg-1",
          tripMapId: "gone-map",
          segment: {
            id: "seg-1",
            title: "Road trip",
            pluginPreset: null,
            roomSettingsOverride: null,
            duration: 5,
            status: "ready",
            description: null,
            isRecurring: false,
            createdBy: "u1",
            assignedTo: null,
            assignee: null,
            createdAt: "",
            updatedAt: "",
          },
        },
      ],
    })
    m.getTripMap.mockResolvedValue(null)

    const r = await activateRoomSegment({
      context,
      roomId: "r1",
      userId: "u1",
      segmentId: "seg-1",
      showSegmentId: "placement-1",
      presetMode: "skip",
    })

    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(executePluginAction).not.toHaveBeenCalled()
    expect(r.tripMapLoad).toEqual({
      success: false,
      message: 'Trip map "gone-map" was not found.',
    })
  })

  it("skips loadMap when the placement has no tripMapId", async () => {
    const r = await activateRoomSegment({
      context,
      roomId: "r1",
      userId: "u1",
      segmentId: "seg-1",
      showSegmentId: "placement-1",
      presetMode: "skip",
    })

    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(m.getTripMap).not.toHaveBeenCalled()
    expect(executePluginAction).not.toHaveBeenCalled()
    expect(r.tripMapLoad).toBeUndefined()
  })
})
