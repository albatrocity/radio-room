import { describe, it, expect, vi, beforeEach } from "vitest"
import handleRoomNowPlayingData from "./handleRoomNowPlayingData"
import type { AppContext } from "@repo/types"
import type { Room } from "@repo/types/Room"

const m = vi.hoisted(() => ({
  findRoom: vi.fn(),
  getRoomCurrent: vi.fn(),
  setRoomCurrent: vi.fn(),
  addTrackToRoomPlaylist: vi.fn(),
  clearRoomCurrent: vi.fn(),
  getQueue: vi.fn(),
  removeFromQueue: vi.fn(),
  getDispatchedTrack: vi.fn(),
  clearDispatchedTrack: vi.fn(),
  writeJsonToHset: vi.fn(),
  buildQueueChangedData: vi.fn(async () => ({ queue: [] })),
}))

vi.mock("../data", () => ({
  findRoom: m.findRoom,
  getRoomCurrent: m.getRoomCurrent,
  setRoomCurrent: m.setRoomCurrent,
  addTrackToRoomPlaylist: m.addTrackToRoomPlaylist,
  clearRoomCurrent: m.clearRoomCurrent,
  getQueue: m.getQueue,
  removeFromQueue: m.removeFromQueue,
  getDispatchedTrack: m.getDispatchedTrack,
  clearDispatchedTrack: m.clearDispatchedTrack,
  buildQueueChangedData: m.buildQueueChangedData,
}))

vi.mock("../data/utils", () => ({
  writeJsonToHset: m.writeJsonToHset,
}))

vi.mock("../../services/AdapterService", () => ({
  AdapterService: vi.fn(),
}))

function baseRoom(over: Partial<Room> = {}): Room {
  return {
    id: "r1",
    title: "My Radio Room",
    creator: "u1",
    type: "radio",
    fetchMeta: true,
    extraInfo: undefined,
    password: null,
    enableSpotifyLogin: false,
    deputizeOnJoin: false,
    createdAt: "1",
    lastRefreshedAt: "1",
    ...over,
  }
}

