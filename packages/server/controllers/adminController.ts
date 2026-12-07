import { Server } from "socket.io"
import { User } from "@repo/types/User"
import { Room } from "@repo/types/Room"
import type { DeputyBulkAction } from "@repo/types"
import { SocketWithContext } from "../lib/socketWithContext"
import { createAdminHandlers } from "../handlers/adminHandlersAdapter"
import {
  createVoicemailAdminHandlers,
  type HideVoicemailPayload,
  type ListVoicemailsPayload,
  type PlayVoicemailPayload,
  type SeekVoicemailPayload,
} from "../handlers/voicemailAdminHandlersAdapter"

/**
 * Admin Controller - Manages room administration events
 *
 * Improved pattern: Uses closure to avoid repetitive { socket, io } passing
 * Calls handler adapters directly, eliminating the intermediate handler layer
 */
export function createAdminController(socket: SocketWithContext, io: Server): void {
  // Create handler instance once - it's reused for all events on this socket
  const handlers = createAdminHandlers(socket.context)
  const voicemailHandlers = createVoicemailAdminHandlers(socket.context)

  // Create connections object once in closure - no need to pass repeatedly
  const connections = { socket, io }

  /**
   * Set or update room password
   */
  socket.on("SET_PASSWORD", async (value: string) => {
    await handlers.setPassword(connections, value)
  })

  /**
   * Kick a user from the room
   */
  socket.on("KICK_USER", async (user: User) => {
    await handlers.kickUser(connections, user)
  })

  /**
   * Designate or remove a user as room admin (creator-only)
   */
  socket.on("DESIGNATE_ADMIN", async (userId: string) => {
    await handlers.designateAdmin(connections, userId)
  })

  /**
   * Toggle an admin-assignable persona for a user (admin-only)
   */
  socket.on("TOGGLE_PERSONA", async (data: { userId: string; personaId: string }) => {
    await handlers.togglePersona(connections, data)
  })

  /**
   * Update room settings
   */
  socket.on("SET_ROOM_SETTINGS", async (settings: Partial<Room>) => {
    await handlers.setRoomSettings(connections, settings)
  })

  /**
   * Activate a segment on the attached show (plugin preset apply mode: merge | replace | skip)
   */
  socket.on(
    "SET_ACTIVE_SEGMENT",
    async (data: {
      segmentId: string
      showSegmentId?: string
      presetMode: "merge" | "replace" | "skip"
    }) => {
      await handlers.activateSegment(connections, data)
    },
  )

  /**
   * Inject scheduler-curated segment tracks into the queue (admin only).
   */
  socket.on(
    "INJECT_SEGMENT_TRACKS",
    async (data: { showSegmentId: string; placement: "top" | "bottom" }) => {
      await handlers.injectSegmentTracks(connections, data)
    },
  )

  /**
   * Deputize or de-deputize every user currently in the room (admin only).
   */
  socket.on(
    "APPLY_DEPUTY_BULK_ACTION",
    async (data: { action?: DeputyBulkAction } | undefined) => {
      await handlers.applyDeputyBulkAction(connections, data?.action)
    },
  )

  /**
   * Clear the room's playlist
   */
  socket.on("CLEAR_PLAYLIST", async () => {
    await handlers.clearPlaylist(connections)
  })

  /**
   * Delete a single chat message from the room
   */
  socket.on("DELETE_MESSAGE", async (data: { timestamp: string }) => {
    await handlers.deleteMessage(connections, data)
  })

  /**
   * Delete a single track from the room's playlist
   */
  socket.on("DELETE_PLAYLIST_TRACK", async (data: { playedAt: number }) => {
    await handlers.deletePlaylistTrack(connections, data)
  })

  /**
   * Game session (admin): status, start ad-hoc, end active
   */
  socket.on("GET_GAME_SESSION_STATUS", async () => {
    await handlers.getGameSessionStatus(connections)
  })

  socket.on(
    "START_GAME_SESSION",
    async (data: {
      name: string
      initialCoins?: number
      maxInventorySlots?: number
      maxCollectionSlots?: number
      maxPlaybackSlots?: number
      allowTrading?: boolean
      physicalMediaWearForAdmins?: boolean
    }) => {
    await handlers.startGameSession(connections, data)
  },
  )

  socket.on("END_GAME_SESSION", async () => {
    await handlers.endGameSession(connections)
  })

  socket.on(
    "UPDATE_GAME_SESSION_CONFIG",
    async (data: { allowTrading?: boolean; physicalMediaWearForAdmins?: boolean }) => {
    await handlers.updateGameSessionConfig(connections, data)
  },
  )

  socket.on(
    "SET_ECONOMY_SCALE",
    async (data: { costScale?: number; earnScale?: number }) => {
      await handlers.setEconomyScale(connections, data)
    },
  )

  /**
   * Voicemail admin deck (ADR 0212, phase 5). Allowed only to room admins while
   * the room's active segment role is `voicemail`. The handlers reject
   * otherwise via `*_FAILURE` events on the requesting socket.
   */
  socket.on("LIST_VOICEMAILS", async (data: ListVoicemailsPayload | undefined) => {
    await voicemailHandlers.listVoicemails(connections, data)
  })

  socket.on("PLAY_VOICEMAIL", async (data: PlayVoicemailPayload | undefined) => {
    await voicemailHandlers.playVoicemail(connections, data)
  })

  socket.on("HIDE_VOICEMAIL", async (data: HideVoicemailPayload | undefined) => {
    await voicemailHandlers.hideVoicemail(connections, data)
  })

  // Phase 5 stubs: the admin browser owns transport. These reply with
  // BRIDGE_UNAVAILABLE so the deck keeps using its local `<audio>` element.
  // Phase 6 swaps the bodies in to call bridge RPC (source: "url").
  socket.on("PAUSE_VOICEMAIL", async () => {
    await voicemailHandlers.pauseVoicemail(connections)
  })

  socket.on("SEEK_VOICEMAIL", async (data: SeekVoicemailPayload | undefined) => {
    await voicemailHandlers.seekVoicemail(connections, data)
  })

  socket.on("GET_VOICEMAIL_PLAYBACK", async () => {
    await voicemailHandlers.getVoicemailPlayback(connections)
  })

  /**
   * Execute a plugin action
   */
  socket.on(
    "EXECUTE_PLUGIN_ACTION",
    async (data: { pluginName: string; action: string; params?: Record<string, unknown> }) => {
      const { pluginName, action, params } = data

      if (!socket.context.pluginRegistry) {
        socket.emit("event", {
          type: "PLUGIN_ACTION_RESULT",
          data: {
            success: false,
            message: "Plugin registry not available",
            pluginName,
            action,
          },
        })
        return
      }

      const result = await socket.context.pluginRegistry.executePluginAction(
        socket.data.roomId,
        pluginName,
        action,
        socket.data.userId
          ? { userId: socket.data.userId, username: socket.data.username }
          : undefined,
        params,
      )

      // Stamp pluginName + action so a hostBoard roster refresh cannot settle
      // another button's wait (ADR 0257).
      socket.emit("event", {
        type: "PLUGIN_ACTION_RESULT",
        data: { ...result, pluginName, action },
      })
    },
  )

  // TODO: Implement trigger events
  // socket.on("GET_TRIGGER_EVENTS", async () => {
  //   await handlers.getTriggerEvents(connections)
  // })
  // socket.on("SET_REACTION_TRIGGER_EVENTS", async (data) => {
  //   await handlers.setReactionTriggerEvents(connections, data)
  // })
  // socket.on("SET_MESSAGE_TRIGGER_EVENTS", async (data) => {
  //   await handlers.setMessageTriggerEvents(connections, data)
  // })
}

/**
 * Legacy export for backward compatibility
 * @deprecated Use createAdminController instead
 */
export default createAdminController
