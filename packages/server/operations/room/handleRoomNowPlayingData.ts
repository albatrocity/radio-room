import {
  PUBSUB_METADATA_SOURCE_AUTH_ERROR,
  PUBSUB_METADATA_SOURCE_RATE_LIMIT_ERROR,
} from "../../lib/constants"
import {
  MetadataSourceError,
  AppContext,
  QueueItem,
  Room,
  Station,
  MediaSourceSubmission,
  MetadataSourceTrack,
  MetadataSourceTrackData,
} from "@repo/types"
import type { MetadataSourceType } from "@repo/types/TrackSource"
import {
  addTrackToRoomPlaylist,
  buildQueueChangedData,
  clearDispatchedTrack,
  clearRoomCurrent,
  findRoom,
  getDispatchedTrack,
  getQueue,
  getQueueWithDispatched,
  getRoomCurrent,
  removeFromQueue,
  setRoomCurrent,
} from "../data"
import { writeJsonToHset } from "../data/utils"
import { AdapterService } from "../../services/AdapterService"
import { isStreamingMode } from "../../lib/streamingMode"
import {
  hasListenableStream,
  isAppControlledPlayback,
  isHybridRadioRoom,
} from "../../lib/roomTypeHelpers"
import { acquireNowPlayingLock, runNowPlayingTurn } from "./nowPlayingTurn"

type HandleRoomNowPlayingDataParams = {
  context: AppContext
  roomId: string
  submission?: MediaSourceSubmission
  error?: string
  /** With no submission: the stream is up, but it names no track. */
  onAir?: boolean
}

/**
 * Central handler for media data from MediaSources.
 *
 * This function:
 * 1. Checks if the track is new (using Redis as source of truth)
 * 2. Enriches with MetadataSource if needed (based on room config)
 * 3. Constructs a QueueItem
 * 4. Enriches with queue data (addedBy, addedAt)
 * 5. Persists to Redis
 * 6. Updates playlist/queue
 * 7. Emits events via SystemEvents
 */
/**
 * Serialize a room's now-playing transition, then emit.
 * Events flush after the turn releases so a plugin handler can submit the
 * next track without deadlocking on this room's turn.
 */
export default async function handleRoomNowPlayingData(params: HandleRoomNowPlayingDataParams) {
  const pending: Array<() => Promise<void>> = []
  const context = deferSystemEventEmits(params.context, pending)
  try {
    return await runNowPlayingTurn(params.roomId, async () => {
      const release = await acquireNowPlayingLock(context, params.roomId)
      if (!release) return null
      try {
        return await persistRoomNowPlaying({ ...params, context })
      } finally {
        await release()
      }
    })
  } finally {
    for (const flush of pending) {
      await flush()
    }
  }
}

function deferSystemEventEmits(
  context: AppContext,
  pending: Array<() => Promise<void>>,
): AppContext {
  const systemEvents = context.systemEvents
  if (!systemEvents) return context
  return {
    ...context,
    systemEvents: {
      isEmittingToPlugins: (roomId) => systemEvents.isEmittingToPlugins?.(roomId) ?? false,
      emit: async (roomId, event, data) => {
        pending.push(() => systemEvents.emit(roomId, event, data))
      },
    },
  }
}