describe("handleRoomNowPlayingData — streaming mode early return", () => {
  const emit = vi.fn()
  const context = {
    systemEvents: { emit },
    redis: {
      pubClient: { get: vi.fn(), publish: vi.fn() },
      subClient: {},
    },
  } as unknown as AppContext

  const submission = {
    trackId: "track-abc",
    sourceType: "shoutcast" as const,
    title: "Actual Song",
    artist: "Actual Artist",
    album: "Actual Album",
    stationMeta: { title: "Actual Song|Actual Artist|Actual Album", bitrate: "128" },
  }

  beforeEach(() => {
    vi.clearAllMocks()
    m.getRoomCurrent.mockResolvedValue(null)
    m.setRoomCurrent.mockResolvedValue(undefined)
    m.addTrackToRoomPlaylist.mockResolvedValue(undefined)
    m.getQueue.mockResolvedValue([])
    m.getDispatchedTrack.mockResolvedValue(null)
    m.clearDispatchedTrack.mockResolvedValue(undefined)
    m.writeJsonToHset.mockResolvedValue(undefined)
    emit.mockResolvedValue(undefined)
  })

  it("returns early when fetchMeta is off for a radio room — no track processing", async () => {
    m.findRoom.mockResolvedValue(baseRoom({ fetchMeta: false }))

    const result = await handleRoomNowPlayingData({ context, roomId: "r1", submission })

    expect(result).toBeNull()
    expect(m.setRoomCurrent).not.toHaveBeenCalled()
    expect(m.addTrackToRoomPlaylist).not.toHaveBeenCalled()
    expect(emit).not.toHaveBeenCalledWith("r1", "TRACK_CHANGED", expect.anything())
    expect(emit).not.toHaveBeenCalledWith("r1", "PLAYLIST_TRACK_ADDED", expect.anything())
  })

  it("still stores stationMeta in Redis when in streaming mode", async () => {
    m.findRoom.mockResolvedValue(baseRoom({ fetchMeta: false }))

    await handleRoomNowPlayingData({ context, roomId: "r1", submission })

    expect(m.writeJsonToHset).toHaveBeenCalledWith(
      expect.objectContaining({
        setKey: "room:r1:current",
        attributes: { stationMeta: JSON.stringify(submission.stationMeta) },
      }),
    )
  })

  it("emits MEDIA_SOURCE_STATUS_CHANGED online in streaming mode", async () => {
    m.findRoom.mockResolvedValue(baseRoom({ fetchMeta: false }))

    await handleRoomNowPlayingData({ context, roomId: "r1", submission })

    expect(emit).toHaveBeenCalledWith("r1", "MEDIA_SOURCE_STATUS_CHANGED", {
      roomId: "r1",
      status: "online",
      sourceType: "radio",
      bitrate: 128,
    })
  })

  it("processes tracks normally when fetchMeta is on", async () => {
    m.findRoom.mockResolvedValue(baseRoom({ fetchMeta: true }))
    m.getRoomCurrent
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ title: "Actual Song" })

    await handleRoomNowPlayingData({ context, roomId: "r1", submission })

    expect(m.setRoomCurrent).toHaveBeenCalled()
    expect(m.addTrackToRoomPlaylist).toHaveBeenCalled()
    expect(emit).toHaveBeenCalledWith("r1", "TRACK_CHANGED", expect.anything())
  })

  it("processes tracks for jukebox rooms even when fetchMeta is off", async () => {
    m.findRoom.mockResolvedValue(baseRoom({ type: "jukebox", fetchMeta: false }))
    m.getRoomCurrent
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ title: "Actual Song" })

    await handleRoomNowPlayingData({ context, roomId: "r1", submission })

    expect(m.setRoomCurrent).toHaveBeenCalled()
    expect(m.addTrackToRoomPlaylist).toHaveBeenCalled()
  })

  it("does not clear current on offline when in streaming mode", async () => {
    m.findRoom.mockResolvedValue(baseRoom({ fetchMeta: false }))

    await handleRoomNowPlayingData({ context, roomId: "r1" })

    expect(m.clearRoomCurrent).not.toHaveBeenCalled()
    expect(emit).toHaveBeenCalledWith("r1", "MEDIA_SOURCE_STATUS_CHANGED", {
      roomId: "r1",
      status: "offline",
      sourceType: "radio",
      error: undefined,
    })
  })

  it("reports a stream that is on air without a track as online", async () => {
    m.findRoom.mockResolvedValue(baseRoom({ fetchMeta: true }))

    await handleRoomNowPlayingData({ context, roomId: "r1", onAir: true })

    expect(m.clearRoomCurrent).toHaveBeenCalled()
    expect(emit).toHaveBeenCalledWith(
      "r1",
      "MEDIA_SOURCE_STATUS_CHANGED",
      expect.objectContaining({ status: "online" }),
    )
  })

  it("clears current on offline when track detection is on", async () => {
    m.findRoom.mockResolvedValue(baseRoom({ fetchMeta: true }))

    await handleRoomNowPlayingData({ context, roomId: "r1" })

    expect(m.clearRoomCurrent).toHaveBeenCalled()
  })
})

