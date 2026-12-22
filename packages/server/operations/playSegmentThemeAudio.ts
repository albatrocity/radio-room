import {
  getBridgeRpcClient,
  getUrlPlaybackOnBridge,
  playUrlOnBridge,
  type BridgeRpcClient,
} from "@repo/adapter-bridge"
import type { AppContext } from "@repo/types"
import { AdapterService } from "../services/AdapterService"
import { clearPlaybackStateCache } from "../services/DJService"
import {
  clearUserPause,
  getUserPause,
  setUserPause,
} from "./playback/userPause"

const THEME_HOLD_KEY = (roomId: string) => `room:${roomId}:themeAudioHold`
/** Cap wait so a stuck URL player cannot hold the bed forever. */
const THEME_HOLD_MAX_MS = 5 * 60 * 1000
const THEME_HOLD_POLL_MS = 500
const THEME_HOLD_TTL_SEC = 6 * 60
/**
 * How long a theme may go without playing before we give up on it. The player
 * reports "playing" while it loads, so this only runs out for a file that
 * failed, or one short enough to end before the first poll.
 */
const THEME_START_GRACE_MS = 2000

type ThemeHoldRecord = {
  token: string
  pausedAt: number
}

async function setThemeHold(params: {
  context: AppContext
  roomId: string
  token: string
}): Promise<void> {
  const payload: ThemeHoldRecord = { token: params.token, pausedAt: Date.now() }
  try {
    await params.context.redis.pubClient.set(
      THEME_HOLD_KEY(params.roomId),
      JSON.stringify(payload),
      { EX: THEME_HOLD_TTL_SEC },
    )
  } catch (error) {
    console.error(`[themeAudio] set hold failed for ${params.roomId}:`, error)
  }
}

async function getThemeHold(params: {
  context: AppContext
  roomId: string
}): Promise<ThemeHoldRecord | null> {
  try {
    const raw = await params.context.redis.pubClient.get(THEME_HOLD_KEY(params.roomId))
    if (!raw) return null
    const parsed = JSON.parse(raw) as ThemeHoldRecord
    if (!parsed || typeof parsed.token !== "string" || typeof parsed.pausedAt !== "number") {
      return null
    }
    return parsed
  } catch (error) {
    console.error(`[themeAudio] get hold failed for ${params.roomId}:`, error)
    return null
  }
}

async function clearThemeHold(params: {
  context: AppContext
  roomId: string
}): Promise<void> {
  try {
    await params.context.redis.pubClient.del(THEME_HOLD_KEY(params.roomId))
  } catch (error) {
    console.error(`[themeAudio] clear hold failed for ${params.roomId}:`, error)
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * Wait until the ducked URL player is no longer playing, or until deadline.
 * Uses durationMs when available so we do not resume mid-file.
 */
async function waitForThemeUrlIdle(params: {
  rpc: BridgeRpcClient
  deadlineMs: number
}): Promise<void> {
  const { rpc, deadlineMs } = params
  const startBy = Date.now() + THEME_START_GRACE_MS
  let sawPlaying = false

  while (Date.now() < deadlineMs) {
    const result = await getUrlPlaybackOnBridge({ rpc })
    if (!result.ok) {
      // Bridge dropped mid-theme — stop waiting and let resume run.
      return
    }
    const { state, durationMs, progressMs, observed } = result.state
    if (observed === false) return

    if (state === "playing") {
      sawPlaying = true
      if (
        typeof durationMs === "number" &&
        durationMs > 0 &&
        typeof progressMs === "number" &&
        progressMs >= Math.max(0, durationMs - 250)
      ) {
        return
      }
    } else if (sawPlaying || Date.now() >= startBy) {
      // Finished (held at the end, or stopped), or never started.
      return
    }

    await sleep(THEME_HOLD_POLL_MS)
  }
}

async function pauseProgrammeForTheme(params: {
  context: AppContext
  roomId: string
  token: string
}): Promise<boolean> {
  const { context, roomId, token } = params
  try {
    const adapterService = new AdapterService(context)
    const controller = await adapterService.getRoomPlaybackController(roomId)
    const getPlayback = controller?.api.getPlayback
    const pause = controller?.api.pause
    if (!controller || !getPlayback || !pause) return false

    const playback = await getPlayback()
    if (playback.state !== "playing") return false

    const trackId =
      playback.track && typeof playback.track === "object" && "id" in playback.track
        ? String((playback.track as { id: string }).id)
        : null

    // userPause keeps the advance job from treating this as idle-start (ADR 0211).
    await setUserPause({
      context,
      roomId,
      record: {
        trackId,
        progressMs: playback.progressMs ?? null,
        durationMs: playback.durationMs ?? null,
      },
    })
    await pause()
    clearPlaybackStateCache(roomId)
    await setThemeHold({ context, roomId, token })
    return true
  } catch (error) {
    console.warn(`[themeAudio] pause programme failed for ${roomId}:`, error)
    return false
  }
}

async function resumeProgrammeAfterTheme(params: {
  context: AppContext
  roomId: string
  token: string
}): Promise<void> {
  const { context, roomId, token } = params
  const hold = await getThemeHold({ context, roomId })
  if (!hold || hold.token !== token) {
    // Another theme took over, or admin already cleared the hold.
    return
  }
  await clearThemeHold({ context, roomId })

  // Admin Play during the theme clears userPause — do not force-resume over them.
  const userPause = await getUserPause({ context, roomId })
  if (!userPause) return

  try {
    const adapterService = new AdapterService(context)
    const controller = await adapterService.getRoomPlaybackController(roomId)
    const play = controller?.api.play
    if (!controller || !play) return

    await play()
    await clearUserPause({ context, roomId })
    clearPlaybackStateCache(roomId)
  } catch (error) {
    console.warn(`[themeAudio] resume programme failed for ${roomId}:`, error)
  }
}

/**
 * Play a segment theme on the ducked URL sidechain and silence programme audio
 * underneath for the duration of the sting (ADR 0242). Fire-and-forget from
 * activateRoomSegment so a slow bridge cannot stall activation.
 */
export async function playSegmentThemeAudio(params: {
  context: AppContext
  roomId: string
  segmentId: string
  themeAudioUrl: string
}): Promise<void> {
  const { context, roomId, segmentId, themeAudioUrl } = params
  const rpc = getBridgeRpcClient(roomId)
  if (!rpc) return

  const token = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
  const didPause = await pauseProgrammeForTheme({ context, roomId, token })

  try {
    const playResult = await playUrlOnBridge({
      rpc,
      url: themeAudioUrl,
      mode: "replace",
      duck: true,
    })
    if (!playResult.ok) {
      console.warn(
        `[themeAudio] playUrl failed for room ${roomId} segment ${segmentId}: ${playResult.message}`,
      )
      return
    }

    // Give mpv a moment to report duration / playing before the first poll.
    await sleep(400)
    const initial = await getUrlPlaybackOnBridge({ rpc })
    const durationMs =
      initial.ok && typeof initial.state.durationMs === "number" && initial.state.durationMs > 0
        ? initial.state.durationMs
        : null
    const deadlineMs = Date.now() + Math.min(THEME_HOLD_MAX_MS, (durationMs ?? THEME_HOLD_MAX_MS) + 2000)

    await waitForThemeUrlIdle({ rpc, deadlineMs })
  } catch (error) {
    console.warn(`[themeAudio] threw for room ${roomId} segment ${segmentId}:`, error)
  } finally {
    if (didPause) {
      await resumeProgrammeAfterTheme({ context, roomId, token })
    }
  }
}