async function persistRoomNowPlaying({
  context,
  roomId,
  submission,
  error,
  onAir,
}: HandleRoomNowPlayingDataParams) {
  const room = await findRoom({ context, roomId })

  // Hybrid radio: Shoutcast/ICY is authoritative; ignore RTMP sidecar metadata.
  if (submission && isHybridRadioRoom(room) && submission.sourceType === "rtmp") {
    return null
  }

  // Determine source type for status events
  const sourceType = hasListenableStream(room)
    ? (room!.type as "radio" | "live")
    : ("jukebox" as const)

  // Handle no submission (offline, error, or on air without a track)
  if (!submission) {
    if (!isStreamingMode(room)) {
      await clearRoomCurrent({ context, roomId })
    }

    // For live rooms, stream health (MediaMTX webhook) is the sole authority
    // for online/offline status. NOW_PLAYING_CHANGED only clears metadata.
    if (room?.type !== "live" && context.systemEvents) {
      const status = error ? "error" : onAir ? "online" : "offline"
      await context.systemEvents.emit(roomId, "MEDIA_SOURCE_STATUS_CHANGED", {
        roomId,
        status,
        sourceType,
        ...(isHybridRadioRoom(room) ? { streamTransport: "shoutcast" as const } : {}),
        error,
      })
    }
    return null
  }

  // Check if this is the same track as currently playing
  const current = await getRoomCurrent({ context, roomId })
  if (isSameTrack(current, submission, room)) {
    console.log(
      `[handleRoomNowPlayingData] Same track detected, skipping processing for room ${roomId}`,
    )
    // The station has caught up with a song the device reported first
    if (submission.stationMeta && submission.stationMeta.title !== current?.stationMeta?.title) {
      await saveStationMeta(context, roomId, submission.stationMeta)
    }
    return null
  }

  // Store station meta if provided
  if (submission.stationMeta) {
    await saveStationMeta(context, roomId, submission.stationMeta)
  }

  // In streaming mode, skip all track processing. For non-live rooms
  // the stream-online status is still emitted so clients know audio is
  // available. Live rooms rely on the stream health webhook instead.
  if (isStreamingMode(room)) {
    if (room?.type !== "live" && context.systemEvents) {
      await context.systemEvents.emit(roomId, "MEDIA_SOURCE_STATUS_CHANGED", {
        roomId,
        status: "online" as const,
        sourceType,
        ...(isHybridRadioRoom(room) ? { streamTransport: "shoutcast" as const } : {}),
        bitrate: submission.stationMeta?.bitrate
          ? Number(submission.stationMeta.bitrate)
          : undefined,
      })
    }
    return null
  }

  // Determine the track data to use (enriched or raw)
  const { track, metadataSource, metadataSources } = await resolveTrackData(
    context,
    room,
    submission,
  )

  // Get queue to determine DJ (who added the track)
  const queue = await getQueue({ context, roomId })

  let queuedTrack: QueueItem | undefined
  let queueMatchSource: "queue" | "dispatched" | undefined

  if (isAppControlledPlayback(room)) {
    const dispatched = await getDispatchedTrack({ context, roomId })
    if (
      dispatched &&
      itemMatchesQueuedSubmission(dispatched, {
        submission,
        track,
        metadataSources,
        isRadioRoom: hasListenableStream(room),
      })
    ) {
      queuedTrack = dispatched
      queueMatchSource = "dispatched"
    }
  }

  if (!queuedTrack) {
    const fromQueue = findQueuedTrack({
      queue,
      submission,
      track,
      metadataSources,
      isRadioRoom: hasListenableStream(room),
    })
    if (fromQueue) {
      queuedTrack = fromQueue
      queueMatchSource = "queue"
    }
  }

  const trackDj = queuedTrack?.addedBy

  // Prefer search-time queue item track (artwork/urls) over raw ICY fallback
  const hydratedTrack = queuedTrack?.track ?? track
  const hydratedMetadataSource = queuedTrack?.metadataSource ?? metadataSource
  const hydratedMetadataSources = {
    ...metadataSources,
    ...queuedTrack?.metadataSources,
  }

  // Construct QueueItem
  const nowPlaying: QueueItem = {
    title: hydratedTrack.title,
    track: hydratedTrack,
    mediaSource: queuedTrack?.mediaSource ?? {
      type: submission.sourceType,
      trackId: submission.trackId,
    },
    metadataSource: hydratedMetadataSource,
    metadataSources: hydratedMetadataSources,
    addedAt: queuedTrack?.addedAt ?? Date.now(),
    addedBy: trackDj,
    addedDuring: queuedTrack ? "queue" : "nowPlaying",
    playedAt: Date.now(),
    ...(queuedTrack?.pin ? { pin: queuedTrack.pin } : {}),
  }

  // Build complete RoomMeta
  const completeMeta = {
    nowPlaying,
    dj: trackDj,
    title: track.title,
    artist: track.artists?.map((a: { title: string }) => a.title).join(", "),
    album: track.album?.title,
    track: track.title,
    artwork: (room?.artworkStreamingOnly ? undefined : room?.artwork) || track.album?.images?.[0]?.url,
    lastUpdatedAt: Date.now().toString(),
    // A device reports a song before the station does. Keep the station's last title, so a poll
    // that still reads it is not taken for a new play.
    stationMeta: submission.stationMeta ?? current?.stationMeta,
    release: nowPlaying,
  }

  // Save to Redis
  await setRoomCurrent({ context, roomId, meta: completeMeta })
  const updatedCurrent = await getRoomCurrent({ context, roomId })

  // Emit events
  if (context.systemEvents) {
    await context.systemEvents.emit(roomId, "TRACK_CHANGED", {
      roomId,
      track: nowPlaying,
      meta: updatedCurrent,
    })

    // Live rooms rely on the stream health webhook for status; skip here.
    if (room?.type !== "live") {
      await context.systemEvents.emit(roomId, "MEDIA_SOURCE_STATUS_CHANGED", {
        roomId,
        status: "online" as const,
        sourceType,
        ...(isHybridRadioRoom(room) ? { streamTransport: "shoutcast" as const } : {}),
        bitrate:
          hasListenableStream(room) && submission.stationMeta?.bitrate
            ? Number(submission.stationMeta.bitrate)
            : undefined,
      })
    }
  }

  // Add to playlist (pins only hold the live queue, ADR 0198)
  const playlistBase: QueueItem = { ...nowPlaying }
  delete playlistBase.pin
  const playlistItem: QueueItem = queuedTrack
    ? { ...playlistBase, addedAt: queuedTrack.addedAt, playedAt: Date.now() }
    : playlistBase

  await addTrackToRoomPlaylist({ context, roomId, item: playlistItem })

  if (context.systemEvents) {
    let trackToEmit = playlistItem
    if (context.pluginRegistry) {
      trackToEmit = await context.pluginRegistry.augmentPlaylistItem(roomId, playlistItem)
    }
    await context.systemEvents.emit(roomId, "PLAYLIST_TRACK_ADDED", {
      roomId,
      track: trackToEmit,
    })
  }

  // Remove from queue if it was still in the ordered queue (not already popped for app-controlled dispatch)
  if (queuedTrack && queueMatchSource === "queue") {
    const trackKey = `${queuedTrack.mediaSource.type}:${queuedTrack.mediaSource.trackId}`
    await removeFromQueue({ context, roomId, trackId: trackKey })

    // Emit QUEUE_CHANGED event after removing track
    if (context.systemEvents) {
      const payload = await buildQueueChangedData({
        roomId,
        context,
        appControlled: isAppControlledPlayback(room),
      })
      await context.systemEvents.emit(roomId, "QUEUE_CHANGED", payload)
    }
  }

  if (queueMatchSource === "dispatched") {
    await clearDispatchedTrack({ context, roomId })
    if (context.systemEvents && isAppControlledPlayback(room)) {
      const payload = await buildQueueChangedData({
        roomId,
        context,
        appControlled: true,
      })
      await context.systemEvents.emit(roomId, "QUEUE_CHANGED", payload)
    }
  }
}