describe("handleRoomNowPlayingData — live room type", () => {
  const emit = vi.fn()
  const context = {
    systemEvents: { emit },
    redis: {
      pubClient: { get: vi.fn(), publish: vi.fn() },
      subClient: {},
    },
  } as unknown as AppContext

  const submission = {
    trackId: "track-abc",
    sourceType: "rtmp" as const,
    title: "Actual Song",
    artist: "Actual Artist",
    album: "Actual Album",
    stationMeta: { title: "Actual Song|Actual Artist|Actual Album", bitrate: "128" },
  }

  beforeEach(() => {
    vi.clearAllMocks()
    m.getRoomCurrent.mockResolvedValue(null)
    m.setRoomCurrent.mockResolvedValue(undefined)
    m.addTrackToRoomPlaylist.mockResolvedValue(undefined)
    m.getQueue.mockResolvedValue([])
    m.getDispatchedTrack.mockResolvedValue(null)
    m.clearDispatchedTrack.mockResolvedValue(undefined)
    m.writeJsonToHset.mockResolvedValue(undefined)
    emit.mockResolvedValue(undefined)
  })

  it("does not emit stream status from metadata for live rooms (webhook is authoritative)", async () => {
    m.findRoom.mockResolvedValue(baseRoom({ type: "live", fetchMeta: false }))

    await handleRoomNowPlayingData({ context, roomId: "r1", submission })

    expect(emit).not.toHaveBeenCalled()
  })

  it("returns early when fetchMeta is off for a live room — no track processing", async () => {
    m.findRoom.mockResolvedValue(baseRoom({ type: "live", fetchMeta: false }))

    const result = await handleRoomNowPlayingData({ context, roomId: "r1", submission })

    expect(result).toBeNull()
    expect(m.setRoomCurrent).not.toHaveBeenCalled()
    expect(m.addTrackToRoomPlaylist).not.toHaveBeenCalled()
  })

  it("does not emit offline status from handler for live rooms (webhook is authoritative)", async () => {
    m.findRoom.mockResolvedValue(baseRoom({ type: "live", fetchMeta: false }))

    await handleRoomNowPlayingData({ context, roomId: "r1" })

    expect(emit).not.toHaveBeenCalled()
  })
})

describe("handleRoomNowPlayingData — artworkStreamingOnly", () => {
  const emit = vi.fn()
  const context = {
    systemEvents: { emit },
    redis: {
      pubClient: { get: vi.fn(), publish: vi.fn() },
      subClient: {},
    },
  } as unknown as AppContext

  const submission = {
    trackId: "track-abc",
    sourceType: "shoutcast" as const,
    title: "Actual Song",
    artist: "Actual Artist",
    album: "Actual Album",
    stationMeta: { title: "Actual Song|Actual Artist|Actual Album", bitrate: "128" },
  }

  beforeEach(() => {
    vi.clearAllMocks()
    m.getRoomCurrent.mockResolvedValue(null)
    m.setRoomCurrent.mockResolvedValue(undefined)
    m.addTrackToRoomPlaylist.mockResolvedValue(undefined)
    m.getQueue.mockResolvedValue([])
    m.getDispatchedTrack.mockResolvedValue(null)
    m.clearDispatchedTrack.mockResolvedValue(undefined)
    m.writeJsonToHset.mockResolvedValue(undefined)
    emit.mockResolvedValue(undefined)
  })

  it("uses room artwork when artworkStreamingOnly is false (default)", async () => {
    m.findRoom.mockResolvedValue(baseRoom({ fetchMeta: true, artwork: "room.png" }))
    m.getRoomCurrent
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ title: "Actual Song" })

    await handleRoomNowPlayingData({ context, roomId: "r1", submission })

    const meta = m.setRoomCurrent.mock.calls[0][0].meta
    expect(meta.artwork).toBe("room.png")
  })

  it("skips room artwork when artworkStreamingOnly is true and track detection is on", async () => {
    m.findRoom.mockResolvedValue(
      baseRoom({ fetchMeta: true, artwork: "room.png", artworkStreamingOnly: true }),
    )
    m.getRoomCurrent
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ title: "Actual Song" })

    await handleRoomNowPlayingData({ context, roomId: "r1", submission })

    const meta = m.setRoomCurrent.mock.calls[0][0].meta
    expect(meta.artwork).not.toBe("room.png")
  })
})

