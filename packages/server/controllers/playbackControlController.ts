import type { Request, Response } from "express"
import type { AppContext, Room } from "@repo/types"
import { isAppControlledPlayback, isQueueAutoAdvanceEnabled } from "../lib/roomTypeHelpers"
import { findRoom, getAllPluginConfigs, getQueue } from "../operations/data"
import { isRoomAdmin } from "../operations/data/admins"
import { AdminService } from "../services/AdminService"
import { clearPlaybackStateCache, DJService } from "../services/DJService"

/**
 * The queue panel's Play, Pause, and Auto-advance, and a skip to the next queued track, for a room admin
 * who is not in the room. Over Socket.IO each press would join and leave the room (ADR 0292).
 */

const ACTIONS = ["play", "pause", "skip"] as const
type Action = (typeof ACTIONS)[number]

async function authorize(req: Request, res: Response): Promise<{ room: Room; userId: string } | null> {
  const userId = (req as { platformUser?: { id?: string } }).platformUser?.id
  const roomId = req.params.id as string
  if (!userId) {
    res.status(401).send({ error: "Sign in first" })
    return null
  }
  const room = await findRoom({ context: req.context, roomId })
  if (!room) {
    res.status(404).send({ error: "Room not found" })
    return null
  }
  if (!(await isRoomAdmin({ context: req.context, roomId, userId, roomCreator: room.creator }))) {
    res.status(403).send({ error: "Not authorized to control playback" })
    return null
  }
  return { room, userId }
}

async function describe(context: AppContext, room: Room, userId: string) {
  if (!isAppControlledPlayback(room)) return { available: false }
  const [playback, queue] = await Promise.all([
    new DJService(context).getPlaybackState(room.id, userId),
    getQueue({ context, roomId: room.id }),
  ])
  const waiting = queue.filter((item) => !item.locked)
  return {
    available: true,
    // Null when the player cannot be read, such as while Bridge is off.
    state: playback.success ? playback.state : null,
    canResume: playback.success && playback.canResume,
    autoAdvance: isQueueAutoAdvanceEnabled(room),
    queued: waiting.length,
    next: waiting[0]?.track.title ?? null,
  }
}

export async function getPlaybackControls(req: Request, res: Response) {
  const allowed = await authorize(req, res)
  if (allowed) res.send(await describe(req.context, allowed.room, allowed.userId))
}

/** `{ action }` or `{ autoAdvance }`. Answers with the state after it, as GET does. */
export async function controlPlayback(req: Request, res: Response) {
  const { action, autoAdvance } = (req.body ?? {}) as { action?: Action; autoAdvance?: unknown }
  if (typeof autoAdvance !== "boolean" && !ACTIONS.includes(action as Action)) {
    return res.status(400).send({ error: "Send an action or autoAdvance" })
  }
  const allowed = await authorize(req, res)
  if (!allowed) return
  const { userId } = allowed
  let { room } = allowed
  const { context } = req
  if (!isAppControlledPlayback(room)) {
    return res.status(409).send({ error: "This room does not control its own playback" })
  }

  if (typeof autoAdvance === "boolean") {
    const result = await new AdminService(context).setRoomSettings(room.id, userId, {
      queueAutoAdvance: autoAdvance,
    })
    if (!result.room) return res.status(409).send({ error: "Auto-advance was not changed" })
    room = result.room
    await context.systemEvents?.emit(room.id, "ROOM_SETTINGS_UPDATED", {
      roomId: room.id,
      room,
      pluginConfigs: await getAllPluginConfigs({ context, roomId: room.id }),
    })
    return res.send(await describe(context, room, userId))
  }

  const failure = await perform(context, room, userId, action as Action)
  if (failure) return res.status(409).send({ error: failure })
  clearPlaybackStateCache(room.id)
  const controls = await describe(context, room, userId)
  // The player needs a moment to report what it was just told, so do not keep what it said.
  clearPlaybackStateCache(room.id)
  return res.send({ ...controls, state: action === "pause" ? "paused" : "playing" })
}

/** Returns why it failed. */
async function perform(context: AppContext, room: Room, userId: string, action: Action): Promise<string | null> {
  const dj = new DJService(context)
  if (action === "skip") {
    const next = (await getQueue({ context, roomId: room.id })).find((item) => !item.locked)
    if (!next) return "The queue is empty"
    const result = await dj.playQueuedTrack(room.id, userId, next.track.id)
    return result.success ? null : result.message
  }
  // The server only has a toggle. Someone in the room may have pressed it first.
  clearPlaybackStateCache(room.id)
  const now = await dj.getPlaybackState(room.id, userId)
  if (!now.success) return now.message
  if ((now.state === "playing") === (action === "play")) return null
  const result = await dj.togglePlayback(room.id, userId)
  return result.success ? null : result.message
}
