import type {
  AppContext,
  JobApi,
  JobRegistration,
  PlaybackControllerApi,
  QueueItem,
} from "@repo/types"
import { lastEndedKey } from "./protocol"
import type { BridgeCapabilityCache } from "./capability"
import {
  commandedTrackIsSilent,
  getPlayTrackStart,
  shouldCountStuckNoMedia,
  shouldHoldForUserPause,
  shouldIgnoreEndedForPlayStart,
} from "./advanceWatchdog"
import {
  canonicalTrackId,
  endedSourceMatchesActive,
  endedTrackIsStale,
  endSignalIsSpent,
  isApproachingEnd,
  isNaturalFinish,
  lastStateShouldAdvance,
  trackIdsEqual,
} from "./playbackFinish"

/** Consecutive no-media polls before treating as unplayable (backup if ENDED key missed). */
const STUCK_NO_MEDIA_POLLS = 8
/** Keep the unobservable-transport warning diagnosable without flooding the log. */
const UNOBSERVED_LOG_EVERY = 10

/** Steady-state getPlayback interval when playback looks healthy. */
const HEALTHY_PROBE_INTERVAL_MS = 3000
/** Near end of track (or stuck/no-media watchdog) — tighten probes. */
const NEAR_END_PROBE_INTERVAL_MS = 1000
/** Initial backoff after an RPC failure; doubles up to MAX_PROBE_BACKOFF_MS. */
const INITIAL_PROBE_BACKOFF_MS = 2000
const MAX_PROBE_BACKOFF_MS = 30_000
/** How many advanced-past track ids to remember for dropping the SDK's replayed end events. */
const ADVANCED_PAST_HISTORY = 8

function isForceAdvanceReason(reason: string) {
  return reason === "ended-event" || reason === "stuck-stopped" || reason === "state-ended"
}

function hasPlayableMedia(playback: { progressMs?: number | null; durationMs?: number | null }) {
  return (
    playback.durationMs != null &&
    playback.durationMs > 0 &&
    playback.progressMs != null &&
    playback.progressMs >= 0
  )
}

/** Natural finishes must not chat-notify; error/watchdog/stuck should. */
function isUnplayableEndedReason(endedReason: string | undefined | null) {
  if (!endedReason || endedReason === "natural") return false
  return true
}

function shouldAnnounceCannotPlay(advanceReason: string, endedReason?: string | null) {
  if (advanceReason === "stuck-stopped") return true
  if (advanceReason === "ended-event") return isUnplayableEndedReason(endedReason)
  return false
}

function formatTrackLabel(item: QueueItem) {
  const title = item.track.title ?? "Unknown track"
  const artist = item.track.artists?.[0]?.title
  return artist ? `${title} by ${artist}` : title
}

/**
 * Bridge advance loop: ENDED via Redis key + pub/sub, plus getPlayback probe.
 * Job name: bridge-player-{roomId} (cleanupRooms / empty-room pause).
 *
 * Cron stays 1s so ENDED key/pubsub and near-end checks stay responsive;
 * getPlayback RPC runs at a softer cadence when healthy (with backoff on failure).
 */