describe("handleRoomNowPlayingData — bridge/shoutcast same-play dedup", () => {
  const emit = vi.fn()
  const context = {
    systemEvents: { emit },
    redis: {
      pubClient: { get: vi.fn(), publish: vi.fn() },
      subClient: {},
    },
  } as unknown as AppContext

  const shoutcastSubmission = {
    trackId: "shoutcast-hash",
    sourceType: "shoutcast" as const,
    title: "Melt!",
    artist: "Modern Love Child",
    album: "Album",
    stationMeta: { title: "Melt! | Modern Love Child | Album", bitrate: "128" },
  }

  beforeEach(() => {
    vi.clearAllMocks()
    m.setRoomCurrent.mockResolvedValue(undefined)
    m.addTrackToRoomPlaylist.mockResolvedValue(undefined)
    m.getQueue.mockResolvedValue([])
    m.getDispatchedTrack.mockResolvedValue(null)
    m.clearDispatchedTrack.mockResolvedValue(undefined)
    m.writeJsonToHset.mockResolvedValue(undefined)
    emit.mockResolvedValue(undefined)
  })

  it("does not add a second playlist row when ICY re-submits after queue-stamped catalog mediaSource", async () => {
    m.findRoom.mockResolvedValue(
      baseRoom({
        fetchMeta: true,
        type: "radio",
        playbackControllerId: "bridge",
        playbackMode: "app-controlled",
      }),
    )
    m.getRoomCurrent.mockResolvedValue({
      stationMeta: { title: "Melt! | Modern Love Child | Album" },
      nowPlaying: {
        title: "Melt!",
        track: {
          id: "spotify-id",
          title: "Melt!",
          artists: [{ id: "a", title: "Modern Love Child", urls: [] }],
          album: {
            id: "",
            title: "Album",
            urls: [],
            artists: [],
            releaseDate: "",
            releaseDatePrecision: "year",
            totalTracks: 0,
            label: "",
            images: [],
          },
          duration: 0,
          trackNumber: 0,
          discNumber: 0,
          explicit: false,
          popularity: 0,
          urls: [],
        },
        mediaSource: { type: "spotify", trackId: "spotify-id" },
        addedAt: 1,
        addedBy: { userId: "u1", username: "dj" },
      },
    })

    const result = await handleRoomNowPlayingData({
      context,
      roomId: "r1",
      submission: shoutcastSubmission,
    })

    expect(result).toBeNull()
    expect(m.addTrackToRoomPlaylist).not.toHaveBeenCalled()
    expect(m.setRoomCurrent).not.toHaveBeenCalled()
  })

  it("does not fuzzy-dedupe when current is also shoutcast (title match alone is not enough)", async () => {
    m.findRoom.mockResolvedValue(
      baseRoom({
        fetchMeta: true,
        type: "radio",
        playbackControllerId: "bridge",
        playbackMode: "app-controlled",
      }),
    )
    // Different trackId, both shoutcast → must not collapse via catalog→stream fuzzy path
    m.getRoomCurrent
      .mockResolvedValueOnce({
        stationMeta: { title: "Other Song | Other Artist | Album" },
        nowPlaying: {
          title: "Melt!",
          track: {
            id: "other-hash",
            title: "Melt!",
            artists: [{ id: "a", title: "Modern Love Child", urls: [] }],
            album: {
              id: "",
              title: "Album",
              urls: [],
              artists: [],
              releaseDate: "",
              releaseDatePrecision: "year",
              totalTracks: 0,
              label: "",
              images: [],
            },
            duration: 0,
            trackNumber: 0,
            discNumber: 0,
            explicit: false,
            popularity: 0,
            urls: [],
          },
          mediaSource: { type: "shoutcast", trackId: "other-hash" },
          addedAt: 1,
        },
      })
      .mockResolvedValueOnce({ title: "Melt!" })

    await handleRoomNowPlayingData({
      context,
      roomId: "r1",
      submission: shoutcastSubmission,
    })

    expect(m.addTrackToRoomPlaylist).toHaveBeenCalled()
  })

  it("records one playlist row when device now-playing and ICY submit the same song together", async () => {
    m.findRoom.mockResolvedValue(baseRoom({ fetchMeta: true, type: "radio" }))
    let stored: unknown = null
    m.getRoomCurrent.mockImplementation(async () => stored)
    m.setRoomCurrent.mockImplementation(async ({ meta }: { meta: unknown }) => {
      stored = meta
    })
    m.getQueue.mockResolvedValue([
      {
        title: "Melt!",
        track: {
          id: "spotify-id",
          title: "Melt!",
          artists: [{ id: "a", title: "Modern Love Child", urls: [] }],
          album: {
            id: "",
            title: "Album",
            urls: [],
            artists: [],
            releaseDate: "",
            releaseDatePrecision: "year",
            totalTracks: 0,
            label: "",
            images: [],
          },
          duration: 0,
          trackNumber: 0,
          discNumber: 0,
          explicit: false,
          popularity: 0,
          urls: [],
        },
        mediaSource: { type: "spotify", trackId: "spotify-id" },
        addedAt: 111,
      },
    ])

    await Promise.all([
      handleRoomNowPlayingData({
        context,
        roomId: "r1",
        submission: {
          trackId: "Modern Love Child-Melt!-Album",
          sourceType: "rtmp",
          title: "Melt!",
          artist: "Modern Love Child",
          album: "Album",
        },
      }),
      handleRoomNowPlayingData({
        context,
        roomId: "r1",
        submission: shoutcastSubmission,
      }),
      handleRoomNowPlayingData({
        context,
        roomId: "r1",
        submission: {
          trackId: "Modern Love Child-Melt!",
          sourceType: "rtmp",
          title: "Melt!",
          artist: "Modern Love Child",
        },
      }),
    ])

    expect(m.addTrackToRoomPlaylist).toHaveBeenCalledTimes(1)
    expect(m.addTrackToRoomPlaylist.mock.calls[0][0].item.addedAt).toBe(111)
    expect(m.addTrackToRoomPlaylist.mock.calls[0][0].item.track.id).toBe("spotify-id")
    const trackChanged = emit.mock.calls.filter((call) => call[1] === "TRACK_CHANGED")
    expect(trackChanged).toHaveLength(1)
  })

  it("does not add another row when ICY gains an album field", async () => {
    m.findRoom.mockResolvedValue(
      baseRoom({ fetchMeta: true, type: "radio", playbackControllerId: "bridge" }),
    )
    m.getRoomCurrent.mockResolvedValue({
      stationMeta: { title: "Melt! | Modern Love Child" },
      nowPlaying: {
        title: "Melt!",
        track: {
          id: "hash-short",
          title: "Melt!",
          artists: [{ id: "a", title: "Modern Love Child", urls: [] }],
          album: {
            id: "",
            title: "",
            urls: [],
            artists: [],
            releaseDate: "",
            releaseDatePrecision: "year",
            totalTracks: 0,
            label: "",
            images: [],
          },
          duration: 0,
          trackNumber: 0,
          discNumber: 0,
          explicit: false,
          popularity: 0,
          urls: [],
        },
        mediaSource: { type: "shoutcast", trackId: "hash-short" },
        addedAt: 1,
      },
    })

    await handleRoomNowPlayingData({
      context,
      roomId: "r1",
      submission: {
        ...shoutcastSubmission,
        trackId: "hash-with-album",
        stationMeta: { title: "Melt! | Modern Love Child | Album", bitrate: "128" },
      },
    })

    expect(m.addTrackToRoomPlaylist).not.toHaveBeenCalled()
    expect(emit).not.toHaveBeenCalledWith("r1", "TRACK_CHANGED", expect.anything())
  })

  it("does not add an unattributed second row when a follow-up report uses a joined artist list", async () => {
    m.findRoom.mockResolvedValue(
      baseRoom({
        fetchMeta: true,
        type: "radio",
        playbackControllerId: "bridge",
        playbackMode: "app-controlled",
      }),
    )
    let stored: unknown = null
    m.getRoomCurrent.mockImplementation(async () => stored)
    m.setRoomCurrent.mockImplementation(async ({ meta }: { meta: unknown }) => {
      stored = meta
    })
    const queued = {
      title: "Melt!",
      track: {
        id: "spotify-id",
        title: "Melt!",
        artists: [
          { id: "a", title: "Modern Love Child", urls: [] },
          { id: "b", title: "Guest Singer", urls: [] },
        ],
        album: {
          id: "",
          title: "Album",
          urls: [],
          artists: [],
          releaseDate: "",
          releaseDatePrecision: "year",
          totalTracks: 0,
          label: "",
          images: [],
        },
        duration: 0,
        trackNumber: 0,
        discNumber: 0,
        explicit: false,
        popularity: 0,
        urls: [],
      },
      mediaSource: { type: "spotify", trackId: "spotify-id" },
      addedAt: 111,
      addedBy: { userId: "u1", username: "dj" },
    }
    let queue = [queued]
    m.getQueue.mockImplementation(async () => queue)
    m.removeFromQueue.mockImplementation(async () => {
      queue = []
    })
    let dispatched: typeof queued | null = queued
    m.getDispatchedTrack.mockImplementation(async () => dispatched)
    m.clearDispatchedTrack.mockImplementation(async () => {
      dispatched = null
    })

    await handleRoomNowPlayingData({
      context,
      roomId: "r1",
      submission: shoutcastSubmission,
    })
    await handleRoomNowPlayingData({
      context,
      roomId: "r1",
      submission: {
        trackId: "Modern Love Child, Guest Singer-Melt!-Album",
        sourceType: "rtmp",
        title: "Melt!",
        artist: "Modern Love Child, Guest Singer",
        album: "Album",
      },
    })

    expect(m.addTrackToRoomPlaylist).toHaveBeenCalledTimes(1)
    expect(m.addTrackToRoomPlaylist.mock.calls[0][0].item.addedBy).toEqual({
      userId: "u1",
      username: "dj",
    })
  })

  it("does not add an unattributed second row when the device post arrives before ICY", async () => {
    m.findRoom.mockResolvedValue(
      baseRoom({
        fetchMeta: true,
        type: "radio",
        playbackControllerId: "bridge",
        playbackMode: "app-controlled",
      }),
    )
    let stored: unknown = null
    m.getRoomCurrent.mockImplementation(async () => stored)
    m.setRoomCurrent.mockImplementation(async ({ meta }: { meta: unknown }) => {
      stored = meta
    })
    const queued = {
      title: "Melt!",
      track: {
        id: "spotify-id",
        title: "Melt!",
        artists: [
          { id: "a", title: "Modern Love Child", urls: [] },
          { id: "b", title: "Guest Singer", urls: [] },
        ],
        album: {
          id: "",
          title: "Album",
          urls: [],
          artists: [],
          releaseDate: "",
          releaseDatePrecision: "year",
          totalTracks: 0,
          label: "",
          images: [],
        },
        duration: 0,
        trackNumber: 0,
        discNumber: 0,
        explicit: false,
        popularity: 0,
        urls: [],
      },
      mediaSource: { type: "spotify", trackId: "spotify-id" },
      addedAt: 111,
      addedBy: { userId: "u1", username: "dj" },
    }
    let queue = [queued]
    m.getQueue.mockImplementation(async () => queue)
    m.removeFromQueue.mockImplementation(async () => {
      queue = []
    })
    let dispatched: typeof queued | null = queued
    m.getDispatchedTrack.mockImplementation(async () => dispatched)
    m.clearDispatchedTrack.mockImplementation(async () => {
      dispatched = null
    })

    await handleRoomNowPlayingData({
      context,
      roomId: "r1",
      submission: {
        trackId: "Modern Love Child, Guest Singer-Melt!-Album",
        sourceType: "rtmp",
        title: "Melt!",
        artist: "Modern Love Child, Guest Singer",
        album: "Album",
      },
    })
    await handleRoomNowPlayingData({
      context,
      roomId: "r1",
      submission: {
        ...shoutcastSubmission,
        artist: "Modern Love Child, Guest Singer",
        stationMeta: {
          title: "Melt! | Modern Love Child, Guest Singer | Album",
          bitrate: "128",
        },
      },
    })

    expect(m.addTrackToRoomPlaylist).toHaveBeenCalledTimes(1)
    expect(m.addTrackToRoomPlaylist.mock.calls[0][0].item.addedBy).toEqual({
      userId: "u1",
      username: "dj",
    })
  })

  it("still records the next song when its title differs from the current play", async () => {
    m.findRoom.mockResolvedValue(
      baseRoom({
        fetchMeta: true,
        type: "radio",
        playbackControllerId: "bridge",
        playbackMode: "app-controlled",
      }),
    )
    m.getRoomCurrent.mockResolvedValue({
      stationMeta: { title: "Melt! | Modern Love Child | Album" },
      nowPlaying: {
        title: "Melt!",
        track: {
          id: "spotify-id",
          title: "Melt!",
          artists: [{ id: "a", title: "Modern Love Child", urls: [] }],
          album: {
            id: "",
            title: "Album",
            urls: [],
            artists: [],
            releaseDate: "",
            releaseDatePrecision: "year",
            totalTracks: 0,
            label: "",
            images: [],
          },
          duration: 0,
          trackNumber: 0,
          discNumber: 0,
          explicit: false,
          popularity: 0,
          urls: [],
        },
        mediaSource: { type: "spotify", trackId: "spotify-id" },
        addedAt: 111,
        addedBy: { userId: "u1", username: "dj" },
        playedAt: 222,
      },
    })
    m.getQueue.mockResolvedValue([])
    m.getDispatchedTrack.mockResolvedValue(null)
    m.getRoomCurrent
      .mockResolvedValueOnce({
        stationMeta: { title: "Melt! | Modern Love Child | Album" },
        nowPlaying: {
          title: "Melt!",
          track: {
            id: "spotify-id",
            title: "Melt!",
            artists: [{ id: "a", title: "Modern Love Child", urls: [] }],
            album: {
              id: "",
              title: "Album",
              urls: [],
              artists: [],
              releaseDate: "",
              releaseDatePrecision: "year",
              totalTracks: 0,
              label: "",
              images: [],
            },
            duration: 0,
            trackNumber: 0,
            discNumber: 0,
            explicit: false,
            popularity: 0,
            urls: [],
          },
          mediaSource: { type: "spotify", trackId: "spotify-id" },
          addedAt: 111,
          addedBy: { userId: "u1", username: "dj" },
          playedAt: 222,
        },
      })
      .mockResolvedValueOnce({ title: "Other Song" })

    await handleRoomNowPlayingData({
      context,
      roomId: "r1",
      submission: {
        trackId: "other-hash",
        sourceType: "shoutcast",
        title: "Other Song",
        artist: "Other Artist",
        album: "Other Album",
        stationMeta: { title: "Other Song | Other Artist | Other Album", bitrate: "128" },
      },
    })

    expect(m.addTrackToRoomPlaylist).toHaveBeenCalledTimes(1)
    expect(m.addTrackToRoomPlaylist.mock.calls[0][0].item.track.title).toBe("Other Song")
  })

  it("does not add another row when the device post gains an album", async () => {
    m.findRoom.mockResolvedValue(baseRoom({ fetchMeta: true, type: "live" }))
    m.getRoomCurrent.mockResolvedValue({
      nowPlaying: {
        title: "Melt!",
        track: {
          id: "Modern Love Child-Melt!",
          title: "Melt!",
          artists: [{ id: "a", title: "Modern Love Child", urls: [] }],
          album: {
            id: "unknown",
            title: "",
            urls: [],
            artists: [],
            releaseDate: "",
            releaseDatePrecision: "year",
            totalTracks: 0,
            label: "",
            images: [],
          },
          duration: 0,
          trackNumber: 0,
          discNumber: 0,
          explicit: false,
          popularity: 0,
          urls: [],
        },
        mediaSource: { type: "rtmp", trackId: "Modern Love Child-Melt!" },
        addedAt: 1,
      },
    })

    await handleRoomNowPlayingData({
      context,
      roomId: "r1",
      submission: {
        trackId: "Modern Love Child-Melt!-Album",
        sourceType: "rtmp",
        title: "Melt!",
        artist: "Modern Love Child",
        album: "Album",
      },
    })

    expect(m.addTrackToRoomPlaylist).not.toHaveBeenCalled()
    expect(emit).not.toHaveBeenCalledWith("r1", "TRACK_CHANGED", expect.anything())
  })
})