async function saveStationMeta(context: AppContext, roomId: string, stationMeta: Station) {
  await writeJsonToHset({
    context,
    setKey: `room:${roomId}:current`,
    attributes: { stationMeta: JSON.stringify(stationMeta) },
  })
}

const STREAM_MEDIA_SOURCE_TYPES = new Set(["shoutcast", "rtmp"])
const CATALOG_MEDIA_SOURCE_TYPES = new Set(["spotify", "tidal", "youtube", "local"])

function isStreamMediaSourceType(type: string | undefined): boolean {
  return !!type && STREAM_MEDIA_SOURCE_TYPES.has(type)
}

function isCatalogMediaSourceType(type: string | undefined): boolean {
  return !!type && CATALOG_MEDIA_SOURCE_TYPES.has(type)
}

/**
 * Check if the incoming submission is the same as currently playing.
 */
function isSameTrack(
  current: Awaited<ReturnType<typeof getRoomCurrent>>,
  submission: MediaSourceSubmission,
  room: Room | null | undefined,
): boolean {
  if (!current?.nowPlaying?.mediaSource) {
    return false
  }

  const sameMediaSource =
    current.nowPlaying.mediaSource.type === submission.sourceType &&
    current.nowPlaying.mediaSource.trackId === submission.trackId

  if (sameMediaSource) {
    // For stream-backed rooms, also verify station title when both sides have it
    if (hasListenableStream(room) && submission.stationMeta?.title && current?.stationMeta?.title) {
      return current.stationMeta.title === submission.stationMeta.title
    }
    return true
  }

  // Bridge/app-controlled: queue stamps catalog mediaSource (spotify/youtube/…) while
  // Shoutcast/ICY or the device now-playing post later re-submits as shoutcast/rtmp.
  if (
    isCatalogMediaSourceType(current.nowPlaying.mediaSource.type) &&
    isStreamMediaSourceType(submission.sourceType)
  ) {
    if (
      submission.stationMeta?.title &&
      current.stationMeta?.title &&
      current.stationMeta.title === submission.stationMeta.title
    ) {
      return true
    }
    return sameTitleAndArtist(
      current.nowPlaying.track?.title,
      current.nowPlaying.track?.artists?.[0]?.title,
      submission.title,
      submission.artist,
      current.nowPlaying.track?.artists?.map((artist: { title?: string }) => artist.title),
    )
  }

  // Two stream reports of one play: device now-playing (rtmp, id is artist-title-album)
  // and ICY (shoutcast, id is a hash of the raw title) arrive as different media ids.
  // A station title that names a different song still starts a new play.
  if (
    isStreamMediaSourceType(current.nowPlaying.mediaSource.type) &&
    isStreamMediaSourceType(submission.sourceType)
  ) {
    const currentStation = current.stationMeta?.title
    const nextStation = submission.stationMeta?.title
    if (currentStation && nextStation) {
      const unchanged = sameStationPlay(currentStation, nextStation)
      // The kept title names the current song only if the station reported that song. After a
      // device report it is the station's last title: unchanged means the station is behind.
      if (unchanged || current.nowPlaying.mediaSource.type === "shoutcast") return unchanged
    }
    return sameTitleAndArtist(
      current.nowPlaying.track?.title,
      current.nowPlaying.track?.artists?.[0]?.title,
      submission.title,
      submission.artist,
      current.nowPlaying.track?.artists?.map((artist: { title?: string }) => artist.title),
    )
  }

  return false
}