export function createBridgeAdvanceJob(params: {
  context: AppContext
  roomId: string
  userId: string
  playTrack: (mediaUri: string) => Promise<void>
  getPlaybackApi: () => Promise<PlaybackControllerApi | null>
  capability: BridgeCapabilityCache
  /** Clear Redis active source when the queue idles so Play starts the next item cleanly. */
  clearActiveSource?: () => Promise<void>
  /** Current bridge source (`spotify` / `local` / …) so stale pulses from the previous driver are ignored. */
  getActiveSource?: () => Promise<string | null>
}): JobRegistration {
  const {
    context,
    roomId,
    playTrack,
    getPlaybackApi,
    capability,
    clearActiveSource,
    getActiveSource,
  } = params

  let advancing = false
  let lastAdvanceAt = 0
  let stuckNoMediaPolls = 0
  let unobservedPolls = 0
  let heardStartAt: number | null = null
  let lastProbeAt = 0
  let probeIntervalMs = HEALTHY_PROBE_INTERVAL_MS
  let rpcFailureCount = 0
  let lastKnownProgressMs: number | null = null
  let lastKnownDurationMs: number | null = null
  let lastKnownTrackId: string | null = null
  const advancedPastTrackIds: string[] = []

  function rememberAdvancedPast(...ids: (string | null | undefined)[]) {
    for (const id of ids) {
      const canonical = canonicalTrackId(id)
      if (!canonical || advancedPastTrackIds.includes(canonical)) continue
      advancedPastTrackIds.push(canonical)
      if (advancedPastTrackIds.length > ADVANCED_PAST_HISTORY) advancedPastTrackIds.shift()
    }
  }

  async function announceCannotPlay(
    item: QueueItem | null | undefined,
    options?: { skipping?: boolean },
  ) {
    if (!item || !context.systemEvents) return
    try {
      const { default: systemMessage } = await import("@repo/server/lib/systemMessage")
      const { persistMessage } = await import("@repo/server/operations/data")
      const base = `Couldn't play ${formatTrackLabel(item)}`
      const content = options?.skipping ? `${base} — skipping to the next track` : base
      const message = systemMessage(content, { type: "alert", status: "warning" })
      await context.systemEvents.emit(roomId, "MESSAGE_RECEIVED", {
        roomId,
        message,
      })
      await persistMessage({ roomId, message, context })
    } catch (e) {
      console.error("[bridge-advance] failed to announce unplayable track:", e)
    }
  }

  async function resolveCurrentTrackId(): Promise<string | null> {
    try {
      const { getDispatchedTrack } = await import("@repo/server/operations/data")
      const dispatched = await getDispatchedTrack({ context, roomId })
      const dispatchedId = dispatched?.track?.mediaSource?.trackId
      if (dispatchedId) return dispatchedId
    } catch {
      /* ignore */
    }
    return lastKnownTrackId
  }

  async function readUserPauseHold(): Promise<boolean> {
    try {
      const { getUserPause } = await import("@repo/server/operations/playback/userPause")
      return !!(await getUserPause({ context, roomId }))
    } catch {
      return false
    }
  }

  async function shouldApplyEnded(ended: {
    source?: string
    trackId?: string
    at?: number
  }): Promise<boolean> {
    const { source: endedSource, trackId: endedTrackId, at } = ended
    if (shouldHoldForUserPause(await readUserPauseHold())) {
      console.log(`[bridge-advance] ignoring ENDED while user pause is held for room ${roomId}`)
      return false
    }
    if (
      shouldIgnoreEndedForPlayStart({
        endedTrackId,
        start: getPlayTrackStart(roomId),
      })
    ) {
      console.log(
        `[bridge-advance] ignoring stale ENDED for ${endedTrackId} after commanded play in room ${roomId}`,
      )
      return false
    }
    const now = Date.now()
    if (
      endSignalIsSpent({
        at,
        lastAdvanceAt,
        now,
        trackDurationMs: lastKnownDurationMs ?? capability.getLastState()?.durationMs,
      })
    ) {
      console.log(
        `[bridge-advance] ignoring spent ENDED for ${endedTrackId} (${at ? now - at : "?"}ms old, last advance ${now - lastAdvanceAt}ms ago) in room ${roomId}`,
      )
      return false
    }
    const active = (await getActiveSource?.()) ?? null
    if (!endedSourceMatchesActive(endedSource, active)) {
      console.log(
        `[bridge-advance] ignoring ENDED from ${endedSource} (active source ${active}) for room ${roomId}`,
      )
      return false
    }
    const currentTrackId = await resolveCurrentTrackId()
    if (endedTrackIsStale(endedTrackId, currentTrackId, advancedPastTrackIds)) {
      console.log(
        `[bridge-advance] ignoring replayed ENDED for ${endedTrackId} (current ${currentTrackId}) in room ${roomId}`,
      )
      return false
    }
    return true
  }

  async function forgetStaleEndSignals() {
    capability.clearLastPlaybackSignals()
    try {
      await context.redis.pubClient.del(lastEndedKey(roomId))
    } catch {
      /* ignore */
    }
  }

  async function advanceToNext(reason: string, endedReason?: string | null) {
    if (advancing) return
    if (Date.now() - lastAdvanceAt < 1500) return
    advancing = true
    try {
      if (
        shouldHoldForUserPause(await readUserPauseHold()) &&
        (reason === "idle-start" ||
          reason === "stuck-stopped" ||
          reason === "ended-event" ||
          reason === "state-ended" ||
          reason === "state-probe" ||
          reason === "playback-probe")
      ) {
        console.log(
          `[bridge-advance] holding advance (${reason}) during user pause for room ${roomId}`,
        )
        return
      }

      const { findRoom } = await import("@repo/server/operations/data")
      const {
        addToQueue,
        buildQueueChangedData,
        clearDispatchedTrack,
        popNextFromQueue,
        getDispatchedTrack,
        setDispatchedTrack,
      } = await import("@repo/server/operations/data")
      const { isAppControlledPlayback, isQueueAutoAdvanceEnabled } = await import(
        "@repo/server/lib/roomTypeHelpers"
      )
      const { clearUserPause } = await import("@repo/server/operations/playback/userPause")

      const room = await findRoom({ context, roomId })
      if (!room || !isAppControlledPlayback(room) || !isQueueAutoAdvanceEnabled(room)) {
        return
      }

      const existingDispatched = await getDispatchedTrack({ context, roomId })
      if (existingDispatched && !isForceAdvanceReason(reason)) {
        return
      }

      await clearUserPause({ context, roomId })

      if (shouldAnnounceCannotPlay(reason, endedReason)) {
        await announceCannotPlay(existingDispatched, { skipping: true })
      }

      if (existingDispatched && isForceAdvanceReason(reason)) {
        await clearDispatchedTrack({ context, roomId })
      }

      // Every id the finishing track could be reported under, so the SDK's replayed
      // ENDED for it is recognised as stale rather than skipping the next track.
      rememberAdvancedPast(
        existingDispatched?.track?.mediaSource?.trackId,
        lastKnownTrackId,
        capability.getLastState()?.trackId,
      )

      console.log(
        `[bridge-advance] advancing (${reason}${endedReason ? `/${endedReason}` : ""}) for room ${roomId}`,
      )

      await forgetStaleEndSignals()

      const nextItem = await popNextFromQueue({ context, roomId })
      if (!nextItem) {
        console.log(`[bridge-advance] queue empty for room ${roomId}`)
        stuckNoMediaPolls = 0
        lastKnownProgressMs = null
        lastKnownDurationMs = null
        lastKnownTrackId = null
        try {
          const api = await getPlaybackApi()
          await api?.pause?.()
        } catch {
          /* ignore */
        }
        try {
          await clearActiveSource?.()
        } catch {
          /* ignore */
        }
        return
      }

      const uri = nextItem.track.urls?.find((u) => u.type === "resource")?.url
      if (!uri) {
        console.error("[bridge-advance] no resource URI for next track")
        await announceCannotPlay(nextItem)
        await addToQueue({ context, roomId, item: nextItem })
        return
      }

      await setDispatchedTrack({ context, roomId, item: nextItem })
      stuckNoMediaPolls = 0
      lastKnownProgressMs = null
      lastKnownDurationMs = null
      lastKnownTrackId = nextItem.track?.mediaSource?.trackId ?? null
      // New track: reset probe cadence so we can detect early stuck/no-media
      probeIntervalMs = NEAR_END_PROBE_INTERVAL_MS
      lastProbeAt = 0

      await context.pluginRegistry?.runBeforePlayQueuedTrack({
        roomId,
        item: nextItem,
        reason: "auto-advance",
      })

      try {
        await playTrack(uri)
      } catch (e) {
        console.error("[bridge-advance] playTrack failed:", e)
        await announceCannotPlay(nextItem)
        await clearDispatchedTrack({ context, roomId })
        await addToQueue({ context, roomId, item: nextItem })
        return
      }

      lastAdvanceAt = Date.now()

      if (context.systemEvents) {
        const payload = await buildQueueChangedData({
          context,
          roomId,
          appControlled: true,
        })
        await context.systemEvents.emit(roomId, "QUEUE_CHANGED", payload)
      }
    } finally {
      advancing = false
    }
  }

  capability.onEvent((event) => {
    if (event.type !== "ENDED") return
    const at = Date.now()
    void (async () => {
      if (!(await shouldApplyEnded({ source: event.source, trackId: event.trackId, at }))) return
      await advanceToNext("ended-event", event.reason)
    })()
  })

  function desiredProbeIntervalMs(): number {
    if (rpcFailureCount > 0) {
      return Math.min(MAX_PROBE_BACKOFF_MS, INITIAL_PROBE_BACKOFF_MS * 2 ** (rpcFailureCount - 1))
    }
    // Tighten while watching for stuck/no-media or when duration says we're near the end
    if (stuckNoMediaPolls > 0) return NEAR_END_PROBE_INTERVAL_MS
    if (isApproachingEnd(lastKnownProgressMs, lastKnownDurationMs)) {
      return NEAR_END_PROBE_INTERVAL_MS
    }
    const lastState = capability.getLastState()
    if (lastState && isApproachingEnd(lastState.progressMs, lastState.durationMs)) {
      return NEAR_END_PROBE_INTERVAL_MS
    }
    return HEALTHY_PROBE_INTERVAL_MS
  }

  return {
    name: `bridge-player-${roomId}`,
    description: `Bridge playback advance and state probe for room ${roomId}`,
    cron: "*/1 * * * * *",
    enabled: true,
    runAt: Date.now(),
    handler: async ({ api: _jobApi }: { api: JobApi; context: AppContext }) => {
      try {
        const { findRoom, getDispatchedTrack, getQueue } = await import(
          "@repo/server/operations/data"
        )
        const { isAppControlledPlayback, isQueueAutoAdvanceEnabled } = await import(
          "@repo/server/lib/roomTypeHelpers"
        )
        const { handlePlaybackStateChange } = await import(
          "@repo/server/operations/playback/handlePlaybackStateChange"
        )
        const { handlePlaybackVolumeChange } = await import(
          "@repo/server/operations/playback/handlePlaybackVolumeChange"
        )

        const room = await findRoom({ context, roomId })
        if (!room) return
        if (!isAppControlledPlayback(room) || !isQueueAutoAdvanceEnabled(room)) {
          return
        }

        // Keep Spotify SDK token fresh even if TOKEN_REQUEST pub/sub was missed
        try {
          const { ensureSpotifyTokenProvisioned } = await import("./spotifyTokenProvisioner")
          await ensureSpotifyTokenProvisioned({ context, roomId })
        } catch {
          /* ignore — SDK host is optional */
        }

        const activeSource = (await getActiveSource?.()) ?? null

        const currentTrackId = await resolveCurrentTrackId()

        // 1) Durable ENDED key (API writes it from the device socket, or an old daemon via Redis)
        const endedRaw = await context.redis.pubClient.get(lastEndedKey(roomId))
        if (endedRaw) {
          await context.redis.pubClient.del(lastEndedKey(roomId))
          console.log(`[bridge-advance] consumed last_ended key: ${endedRaw}`)
          let endedReason: string | undefined
          let endedSource: string | undefined
          let endedTrackId: string | undefined
          let endedAt: number | undefined
          try {
            const parsed = JSON.parse(endedRaw) as {
              reason?: string
              source?: string
              trackId?: string
              at?: number
            }
            endedReason = parsed.reason
            endedSource = parsed.source
            endedTrackId = parsed.trackId
            endedAt = parsed.at
          } catch {
            /* legacy plain payloads */
          }
          if (await shouldApplyEnded({ source: endedSource, trackId: endedTrackId, at: endedAt })) {
            await advanceToNext("ended-event", endedReason)
            return
          }
        }

        // 2) In-memory ENDED (device socket ingest or Redis pub/sub)
        const ended = capability.consumeLastEnded()
        if (ended && (await shouldApplyEnded(ended))) {
          await advanceToNext("ended-event", ended.reason)
          return
        }

        // 3) Cheap near-end / volume checks from last STATE pub/sub (no RPC)
        const lastState = capability.getLastState()
        if (
          lastState?.volumePercent != null &&
          lastState.source === (activeSource ?? lastState.source)
        ) {
          await handlePlaybackVolumeChange({
            context,
            roomId,
            volumePercent: lastState.volumePercent,
          })
        }

        if (
          lastState &&
          lastStateShouldAdvance(lastState, activeSource, currentTrackId) &&
          !shouldHoldForUserPause(await readUserPauseHold())
        ) {
          await advanceToNext(lastState.state === "playing" ? "state-probe" : "state-ended")
          return
        }

        // 4) getPlayback probe — softer cadence when healthy; tighter near end / stuck
        const now = Date.now()
        probeIntervalMs = desiredProbeIntervalMs()
        if (now - lastProbeAt < probeIntervalMs) {
          return
        }
        lastProbeAt = now

        const api = await getPlaybackApi()
        if (!api) return

        try {
          const playback = await api.getPlayback()
          rpcFailureCount = 0
          const playbackTrackId =
            playback.track && typeof playback.track === "object" && "id" in playback.track
              ? String((playback.track as { id: string }).id)
              : null
          const previousKnown =
            lastKnownProgressMs != null || lastKnownDurationMs != null
              ? {
                  state: "playing" as const,
                  progressMs: lastKnownProgressMs,
                  durationMs: lastKnownDurationMs,
                  trackId: lastKnownTrackId,
                }
              : null
          lastKnownProgressMs =
            typeof playback.progressMs === "number" ? playback.progressMs : lastKnownProgressMs
          lastKnownDurationMs =
            typeof playback.durationMs === "number" ? playback.durationMs : lastKnownDurationMs
          if (playbackTrackId) {
            lastKnownTrackId = playbackTrackId
          }

          // An unobservable transport carries a placeholder state; broadcasting it would
          // tell the room playback stopped when we simply cannot see it.
          if (playback.observed !== false) {
            await handlePlaybackStateChange({
              context,
              roomId,
              state: playback.state,
              trackId: playbackTrackId,
            })
          }

          const userPauseHeld = shouldHoldForUserPause(await readUserPauseHold())

          if (
            !userPauseHeld &&
            isNaturalFinish(
              {
                state: playback.state,
                progressMs: playback.progressMs,
                durationMs: playback.durationMs,
                trackId: playbackTrackId,
              },
              previousKnown,
            )
          ) {
            await advanceToNext(playback.state === "playing" ? "playback-probe" : "state-ended")
            return
          }

          // Unplayable / never-started: no duration yet while we still expect a track.
          // Counts for stopped OR "playing"/buffering with no media (YT unavailable UI).
          const dispatched = await getDispatchedTrack({ context, roomId })
          const queue = await getQueue({ context, roomId })
          const expectingPlayback = !!dispatched || queue.some((i) => !i.locked)
          const start = getPlayTrackStart(roomId)
          if (
            start &&
            playback.state === "playing" &&
            hasPlayableMedia(playback) &&
            !trackIdsEqual(playbackTrackId, start.leftTrackId)
          ) {
            heardStartAt = start.at
          }
          const notStarting =
            !hasPlayableMedia(playback) ||
            commandedTrackIsSilent({ start, heardStartAt, state: playback.state })
          const mayCountStuck = shouldCountStuckNoMedia({
            userPause: userPauseHeld,
            start,
            now: Date.now(),
          })

          if (playback.observed === false) {
            // No view of the transport (device gone / SDK detached). Skipping cannot
            // help and would burn the whole queue a few seconds at a time, so hold the
            // track and let the daemon reconnect its device.
            unobservedPolls += 1
            if (unobservedPolls % UNOBSERVED_LOG_EVERY === 0) {
              console.warn(
                `[bridge-advance] playback unobservable for ${unobservedPolls} polls in room ${roomId} — holding (not skipping)`,
              )
            }
          } else if (expectingPlayback && notStarting && mayCountStuck) {
            unobservedPolls = 0
            stuckNoMediaPolls += 1
            if (stuckNoMediaPolls >= STUCK_NO_MEDIA_POLLS) {
              // With nothing dispatched this is the idle bootstrap an app-controlled
              // queue relies on (the queue is Redis-only until this job starts it), not
              // a track that failed to produce media. Keeping the two apart stops an
              // idle start from announcing "couldn't play" and makes the log say which
              // one happened.
              if (dispatched) {
                console.warn(
                  `[bridge-advance] track never started (${stuckNoMediaPolls} polls, state=${playback.state}) — skipping`,
                )
                await advanceToNext("stuck-stopped")
              } else if (!userPauseHeld) {
                console.log(
                  `[bridge-advance] idle with a queue (${stuckNoMediaPolls} polls, state=${playback.state}) — starting next track`,
                )
                await advanceToNext("idle-start")
              }
              return
            }
          } else if (expectingPlayback && notStarting && !mayCountStuck) {
            // Startup grace after a commanded play — do not accumulate stuck polls yet.
            stuckNoMediaPolls = 0
            unobservedPolls = 0
          } else if (hasPlayableMedia(playback) && playback.state === "playing") {
            stuckNoMediaPolls = 0
            unobservedPolls = 0
            if (userPauseHeld) {
              try {
                const { clearUserPause } = await import(
                  "@repo/server/operations/playback/userPause"
                )
                await clearUserPause({ context, roomId })
              } catch {
                /* ignore */
              }
            }
          }
        } catch {
          /* daemon/spotify unavailable — exponential backoff on next probe */
          rpcFailureCount += 1
        }
      } catch (e) {
        console.error(`[bridge-player-${roomId}] error:`, e)
      }
    },
  }
}