/** Drop parenthetical suffixes so "Song" and "Song (Remastered)" are one play. */
function normalizePlayLabel(value: string | undefined | null): string {
  if (!value) return ""
  return value
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/[’']/g, "'")
    .replace(/\s+/g, " ")
    .trim()
}

function splitArtistNames(value: string): string[] {
  return value
    .split(/\s*(?:,|&|\/|\bfeat\.?\b|\bfeaturing\b|\bft\.?\b|\bx\b)\s*/i)
    .map((part) => part.trim())
    .filter(Boolean)
}

/**
 * Device posts and macOS Now Playing often send the joined artist list
 * ("A, B"), while the queued row and ICY usually name the first artist.
 * Queue matching already treats those as the same song; same-play matching
 * has to as well, or the follow-up is written again without the DJ.
 */
function artistsCompatible(
  currentArtist: string | undefined,
  nextArtist: string | undefined,
  currentArtistNames: Array<string | undefined> = [],
): boolean {
  const artistA = normalizePlayLabel(currentArtist)
  const artistB = normalizePlayLabel(nextArtist)
  // One side has not filled the artist in yet (device post, then ICY).
  if (!artistA || !artistB) return true
  if (artistA === artistB) return true
  if (artistA.includes(artistB) || artistB.includes(artistA)) return true

  const namesA = new Set(
    [artistA, ...currentArtistNames.map((name) => normalizePlayLabel(name))]
      .filter(Boolean)
      .flatMap((name) => [name, ...splitArtistNames(name)]),
  )
  const namesB = [artistB, ...splitArtistNames(artistB)]
  return namesB.some(
    (name) =>
      namesA.has(name) ||
      [...namesA].some((known) => known.includes(name) || name.includes(known)),
  )
}

function sameTitleAndArtist(
  currentTitle: string | undefined,
  currentArtist: string | undefined,
  nextTitle: string | undefined,
  nextArtist: string | undefined,
  currentArtistNames: Array<string | undefined> = [],
): boolean {
  const titleA = normalizePlayLabel(currentTitle)
  const titleB = normalizePlayLabel(nextTitle)
  if (!titleA || !titleB || titleA !== titleB) return false
  return artistsCompatible(currentArtist, nextArtist, currentArtistNames)
}

function parsedStationLabels(raw: string): { title: string; artist: string } {
  const parts = raw.split("|").map((part) => part.trim())
  return { title: parts[0] ?? "", artist: parts[1] ?? "" }
}

/** Same song when ICY gains an album field; a different title|artist is a new play. */
function sameStationPlay(currentStation: string, nextStation: string): boolean {
  if (currentStation.trim() === nextStation.trim()) return true
  const current = parsedStationLabels(currentStation)
  const next = parsedStationLabels(nextStation)
  return sameTitleAndArtist(current.title, current.artist, next.title, next.artist)
}

type FindQueuedTrackParams = {
  queue: QueueItem[]
  submission: MediaSourceSubmission
  track: MetadataSourceTrack
  metadataSources?: Record<MetadataSourceType, MetadataSourceTrackData | undefined>
  isRadioRoom?: boolean
}

type MatchQueuedSubmissionParams = Pick<
  FindQueuedTrackParams,
  "submission" | "track" | "metadataSources" | "isRadioRoom"
>

/**
 * Whether a queue item matches the current media submission (same rules as {@link findQueuedTrack}).
 */
function itemMatchesQueuedSubmission(
  item: QueueItem,
  { submission, track, metadataSources, isRadioRoom }: MatchQueuedSubmissionParams,
): boolean {
  if (
    item.mediaSource.type === submission.sourceType &&
    item.mediaSource.trackId === submission.trackId
  ) {
    return true
  }

  if (metadataSources) {
    for (const [sourceType, sourceData] of Object.entries(metadataSources)) {
      if (!sourceData?.source?.trackId) continue
      if (
        item.mediaSource.type === sourceType &&
        item.mediaSource.trackId === sourceData.source.trackId
      ) {
        return true
      }
    }
  }

  if (isRadioRoom) {
    const submissionTitle = track.title.toLowerCase().trim()
    const submissionArtist = track.artists?.[0]?.title?.toLowerCase().trim() || ""
    const queuedTitle = item.track.title.toLowerCase().trim()
    const queuedArtist = item.track.artists?.[0]?.title?.toLowerCase().trim() || ""

    const titleMatch =
      queuedTitle.includes(submissionTitle) ||
      submissionTitle.includes(queuedTitle) ||
      queuedTitle === submissionTitle
    const artistMatch =
      queuedArtist.includes(submissionArtist) ||
      submissionArtist.includes(queuedArtist) ||
      queuedArtist === submissionArtist

    if (titleMatch && artistMatch) return true
  }

  return false
}

/**
 * Find a queued track that matches the current submission.
 *
 * Uses three matching strategies in order:
 * 1. Exact match by mediaSource type + trackId (jukebox mode)
 * 2. Match by metadataSource track IDs (radio mode - queued via Spotify, played via radio)
 * 3. Fuzzy match by title/artist (fallback for radio rooms)
 */
function findQueuedTrack({
  queue,
  submission,
  track,
  metadataSources,
  isRadioRoom,
}: FindQueuedTrackParams): QueueItem | undefined {
  if (!queue?.length) return undefined

  return queue.find((item) =>
    itemMatchesQueuedSubmission(item, {
      submission,
      track,
      metadataSources,
      isRadioRoom,
    }),
  )
}

type ResolveTrackDataResult = {
  track: MetadataSourceTrack
  metadataSource?: { type: MetadataSourceType; trackId: string }
  metadataSources?: Record<MetadataSourceType, MetadataSourceTrackData | undefined>
}

/**
 * Resolve track data - use enrichedTrack as primary if provided, but still fetch
 * from all configured MetadataSources to support user preferences.
 *
 * Fetches from all configured metadata sources in parallel.
 * The enrichedTrack (if provided) or first successful result populates `track`,
 * all successful results go in `metadataSources`.
 */
async function resolveTrackData(
  context: AppContext,
  room: Room | null | undefined,
  submission: MediaSourceSubmission,
): Promise<ResolveTrackDataResult> {
  const metadataSourceIds = room?.metadataSourceIds

  // If we have an enrichedTrack and no additional metadata sources configured,
  // just use what we have
  if (submission.enrichedTrack && (!metadataSourceIds || metadataSourceIds.length <= 1)) {
    return {
      track: submission.enrichedTrack,
      metadataSource: submission.metadataSource,
    }
  }

  // If no fetchMeta or no metadata sources configured, fall back to raw/enriched
  if (!room?.fetchMeta || !metadataSourceIds?.length) {
    if (submission.enrichedTrack) {
      return {
        track: submission.enrichedTrack,
        metadataSource: submission.metadataSource,
      }
    }
    return {
      track: createRawTrack(submission),
      metadataSource: undefined,
    }
  }

  // Build search parameters for structured search
  // This allows adapters to do smart matching on artist/title separately
  const searchParams: {
    id: string
    title: string
    artists: Array<{ id: string; title: string; urls: never[] }>
    album?: {
      id: string
      title: string
      urls: never[]
      artists: never[]
      releaseDate: string
      releaseDatePrecision: "year"
      totalTracks: number
      label: string
      images: never[]
    }
  } = {
    id: submission.trackId,
    title: submission.title,
    artists: submission.artist ? [{ id: "unknown", title: submission.artist, urls: [] }] : [],
    album: submission.album
      ? {
          id: "unknown",
          title: submission.album,
          urls: [],
          artists: [],
          releaseDate: "",
          releaseDatePrecision: "year",
          totalTracks: 0,
          label: "",
          images: [],
        }
      : undefined,
  }

  // Also build a simple query for sources that don't support searchByParams well
  const query = submission.artist
    ? (submission.artist + " " + submission.title).trim()
    : submission.title

  // Determine which source already provided enriched data (if any)
  const enrichedSourceType = submission.metadataSource?.type as MetadataSourceType | undefined

  // Get all metadata sources for the room
  const adapterService = new AdapterService(context)
  const metadataSources = await adapterService.getRoomMetadataSources(room.id)

  if (metadataSources.size === 0 && !submission.enrichedTrack) {
    return {
      track: createRawTrack(submission),
      metadataSource: undefined,
    }
  }

  // Fetch from sources that don't already have data (in parallel)
  const searchPromises = Array.from(metadataSources.entries())
    .filter(([sourceId]) => sourceId !== enrichedSourceType) // Skip the source that provided enrichedTrack
    .map(
      async ([sourceId, source]): Promise<{
        sourceId: string
        track: MetadataSourceTrack | null
        error?: Error
      }> => {
        try {
          if (!source?.api?.search) {
            return { sourceId, track: null }
          }

          // Use searchByParams for structured search with smart matching (if available)
          // This allows adapters like Tidal to do their own result filtering
          let searchResults: MetadataSourceTrack[] = []
          if (source.api.searchByParams && submission.artist) {
            searchResults = await source.api.searchByParams(searchParams)
          } else {
            searchResults = await source.api.search(query)
          }

          if (searchResults && searchResults.length > 0) {
            // Adapters that support searchByParams return results in best-match order
            // Take the first result which should be the best match
            return { sourceId, track: searchResults[0] }
          }

          return { sourceId, track: null }
        } catch (error: any) {
          // Only log unexpected errors (not auth-related which are expected)
          const errorMsg = error?.message || String(error)
          const isAuthError =
            errorMsg.includes("token") ||
            errorMsg.includes("auth") ||
            errorMsg.includes("401") ||
            errorMsg.includes("re-authenticate") ||
            errorMsg.includes("invalid_user_grant")

          if (!isAuthError) {
            console.error(`[handleRoomNowPlayingData] ${sourceId}: Error:`, error)
          }
          return { sourceId, track: null, error }
        }
      },
    )

  const results = await Promise.all(searchPromises)

  // Find successful results
  const successfulResults = results.filter((r) => r.track !== null)

  // Build the metadataSources record with all successful results
  const metadataSourcesRecord: Record<MetadataSourceType, MetadataSourceTrackData | undefined> = {
    spotify: undefined,
    tidal: undefined,
    applemusic: undefined,
  }

  for (const result of successfulResults) {
    const sourceType = result.sourceId as MetadataSourceType
    metadataSourcesRecord[sourceType] = {
      source: {
        type: sourceType,
        trackId: result.track!.id,
      },
      track: result.track!,
    }
  }

  // If we have an enrichedTrack, use it as primary but include other sources
  if (submission.enrichedTrack) {
    // Also add the enriched track to metadataSources if its source type is known
    if (submission.metadataSource) {
      const sourceType = submission.metadataSource.type as MetadataSourceType
      metadataSourcesRecord[sourceType] = {
        source: submission.metadataSource,
        track: submission.enrichedTrack,
      }
    }

    return {
      track: submission.enrichedTrack,
      metadataSource: submission.metadataSource,
      metadataSources: metadataSourcesRecord,
    }
  }

  // No enrichedTrack - use first successful result as primary
  if (successfulResults.length === 0) {
    return {
      track: createRawTrack(submission),
      metadataSource: undefined,
    }
  }

  const primary = successfulResults[0]
  const primaryTrack = primary.track!
  const primarySourceType = primary.sourceId as MetadataSourceType

  return {
    track: primaryTrack,
    metadataSource: {
      type: primarySourceType,
      trackId: primaryTrack.id,
    },
    metadataSources: metadataSourcesRecord,
  }
}

/**
 * Create a minimal MetadataSourceTrack from raw submission data.
 */
function createRawTrack(submission: MediaSourceSubmission): MetadataSourceTrack {
  return {
    id: submission.trackId,
    title: submission.title,
    urls: [],
    artists: submission.artist ? [{ id: "unknown", title: submission.artist, urls: [] }] : [],
    album: submission.album
      ? {
          id: "unknown",
          title: submission.album,
          urls: [],
          artists: [],
          releaseDate: "",
          releaseDatePrecision: "year",
          totalTracks: 0,
          label: "",
          images: [],
        }
      : {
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
    explicit: false,
    trackNumber: 0,
    discNumber: 0,
    popularity: 0,
    images: [],
  }
}

// ============================================================================
// PubSub helpers
// ============================================================================

type PubMetadataSourceErrorParams = {
  context: AppContext
  userId: string
  roomId: string
  error: MetadataSourceError
}

/**
 * Publish metadata source authentication error
 */
export async function pubMetadataSourceError({
  context,
  userId,
  roomId,
  error,
}: PubMetadataSourceErrorParams) {
  context.redis.pubClient.publish(
    PUBSUB_METADATA_SOURCE_AUTH_ERROR,
    JSON.stringify({ userId, roomId, error }),
  )
}

type PubMetadataSourceRateLimitErrorParams = {
  context: AppContext
  userId: string
  roomId: string
  error: MetadataSourceError
}

/**
 * Publish metadata source rate limit error
 */
export async function pubMetadataSourceRateLimitError({
  context,
  userId,
  roomId,
  error,
}: PubMetadataSourceRateLimitErrorParams) {
  context.redis.pubClient.publish(
    PUBSUB_METADATA_SOURCE_RATE_LIMIT_ERROR,
    JSON.stringify({ userId, roomId, error }),
  )
}

// Deprecated aliases for backward compatibility
/** @deprecated Use pubMetadataSourceError */
export const pubSpotifyError = pubMetadataSourceError
/** @deprecated Use pubMetadataSourceRateLimitError */
export const pubRateLimitError = pubMetadataSourceRateLimitError
