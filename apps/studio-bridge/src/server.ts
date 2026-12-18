import http from "node:http"
import cors from "cors"
import express from "express"
import type { Socket } from "socket.io"
import type { Server as IOServer } from "socket.io"
import { Server } from "socket.io"
import type { ChatMessage } from "@repo/types"
import type { User } from "@repo/types/User"
import { canonicalQueueTrackKey } from "@repo/types/Queue"
import type { QueueItem } from "@repo/types/Queue"
import {
  evaluatePeekPolicy,
  hydratePeekItems,
  hydrateStoredArtifactContainers,
  toStoredArtifactListing,
} from "@repo/game-logic"

import type { BridgeSnapshot } from "./types.js"
import {
  buildAllListenerGameStatesPayload,
  buildInitPayload,
  buildRoomGameStateSnapshot,
  buildRoomMeta,
  buildUserGameStatePayload,
  loadSellbackBehaviors,
  resolveBridgeUser,
  roomSocketPath,
  studioControlRoomPath,
} from "./payloads.js"
import {
  consumeSnapshotBroadcast,
  diffUsers,
  getBridgeSnapshot,
  getLastSyncEpochMs,
  getPreviousBridgeSnapshot,
  queueChanged,
  queueHeadTrackId,
  setBridgeSnapshot,
} from "./snapshotStore.js"
import { setRoomActivation } from "./activationState.js"
import { BRIDGE_PRE_SYNC_ISO, stubRoomForRoomData, stubStudioBridgeRoom } from "./stubRoom.js"
import { buildBridgePluginSchemas } from "./pluginSchemas.js"
import { buildStubActivePoll } from "./stubPoll.js"
import {
  buildStubFeedbackTopics,
  GENERAL_FEEDBACK_TOPIC_ID,
  listStudioFeedbackInbox,
  upsertStudioFeedbackResponse,
} from "./stubFeedback.js"
import {
  LYRIC_HERO_PREVIEW_PLUGIN,
  buildStubLyricHeroComponentState,
  buildStubLyricHeroSessionStarted,
  runStubLyricHeroAction,
} from "./stubLyricHero.js"
import {
  ROAD_TRIP_PREVIEW_PLUGIN,
  buildStubRoadTripComponentState,
  buildStubRoadTripPoll,
  buildStubRoadTripSigns,
  runStubRoadTripAction,
  startStubRoadTrip,
} from "./stubRoadTrip.js"
import { getTripSim, isTripSimSnapshot, mergeTripChat, setTripSim } from "./tripSimState.js"
import {
  buildEffectiveMetadataSourcesEvent,
  requireBrowseableSource,
  stubBrowseAlbum,
  stubBrowseAlbums,
  stubBrowseArtist,
  stubBrowseArtists,
  stubBrowseMediaItem,
  stubGetTrackPreview,
  stubListMediaItemTracks,
  stubSearchTracks,
} from "./stubMetadataCatalog.js"
import { ROUND_ROBIN_PREVIEW_PLUGIN, buildStubRoundRobinComponentState } from "./stubRoundRobin.js"
import { SKIPPER_PREVIEW_PLUGIN, buildStubSkipperState, runStubSkipperAction } from "./stubSkipper.js"
import {
  VOLUME_MANAGER_PLUGIN,
  buildStubVolumeComponentState,
  runStubVolumeAction,
  stubGetPlaybackState,
  stubSeekPlayback,
  stubSetPlaybackVolume,
} from "./stubVolumeManager.js"
import { applyUserUpdateToSnapshot, toggleVipOnUser, userHasVip } from "./personas.js"
import {
  fetchLocalCover,
  getRecordPick,
  listLibraryAlbums,
  searchRecords,
  searchTracks,
} from "./recordPicks.js"
import {
  getRecordLibrarySourceStatus,
  parseRecordLibraryLiveBody,
  setRecordLibrarySource,
  type RecordLibraryMode,
} from "./recordLibrarySource.js"
import { browseNavidromeDbPath } from "./browseNavidromeDbPath.js"

const PORT = Number(process.env.STUDIO_BRIDGE_PORT ?? process.env.PORT ?? 3099)

/** When `pollPreview=1` on the Socket.IO handshake query, LOGIN includes a stub active poll. */
function pollPreviewEnabled(socket: Socket): boolean {
  const q = socket.handshake.query.pollPreview ?? socket.handshake.query.polls
  const raw = Array.isArray(q) ? q[0] : q
  return raw === "1" || raw === "true"
}

/** When `lyricPreview=1` on the Socket.IO handshake query, LOGIN emits Lyric Hero SESSION_STARTED. */
function lyricPreviewEnabled(socket: Socket): boolean {
  const q = socket.handshake.query.lyricPreview ?? socket.handshake.query.lyricHero
  const raw = Array.isArray(q) ? q[0] : q
  return raw === "1" || raw === "true"
}

/**
 * Road Trip preview: `tripPreview=1` on the handshake, or `STUDIO_BRIDGE_TRIP_PREVIEW=1`
 * for browser checks (the web client sends no handshake query). LOGIN starts the
 * driving fixture, adds road-sign messages, and publishes the road-sign skip poll.
 */
function tripPreviewEnabled(socket: Socket): boolean {
  if (process.env.STUDIO_BRIDGE_TRIP_PREVIEW === "1") return true
  const q = socket.handshake.query.tripPreview
  const raw = Array.isArray(q) ? q[0] : q
  return raw === "1" || raw === "true"
}

/** Road Trip store: the Game Studio trip sim when loaded (ADR 0221), else the fixture. */
function roadTripComponentState(roomId: string): Record<string, unknown> {
  return getTripSim(roomId)?.store ?? buildStubRoadTripComponentState(roomId)
}

/** Stable ISO time for stub room docs (avoids a new Room identity every emit). */
function bridgeRoomTimestampIso(): string {
  const ms = getLastSyncEpochMs()
  return ms > 0 ? new Date(ms).toISOString() : BRIDGE_PRE_SYNC_ISO
}

function normalizeSplitKey(queue: QueueItem[], splitKey: string | null | undefined): string | null {
  if (!splitKey) return null
  const playable = queue.filter((item) => !item.locked)
  const index = playable.findIndex((item) => canonicalQueueTrackKey(item) === splitKey)
  if (index <= 0) return null
  return splitKey
}

function withNormalizedSplitKey(snap: BridgeSnapshot): BridgeSnapshot {
  return {
    ...snap,
    splitKey: normalizeSplitKey(snap.queue, snap.splitKey),
  }
}

function emitQueueChanged(io: IOServer, roomId: string, snap: BridgeSnapshot): void {
  io.to(roomSocketPath(roomId)).emit("event", {
    type: "QUEUE_CHANGED",
    data: {
      roomId,
      queue: snap.queue,
      splitKey: snap.splitKey ?? null,
    },
  })
}

/** Counterpart-only TRADE_TYPING (ADR 0120). No-op if the other party has no socket. */
async function emitTradeTypingToCounterpart(
  io: IOServer,
  roomId: string,
  fromUserId: string,
  payload: { tradeId: string; typing: boolean },
): Promise<void> {
  const snap = getBridgeSnapshot()
  const trade = snap?.roomId === roomId ? snap.trades?.[payload.tradeId] : undefined
  if (!trade) return
  const counterpartUserId =
    trade.fromUserId === fromUserId
      ? trade.toUserId
      : trade.toUserId === fromUserId
        ? trade.fromUserId
        : undefined
  if (!counterpartUserId) return
  const sockets = await io.in(roomSocketPath(roomId)).fetchSockets()
  for (const s of sockets) {
    if (s.data.userId === counterpartUserId) {
      s.emit("event", {
        type: "TRADE_TYPING",
        data: {
          tradeId: payload.tradeId,
          userId: fromUserId,
          typing: payload.typing,
        },
      })
    }
  }
}

/** Updates socket identity and pushes INIT + USER_GAME_STATE (same contract as socket VIEW_AS_USER). */
function applyViewAsToSocket(
  socket: Pick<Socket, "data" | "emit">,
  snap: BridgeSnapshot,
  newUser: User,
): void {
  socket.data.userId = newUser.userId
  socket.data.username = newUser.username
  socket.emit("event", {
    type: "INIT",
    data: buildInitPayload(snap, newUser),
  })
  socket.emit("event", {
    type: "USER_GAME_STATE",
    data: buildUserGameStatePayload(snap, newUser.userId),
  })
}

type StudioCommandAck = {
  success?: boolean
  message?: string
  offer?: unknown
  trade?: unknown
  invite?: { inviteId: string; fromUserId: string; toUserId: string }
  pollId?: string
  optionId?: string
  isSwap?: boolean
  totalVotes?: number | null
  voteReason?: "POLL_CLOSED" | "POLL_NOT_FOUND" | "INVALID_OPTION" | "UNAUTHORIZED"
  poll?: BridgeSnapshot["activePoll"]
  closedPoll?: BridgeSnapshot["activePoll"]
  results?: {
    pollId: string
    totalVotes: number
    optionTallies: Record<string, number>
    winners: string[]
    closedAt: number
  }
  deletedPollId?: string
}

type StudioEmitWithAck = {
  emit: (ev: string, payload: unknown, ack?: (response: unknown) => void) => void
}

/** Forward Room UI actions to the first connected Game Studio tab (same machine). */
async function forwardRoomUiCommandToStudio(
  io: IOServer,
  roomId: string,
  command: Record<string, unknown>,
): Promise<boolean> {
  const ack = await forwardRoomUiCommandToStudioWithAck(io, roomId, command)
  return ack != null
}

async function forwardRoomUiCommandToStudioWithAck(
  io: IOServer,
  roomId: string,
  command: Record<string, unknown>,
): Promise<StudioCommandAck | null> {
  const path = studioControlRoomPath(roomId)
  const sockets = await io.in(path).fetchSockets()
  if (sockets.length === 0) return null

  return new Promise((resolve) => {
    const toGameStudio = sockets[0]! as unknown as StudioEmitWithAck
    toGameStudio.emit(
      "event",
      { type: "STUDIO_BRIDGE_COMMAND", data: command },
      (response: unknown) => {
        resolve((response ?? null) as StudioCommandAck | null)
      },
    )
  })
}

/** A system line shown only to one Room UI socket. */
function bridgeNotice(content: string): ChatMessage {
  return {
    user: { userId: "system", username: "system", id: "system" },
    content,
    timestamp: new Date().toISOString(),
    meta: { type: "alert", status: "warning" },
  } as ChatMessage
}

function studioNotConnectedMessage(): string {
  return "Game Studio is not connected to the bridge. Run `make game-studio` and keep that tab open."
}

function broadcastRefresh(io: IOServer, roomId: string): void {
  const snap = getBridgeSnapshot()
  if (!snap || snap.roomId !== roomId) return
  // Identical snapshot spam (debounced sync + modifier tick) caused React "Maximum update depth".
  if (!consumeSnapshotBroadcast(snap)) return

  const prevSnap = getPreviousBridgeSnapshot()
  const refreshedAt = bridgeRoomTimestampIso()

  const roomPath = roomSocketPath(roomId)

  if (prevSnap && prevSnap.roomId === snap.roomId) {
    const { joined, left } = diffUsers(prevSnap, snap)
    for (const user of joined) {
      io.to(roomPath).emit("event", {
        type: "USER_JOINED",
        data: { roomId, user, users: snap.users },
      })
    }
    for (const user of left) {
      io.to(roomPath).emit("event", {
        type: "USER_LEFT",
        data: { roomId, user, users: snap.users },
      })
    }
  }

  const sameRoom = prevSnap && prevSnap.roomId === snap.roomId
  const prevTrackId = sameRoom ? queueHeadTrackId(prevSnap) : null
  const nextTrackId = queueHeadTrackId(snap)
  if (prevTrackId !== nextTrackId) {
    const track = snap.queue[0]
    io.to(roomPath).emit("event", {
      type: "TRACK_CHANGED",
      data: {
        roomId,
        ...(track ? { track } : {}),
        meta: buildRoomMeta(snap),
      },
    })
  }

  if (sameRoom && prevSnap && queueChanged(prevSnap, snap)) {
    emitQueueChanged(io, roomId, snap)
  }

  void io
    .in(roomPath)
    .fetchSockets()
    .then((sockets) => {
      for (const s of sockets) {
        const uid = s.data.userId as string | undefined
        if (!uid) continue
        s.emit("event", {
          type: "USER_GAME_STATE",
          data: buildUserGameStatePayload(snap, uid),
        })
        s.emit("event", {
          type: "ROOM_GAME_STATE",
          data: buildRoomGameStateSnapshot(snap),
        })
      }

      io.to(roomSocketPath(roomId)).emit("event", {
        type: "ROOM_DATA",
        data: {
          room: stubRoomForRoomData(roomId, snap, refreshedAt),
          messages: mergeTripChat(roomId, snap.chat),
          playlist: [],
          scheduleSnapshot: null,
        },
      })
    })
}

function wireSocketHandlers(io: IOServer): void {
  io.on("connection", (socket) => {
    socket.on("STUDIO_SUBSCRIBE", (payload: { roomId?: string }) => {
      if (typeof payload?.roomId !== "string") return
      socket.join(studioControlRoomPath(payload.roomId))
    })

    socket.on(
      "LOGIN",
      (payload: {
        userId?: string
        username?: string
        password?: string
        roomId: string
        fetchAllData?: boolean
      }) => {
        const snap = getBridgeSnapshot()
        if (!snap || snap.roomId !== payload.roomId) {
          socket.emit("event", {
            type: "ERROR_OCCURRED",
            data: {
              status: 503,
              error: "Studio bridge",
              message:
                "No sandbox snapshot for this room yet. Keep Game Studio open on this machine (same room id), then refresh.",
            },
          })
          return
        }

        const user = resolveBridgeUser(snap, payload.userId, payload.username)
        socket.data.userId = user.userId
        socket.data.username = user.username
        socket.data.roomId = payload.roomId

        socket.join(roomSocketPath(payload.roomId))

        const initData = buildInitPayload(snap, user)
        const tripSim = getTripSim(payload.roomId)
        const tripPreview = !tripSim && tripPreviewEnabled(socket)
        if (pollPreviewEnabled(socket) && !initData.activePoll) {
          initData.activePoll = buildStubActivePoll(payload.roomId)
        }
        if (tripSim) {
          if (!initData.activePoll && tripSim.poll) initData.activePoll = tripSim.poll
          initData.messages = mergeTripChat(payload.roomId, initData.messages)
        }
        if (tripPreview) {
          if (!initData.activePoll) initData.activePoll = buildStubRoadTripPoll(payload.roomId)
          initData.messages = [...initData.messages, ...buildStubRoadTripSigns()]
        }

        socket.emit("event", {
          type: "INIT",
          data: initData,
        })

        if (tripSim) {
          socket.emit("event", { type: "PLUGIN:road-trip:TRIP_UPDATED", data: tripSim.store })
        }

        if (
          initData.activePoll &&
          (pollPreviewEnabled(socket) || tripPreview || initData.activePoll === tripSim?.poll)
        ) {
          socket.emit("event", {
            type: "POLL_PUBLISHED",
            data: { roomId: payload.roomId, poll: initData.activePoll },
          })
        }

        if (lyricPreviewEnabled(socket)) {
          const started = buildStubLyricHeroSessionStarted(payload.roomId)
          socket.emit("event", started)
        }

        if (tripPreview) {
          socket.emit("event", startStubRoadTrip(payload.roomId))
        }
      },
    )

    socket.on("TOGGLE_PERSONA", (data: { userId: string; personaId: string } | undefined) => {
      const roomId = socket.data.roomId as string | undefined
      const callerId = socket.data.userId as string | undefined
      const snap = getBridgeSnapshot()
      const targetUserId = data?.userId
      const personaId = data?.personaId
      if (
        !roomId ||
        !callerId ||
        !snap ||
        snap.roomId !== roomId ||
        typeof targetUserId !== "string" ||
        typeof personaId !== "string"
      ) {
        return
      }
      if (personaId !== "vip") {
        socket.emit("event", {
          type: "ERROR_OCCURRED",
          data: {
            status: 400,
            error: "Bad Request",
            message: "Only the VIP persona is supported in studio-bridge.",
          },
        })
        return
      }
      const caller = snap.users.find((u) => u.userId === callerId)
      if (!caller?.isAdmin) {
        socket.emit("event", {
          type: "ERROR_OCCURRED",
          data: {
            status: 403,
            error: "Forbidden",
            message: "Only room admins can toggle personas.",
          },
        })
        return
      }
      const { snap: nextSnap, user } = applyUserUpdateToSnapshot(
        snap,
        targetUserId,
        toggleVipOnUser,
      )
      if (!user) return
      setBridgeSnapshot(nextSnap)
      const personaEvent = userHasVip(user) ? "PERSONA_ASSIGNED" : "PERSONA_REMOVED"
      const roomPath = roomSocketPath(roomId)
      io.to(roomPath).emit("event", {
        type: personaEvent,
        data: {
          roomId,
          userId: targetUserId,
          personaId: "vip",
          user,
          users: nextSnap.users,
        },
      })
      io.to(roomPath).emit("event", {
        type: "USER_JOINED",
        data: { roomId, user, users: nextSnap.users },
      })
    })

    socket.on(
      "APPLY_DEPUTY_BULK_ACTION",
      (data: { action?: "deputize_all" | "dedeputize_all" } | undefined) => {
        const roomId = socket.data.roomId as string | undefined
        const callerId = socket.data.userId as string | undefined
        const snap = getBridgeSnapshot()
        const action = data?.action
        if (
          !roomId ||
          !callerId ||
          !snap ||
          snap.roomId !== roomId ||
          (action !== "deputize_all" && action !== "dedeputize_all")
        ) {
          socket.emit("event", {
            type: "ERROR_OCCURRED",
            data: {
              status: 400,
              error: "Bad Request",
              message: "Invalid deputy bulk action.",
            },
          })
          return
        }
        const caller = snap.users.find((u) => u.userId === callerId)
        if (!caller?.isAdmin) {
          socket.emit("event", {
            type: "ERROR_OCCURRED",
            data: {
              status: 403,
              error: "Forbidden",
              message: "You are not a room admin.",
            },
          })
          return
        }
        const isDeputyDj = action === "deputize_all"
        const users = snap.users.map((u) => ({ ...u, isDeputyDj }))
        setBridgeSnapshot({ ...snap, users })
        const roomPath = roomSocketPath(roomId)
        const user = users[0]
        if (user) {
          io.to(roomPath).emit("event", {
            type: "USER_JOINED",
            data: { roomId, user, users },
          })
        }
        io.to(roomPath).emit("event", {
          type: "DEPUTY_BULK_APPLIED",
          data: { roomId, action },
        })
        io.to(roomPath).emit("event", {
          type: "MESSAGE_RECEIVED",
          data: {
            roomId,
            message: {
              user: { username: "system", id: "system", userId: "system" },
              content:
                action === "deputize_all"
                  ? "All users have been promoted to deputy DJs"
                  : "All deputy DJ sessions have ended",
              meta: { type: "alert", status: "info" },
              timestamp: new Date().toISOString(),
            },
          },
        })
      },
    )

    socket.on("DESIGNATE_ADMIN", (targetUserId: string) => {
      const roomId = socket.data.roomId as string | undefined
      const snap = getBridgeSnapshot()
      if (!roomId || !snap || snap.roomId !== roomId || typeof targetUserId !== "string") {
        return
      }
      const { snap: nextSnap, user } = applyUserUpdateToSnapshot(snap, targetUserId, (u) => ({
        ...u,
        isAdmin: !u.isAdmin,
      }))
      if (!user) return
      setBridgeSnapshot(nextSnap)
      io.to(roomSocketPath(roomId)).emit("event", {
        type: "USER_JOINED",
        data: { roomId, user, users: nextSnap.users },
      })
    })

    socket.on("VIEW_AS_USER", (payload: { userId?: string; username?: string }) => {
      const roomId = socket.data.roomId as string | undefined
      const snap = getBridgeSnapshot()
      if (!roomId || !snap || snap.roomId !== roomId) return
      const newUser = resolveBridgeUser(snap, payload.userId, payload.username)
      applyViewAsToSocket(socket, snap, newUser)
    })

    socket.on("GET_MY_GAME_STATE", () => {
      const roomId = socket.data.roomId as string | undefined
      const uid = socket.data.userId as string | undefined
      const snap = getBridgeSnapshot()
      if (!roomId || !uid || !snap || snap.roomId !== roomId) {
        socket.emit("event", {
          type: "USER_GAME_STATE",
          data: {
            session: null,
            state: null,
            inventory: null,
            itemDefinitions: [],
            pluginUserState: {},
          },
        })
        return
      }
      socket.emit("event", {
        type: "USER_GAME_STATE",
        data: buildUserGameStatePayload(snap, uid),
      })
    })

    socket.on("GET_ROOM_GAME_STATE", () => {
      const roomId = socket.data.roomId as string | undefined
      const snap = getBridgeSnapshot()
      if (!roomId || !snap || snap.roomId !== roomId) {
        socket.emit("event", {
          type: "ROOM_GAME_STATE",
          data: { sessionId: null, modifiersByUserId: {} },
        })
        return
      }
      socket.emit("event", {
        type: "ROOM_GAME_STATE",
        data: buildRoomGameStateSnapshot(snap),
      })
    })

    socket.on("GET_ALL_LISTENER_GAME_STATES", () => {
      const roomId = socket.data.roomId as string | undefined
      const snap = getBridgeSnapshot()
      if (!roomId || !snap || snap.roomId !== roomId) {
        socket.emit("event", {
          type: "ALL_LISTENER_GAME_STATES",
          data: {
            session: null,
            listeners: [],
            itemDefinitions: [],
          },
        })
        return
      }
      socket.emit("event", {
        type: "ALL_LISTENER_GAME_STATES",
        data: buildAllListenerGameStatesPayload(snap),
      })
    })

    socket.on("GET_ROOM_SETTINGS", (_url?: string) => {
      const roomId = socket.data.roomId as string | undefined
      const snap = getBridgeSnapshot()
      if (!roomId) return
      socket.emit("event", {
        type: "ROOM_SETTINGS",
        data: {
          room: stubStudioBridgeRoom(roomId, snap ?? null, bridgeRoomTimestampIso()),
          pluginConfigs: snap?.pluginConfigs ?? {},
        },
      })
    })

    socket.on(
      "SET_ACTIVE_SEGMENT",
      (data: { segmentId?: string; showSegmentId?: string; presetMode?: string }) => {
        const roomId = socket.data.roomId as string | undefined
        const userId = socket.data.userId as string | undefined
        const snap = getBridgeSnapshot()
        const segmentId = typeof data?.segmentId === "string" ? data.segmentId : undefined

        if (!roomId || !userId || !segmentId || !snap || snap.roomId !== roomId) {
          socket.emit("event", {
            type: "ERROR_OCCURRED",
            data: {
              status: 400,
              error: "Bad Request",
              message: "Not in a room or missing segment.",
            },
          })
          return
        }

        const roomUser = snap.users.find((u) => u.userId === userId)
        if (!roomUser?.isAdmin) {
          socket.emit("event", {
            type: "ERROR_OCCURRED",
            data: {
              status: 403,
              error: "Forbidden",
              message: "You are not a room admin.",
            },
          })
          return
        }

        const showSegmentId =
          typeof data.showSegmentId === "string" ? data.showSegmentId : undefined
        setRoomActivation(roomId, {
          activeSegmentId: segmentId,
          activeShowSegmentId: showSegmentId,
        })

        const room = stubStudioBridgeRoom(roomId, snap, bridgeRoomTimestampIso())
        io.to(roomSocketPath(roomId)).emit("event", {
          type: "ROOM_SETTINGS_UPDATED",
          data: {
            roomId,
            room,
            pluginConfigs: snap.pluginConfigs,
          },
        })

        const stub = snap.segmentTracksStub
        if (stub && stub.count > 0 && (!showSegmentId || stub.showSegmentId === showSegmentId)) {
          socket.emit("event", {
            type: "SEGMENT_TRACKS_AVAILABLE",
            data: {
              showSegmentId: stub.showSegmentId,
              segmentTitle: stub.segmentTitle,
              count: stub.count,
              allowTop: room.playbackMode === "app-controlled",
            },
          })
        }
      },
    )

    socket.on(
      "INJECT_SEGMENT_TRACKS",
      (data: { showSegmentId?: string; placement?: "top" | "bottom" }) => {
        const roomId = socket.data.roomId as string | undefined
        const userId = socket.data.userId as string | undefined
        const snap = getBridgeSnapshot()
        const showSegmentId =
          typeof data?.showSegmentId === "string" ? data.showSegmentId : undefined
        const placement = data?.placement

        if (
          !roomId ||
          !userId ||
          !showSegmentId ||
          (placement !== "top" && placement !== "bottom") ||
          !snap ||
          snap.roomId !== roomId
        ) {
          socket.emit("event", {
            type: "ERROR_OCCURRED",
            data: {
              status: 400,
              error: "Bad Request",
              message: "Invalid segment track injection request.",
            },
          })
          return
        }

        const roomUser = snap.users.find((u) => u.userId === userId)
        if (!roomUser?.isAdmin) {
          socket.emit("event", {
            type: "ERROR_OCCURRED",
            data: {
              status: 403,
              error: "Forbidden",
              message: "You are not a room admin.",
            },
          })
          return
        }

        const room = stubStudioBridgeRoom(roomId, snap, bridgeRoomTimestampIso())
        if (placement === "top" && room.playbackMode !== "app-controlled") {
          socket.emit("event", {
            type: "ERROR_OCCURRED",
            data: {
              status: 400,
              error: "Bad Request",
              message: "Top placement is only available in app-controlled playback mode.",
            },
          })
          return
        }

        socket.emit("event", {
          type: "SEGMENT_TRACKS_INJECTED",
          data: {
            showSegmentId,
            added: snap.segmentTracksStub?.count ?? 0,
            skipped: 0,
          },
        })
      },
    )

    socket.on(
      "GET_LATEST_ROOM_DATA",
      (_snapshot: { id: string; lastMessageTime?: number; lastPlaylistItemTime?: number }) => {
        const roomId = socket.data.roomId as string | undefined
        const snap = getBridgeSnapshot()
        if (!roomId || !snap || snap.roomId !== roomId) return
        socket.emit("event", {
          type: "ROOM_DATA",
          data: {
            room: stubRoomForRoomData(roomId, snap, bridgeRoomTimestampIso()),
            messages: mergeTripChat(roomId, snap.chat),
            playlist: [],
            scheduleSnapshot: null,
          },
        })
      },
    )

    socket.on(
      "USE_INVENTORY_ITEM",
      async (data: {
        itemId?: string
        targetUserId?: string
        targetQueueItemId?: string
        targetInventoryItemId?: string
        targetInventoryItemIds?: string[]
        targetArtifactId?: string
        formValues?: Record<string, unknown>
      }) => {
        const roomId = socket.data.roomId as string | undefined
        const userId = socket.data.userId as string | undefined
        if (!roomId || !userId || !data?.itemId) {
          socket.emit("event", {
            type: "INVENTORY_ACTION_RESULT",
            data: { success: false, message: "Not in a room or missing itemId." },
          })
          return
        }
        const forwarded = await forwardRoomUiCommandToStudio(io, roomId, {
          kind: "USE_INVENTORY_ITEM",
          roomId,
          userId,
          itemId: data.itemId,
          ...(data.targetUserId != null ? { targetUserId: data.targetUserId } : {}),
          ...(data.targetQueueItemId != null ? { targetQueueItemId: data.targetQueueItemId } : {}),
          ...(data.targetInventoryItemId != null
            ? { targetInventoryItemId: data.targetInventoryItemId }
            : {}),
          ...(data.targetInventoryItemIds != null
            ? { targetInventoryItemIds: data.targetInventoryItemIds }
            : {}),
          ...(data.targetArtifactId != null ? { targetArtifactId: data.targetArtifactId } : {}),
          ...(data.formValues != null ? { formValues: data.formValues } : {}),
        })
        socket.emit("event", {
          type: "INVENTORY_ACTION_RESULT",
          data: forwarded
            ? { success: true, message: "Applied in Game Studio sandbox." }
            : {
                success: false,
                message:
                  "Game Studio is not connected to the bridge. Run `make game-studio` and keep that tab open.",
              },
        })
      },
    )

    socket.on("PEEK_USER_INVENTORY", async (data: { targetUserId?: string; itemId?: string }) => {
      const roomId = socket.data.roomId as string | undefined
      const userId = socket.data.userId as string | undefined
      const targetUserId = data?.targetUserId?.trim()
      if (!roomId || !userId || !targetUserId) {
        socket.emit("event", {
          type: "USER_INVENTORY_PEEK_RESULT",
          data: { success: false, message: "Not in a room or missing targetUserId." },
        })
        return
      }
      if (userId === targetUserId) {
        socket.emit("event", {
          type: "USER_INVENTORY_PEEK_RESULT",
          data: { success: false, message: "Cannot peek your own inventory" },
        })
        return
      }

      const snap = getBridgeSnapshot()
      if (!snap || snap.roomId !== roomId) {
        socket.emit("event", {
          type: "USER_INVENTORY_PEEK_RESULT",
          data: {
            success: false,
            message:
              "Game Studio is not connected to the bridge. Run `make game-studio` and keep that tab open.",
          },
        })
        return
      }

      if (!snap.users.some((u) => u.userId === targetUserId)) {
        socket.emit("event", {
          type: "USER_INVENTORY_PEEK_RESULT",
          data: { success: false, message: "That user is not in this room" },
        })
        return
      }

      if (!snap.activeSession) {
        socket.emit("event", {
          type: "USER_INVENTORY_PEEK_RESULT",
          data: { success: false, message: "No active game session" },
        })
        return
      }

      const policyResult = evaluatePeekPolicy({
        actorUserId: userId,
        targetUserId,
        allowTrading: snap.activeSession.config.allowTrading === true,
        actorModifiers: snap.userStates[userId]?.modifiers,
        itemId: data?.itemId,
        actorInventory: snap.inventories[userId] ?? [],
        itemDefinitions: snap.itemDefinitions,
      })
      if (!policyResult.ok) {
        socket.emit("event", {
          type: "USER_INVENTORY_PEEK_RESULT",
          data: { success: false, message: policyResult.message },
        })
        return
      }

      // Shared with the production server so the sandbox payload cannot drift.
      const items = hydratePeekItems(snap.inventories[targetUserId] ?? [], snap.itemDefinitions)

      socket.emit("event", {
        type: "USER_INVENTORY_PEEK_RESULT",
        data: { success: true, targetUserId, items },
      })
    })

    socket.on("SELL_INVENTORY_ITEM", async (data: { itemId?: string }) => {
      const roomId = socket.data.roomId as string | undefined
      const userId = socket.data.userId as string | undefined
      if (!roomId || !userId || !data?.itemId) {
        socket.emit("event", {
          type: "INVENTORY_ACTION_RESULT",
          data: { success: false, message: "Not in a room or missing itemId." },
        })
        return
      }
      const forwarded = await forwardRoomUiCommandToStudio(io, roomId, {
        kind: "SELL_INVENTORY_ITEM",
        roomId,
        userId,
        itemId: data.itemId,
      })
      socket.emit("event", {
        type: "INVENTORY_ACTION_RESULT",
        data: forwarded
          ? { success: true, message: "Applied in Game Studio sandbox." }
          : {
              success: false,
              message:
                "Game Studio is not connected to the bridge. Run `make game-studio` and keep that tab open.",
            },
      })
    })

    /**
     * Sandbox gift/trade: escrow + accept (mirrors production ADR 0114 protocol).
     */
    socket.on(
      "OFFER_GIFT",
      async (data: { itemId?: string; toUserId?: string; quantity?: number }) => {
        const roomId = socket.data.roomId as string | undefined
        const userId = socket.data.userId as string | undefined
        if (!roomId || !userId || !data?.itemId || !data?.toUserId) {
          socket.emit("event", {
            type: "GIFT_ACTION_RESULT",
            data: { success: false, message: "Missing fields." },
          })
          return
        }
        const ack = await forwardRoomUiCommandToStudioWithAck(io, roomId, {
          kind: "OFFER_GIFT",
          roomId,
          userId,
          toUserId: data.toUserId,
          itemId: data.itemId,
          quantity: data.quantity ?? 1,
        })
        if (!ack) {
          socket.emit("event", {
            type: "GIFT_ACTION_RESULT",
            data: { success: false, message: studioNotConnectedMessage() },
          })
          return
        }
        socket.emit("event", {
          type: "GIFT_ACTION_RESULT",
          data: {
            success: ack.success === true,
            message: ack.message,
            offer: ack.offer,
          },
        })
        if (ack.success && ack.offer) {
          io.to(roomSocketPath(roomId)).emit("event", {
            type: "GIFT_OFFERED",
            data: { offer: ack.offer },
          })
        }
      },
    )

    socket.on("ACCEPT_GIFT", async (data: { offerId?: string }) => {
      const roomId = socket.data.roomId as string | undefined
      const userId = socket.data.userId as string | undefined
      if (!roomId || !userId || !data?.offerId) {
        socket.emit("event", {
          type: "GIFT_ACTION_RESULT",
          data: { success: false, message: "Missing fields." },
        })
        return
      }
      const ack = await forwardRoomUiCommandToStudioWithAck(io, roomId, {
        kind: "ACCEPT_GIFT",
        roomId,
        userId,
        offerId: data.offerId,
      })
      if (!ack) {
        socket.emit("event", {
          type: "GIFT_ACTION_RESULT",
          data: { success: false, message: studioNotConnectedMessage() },
        })
        return
      }
      socket.emit("event", {
        type: "GIFT_ACTION_RESULT",
        data: { success: ack.success === true, message: ack.message, offer: ack.offer },
      })
      if (ack.success) {
        io.to(roomSocketPath(roomId)).emit("event", {
          type: "GIFT_COMPLETED",
          data: { offer: ack.offer },
        })
      }
    })

    socket.on("DECLINE_GIFT", async (data: { offerId?: string }) => {
      const roomId = socket.data.roomId as string | undefined
      const userId = socket.data.userId as string | undefined
      if (!roomId || !userId || !data?.offerId) {
        socket.emit("event", {
          type: "GIFT_ACTION_RESULT",
          data: { success: false, message: "Missing fields." },
        })
        return
      }
      const ack = await forwardRoomUiCommandToStudioWithAck(io, roomId, {
        kind: "DECLINE_GIFT",
        roomId,
        userId,
        offerId: data.offerId,
      })
      if (!ack) {
        socket.emit("event", {
          type: "GIFT_ACTION_RESULT",
          data: { success: false, message: studioNotConnectedMessage() },
        })
        return
      }
      socket.emit("event", {
        type: "GIFT_ACTION_RESULT",
        data: { success: ack.success === true, message: ack.message, offer: ack.offer },
      })
      if (ack.success) {
        io.to(roomSocketPath(roomId)).emit("event", {
          type: "GIFT_DECLINED",
          data: { offer: ack.offer },
        })
      }
    })

    socket.on("CANCEL_GIFT", async (data: { offerId?: string }) => {
      const roomId = socket.data.roomId as string | undefined
      const userId = socket.data.userId as string | undefined
      if (!roomId || !userId || !data?.offerId) {
        socket.emit("event", {
          type: "GIFT_ACTION_RESULT",
          data: { success: false, message: "Missing fields." },
        })
        return
      }
      const ack = await forwardRoomUiCommandToStudioWithAck(io, roomId, {
        kind: "CANCEL_GIFT",
        roomId,
        userId,
        offerId: data.offerId,
      })
      if (!ack) {
        socket.emit("event", {
          type: "GIFT_ACTION_RESULT",
          data: { success: false, message: studioNotConnectedMessage() },
        })
        return
      }
      socket.emit("event", {
        type: "GIFT_ACTION_RESULT",
        data: { success: ack.success === true, message: ack.message, offer: ack.offer },
      })
      if (ack.success) {
        io.to(roomSocketPath(roomId)).emit("event", {
          type: "GIFT_CANCELLED",
          data: { offer: ack.offer },
        })
      }
    })

    const emitTradeResult = (
      sock: typeof socket,
      roomId: string,
      ack: StudioCommandAck | null,
      eventType: "TRADE_UPDATED" | "TRADE_COMPLETED" | "TRADE_CANCELLED",
      options?: { cancelledByUserId?: string },
    ) => {
      if (!ack) {
        sock.emit("event", {
          type: "TRADE_ACTION_RESULT",
          data: { success: false, message: studioNotConnectedMessage() },
        })
        return
      }
      sock.emit("event", {
        type: "TRADE_ACTION_RESULT",
        data: {
          success: ack.success === true,
          message: ack.message,
          trade: ack.trade,
          invite: ack.invite,
        },
      })
      if (ack.success && ack.trade) {
        io.to(roomSocketPath(roomId)).emit("event", {
          type: eventType,
          data:
            eventType === "TRADE_CANCELLED"
              ? {
                  trade: ack.trade,
                  reason: "user",
                  cancelledByUserId: options?.cancelledByUserId,
                }
              : { trade: ack.trade },
        })
      }
    }

    const emitInviteResult = (
      sock: typeof socket,
      roomId: string,
      ack: StudioCommandAck | null,
      eventType:
        | "TRADE_INVITE_OFFERED"
        | "TRADE_INVITE_DECLINED"
        | "TRADE_INVITE_CANCELLED"
        | "TRADE_INVITE_EXPIRED",
    ) => {
      if (!ack) {
        sock.emit("event", {
          type: "TRADE_ACTION_RESULT",
          data: { success: false, message: studioNotConnectedMessage() },
        })
        return
      }
      sock.emit("event", {
        type: "TRADE_ACTION_RESULT",
        data: {
          success: ack.success === true,
          message: ack.message,
          invite: ack.invite,
          trade: ack.trade,
        },
      })
      if (ack.success && ack.invite) {
        io.to(roomSocketPath(roomId)).emit("event", {
          type: eventType,
          data: { invite: ack.invite },
        })
      }
    }

    socket.on("TRADE_INVITE", async (data: { toUserId?: string }) => {
      const roomId = socket.data.roomId as string | undefined
      const userId = socket.data.userId as string | undefined
      if (!roomId || !userId || !data?.toUserId) {
        socket.emit("event", {
          type: "TRADE_ACTION_RESULT",
          data: { success: false, message: "Missing fields." },
        })
        return
      }
      const ack = await forwardRoomUiCommandToStudioWithAck(io, roomId, {
        kind: "TRADE_INVITE",
        roomId,
        userId,
        toUserId: data.toUserId,
      })
      emitInviteResult(socket, roomId, ack, "TRADE_INVITE_OFFERED")
    })

    socket.on("TRADE_RESPOND", async (data: { tradeId?: string; accept?: boolean }) => {
      const roomId = socket.data.roomId as string | undefined
      const userId = socket.data.userId as string | undefined
      if (!roomId || !userId || !data?.tradeId || data.accept == null) {
        socket.emit("event", {
          type: "TRADE_ACTION_RESULT",
          data: { success: false, message: "Missing fields." },
        })
        return
      }
      const ack = await forwardRoomUiCommandToStudioWithAck(io, roomId, {
        kind: "TRADE_RESPOND",
        roomId,
        userId,
        tradeId: data.tradeId,
        accept: data.accept,
      })
      if (ack?.success && data.accept === false) {
        emitInviteResult(socket, roomId, ack, "TRADE_INVITE_DECLINED")
        return
      }
      if (ack?.success && data.accept === true && ack.trade) {
        io.to(roomSocketPath(roomId)).emit("event", {
          type: "TRADE_INVITE_ACCEPTED",
          data: { trade: ack.trade },
        })
      }
      emitTradeResult(socket, roomId, ack, "TRADE_UPDATED")
    })

    socket.on(
      "TRADE_SET_OFFER",
      async (data: { tradeId?: string; items?: { itemId: string; quantity: number }[] }) => {
        const roomId = socket.data.roomId as string | undefined
        const userId = socket.data.userId as string | undefined
        if (!roomId || !userId || !data?.tradeId || !Array.isArray(data.items)) {
          socket.emit("event", {
            type: "TRADE_ACTION_RESULT",
            data: { success: false, message: "Missing fields." },
          })
          return
        }
        const ack = await forwardRoomUiCommandToStudioWithAck(io, roomId, {
          kind: "TRADE_SET_OFFER",
          roomId,
          userId,
          tradeId: data.tradeId,
          items: data.items,
        })
        emitTradeResult(socket, roomId, ack, "TRADE_UPDATED")
      },
    )

    socket.on("TRADE_SET_MESSAGE", async (data: { tradeId?: string; message?: string }) => {
      const roomId = socket.data.roomId as string | undefined
      const userId = socket.data.userId as string | undefined
      if (!roomId || !userId || !data?.tradeId || typeof data.message !== "string") {
        socket.emit("event", {
          type: "TRADE_ACTION_RESULT",
          data: { success: false, message: "Missing fields." },
        })
        return
      }
      const ack = await forwardRoomUiCommandToStudioWithAck(io, roomId, {
        kind: "TRADE_SET_MESSAGE",
        roomId,
        userId,
        tradeId: data.tradeId,
        message: data.message,
      })
      emitTradeResult(socket, roomId, ack, "TRADE_UPDATED")
    })

    socket.on("TRADE_TYPING", async (data: { tradeId?: string; typing?: boolean }) => {
      const roomId = socket.data.roomId as string | undefined
      const userId = socket.data.userId as string | undefined
      if (!roomId || !userId || !data?.tradeId || typeof data.typing !== "boolean") return
      const ack = await forwardRoomUiCommandToStudioWithAck(io, roomId, {
        kind: "TRADE_TYPING",
        roomId,
        userId,
        tradeId: data.tradeId,
        typing: data.typing,
      })
      if (ack?.success) {
        await emitTradeTypingToCounterpart(io, roomId, userId, {
          tradeId: data.tradeId,
          typing: data.typing,
        })
      }
    })

    socket.on("TRADE_LOCK", async (data: { tradeId?: string }) => {
      const roomId = socket.data.roomId as string | undefined
      const userId = socket.data.userId as string | undefined
      if (!roomId || !userId || !data?.tradeId) {
        socket.emit("event", {
          type: "TRADE_ACTION_RESULT",
          data: { success: false, message: "Missing fields." },
        })
        return
      }
      const ack = await forwardRoomUiCommandToStudioWithAck(io, roomId, {
        kind: "TRADE_LOCK",
        roomId,
        userId,
        tradeId: data.tradeId,
      })
      emitTradeResult(socket, roomId, ack, "TRADE_UPDATED")
    })

    socket.on("TRADE_UNLOCK", async (data: { tradeId?: string }) => {
      const roomId = socket.data.roomId as string | undefined
      const userId = socket.data.userId as string | undefined
      if (!roomId || !userId || !data?.tradeId) {
        socket.emit("event", {
          type: "TRADE_ACTION_RESULT",
          data: { success: false, message: "Missing fields." },
        })
        return
      }
      const ack = await forwardRoomUiCommandToStudioWithAck(io, roomId, {
        kind: "TRADE_UNLOCK",
        roomId,
        userId,
        tradeId: data.tradeId,
      })
      emitTradeResult(socket, roomId, ack, "TRADE_UPDATED")
    })

    socket.on("TRADE_CONFIRM", async (data: { tradeId?: string }) => {
      const roomId = socket.data.roomId as string | undefined
      const userId = socket.data.userId as string | undefined
      if (!roomId || !userId || !data?.tradeId) {
        socket.emit("event", {
          type: "TRADE_ACTION_RESULT",
          data: { success: false, message: "Missing fields." },
        })
        return
      }
      const ack = await forwardRoomUiCommandToStudioWithAck(io, roomId, {
        kind: "TRADE_CONFIRM",
        roomId,
        userId,
        tradeId: data.tradeId,
      })
      const completed =
        ack?.success === true &&
        ack.trade &&
        typeof ack.trade === "object" &&
        (ack.trade as { status?: string }).status === "completed"
      emitTradeResult(socket, roomId, ack, completed ? "TRADE_COMPLETED" : "TRADE_UPDATED")
    })

    socket.on("TRADE_CANCEL", async (data: { tradeId?: string }) => {
      const roomId = socket.data.roomId as string | undefined
      const userId = socket.data.userId as string | undefined
      if (!roomId || !userId || !data?.tradeId) {
        socket.emit("event", {
          type: "TRADE_ACTION_RESULT",
          data: { success: false, message: "Missing fields." },
        })
        return
      }
      const ack = await forwardRoomUiCommandToStudioWithAck(io, roomId, {
        kind: "TRADE_CANCEL",
        roomId,
        userId,
        tradeId: data.tradeId,
      })
      if (ack?.success && ack.invite && !ack.trade) {
        const inviteEvent =
          ack.invite.fromUserId === userId ? "TRADE_INVITE_CANCELLED" : "TRADE_INVITE_DECLINED"
        emitInviteResult(socket, roomId, ack, inviteEvent)
        return
      }
      emitTradeResult(socket, roomId, ack, "TRADE_CANCELLED", { cancelledByUserId: userId })
    })

    socket.on("SEND_MESSAGE", async (message: string | { content?: string }) => {
      const roomId = socket.data.roomId as string | undefined
      const userId = socket.data.userId as string | undefined
      if (!roomId || !userId) return
      const raw =
        typeof message === "string"
          ? message
          : message && typeof message === "object" && message.content != null
            ? String(message.content)
            : ""
      const trimmed = raw.trim()
      if (!trimmed) return
      const ack = await forwardRoomUiCommandToStudioWithAck(io, roomId, {
        kind: "SEND_MESSAGE",
        roomId,
        userId,
        username: socket.data.username as string | undefined,
        content: trimmed,
      })
      // Game Studio owns chat; say so instead of swallowing the message.
      if (!ack) {
        socket.emit("event", {
          type: "MESSAGE_RECEIVED",
          data: { roomId, message: bridgeNotice(studioNotConnectedMessage()) },
        })
      }
    })

    socket.on("REMOVE_FROM_QUEUE", async (data: { trackId?: string }) => {
      const roomId = socket.data.roomId as string | undefined
      const userId = socket.data.userId as string | undefined
      const trackId = typeof data?.trackId === "string" ? data.trackId : undefined
      const snap = getBridgeSnapshot()
      if (!roomId || !userId || !trackId || !snap || snap.roomId !== roomId) {
        socket.emit("event", {
          type: "REMOVE_FROM_QUEUE_FAILURE",
          data: {
            trackId: trackId ?? "",
            message: "Not in a room or missing track.",
          },
        })
        return
      }
      const roomUser = snap.users.find((u) => u.userId === userId)
      const isAdmin = roomUser?.isAdmin === true
      const forwarded = await forwardRoomUiCommandToStudio(io, roomId, {
        kind: "REMOVE_FROM_QUEUE",
        roomId,
        userId,
        trackId,
        isAdmin,
      })
      if (!forwarded) {
        socket.emit("event", {
          type: "REMOVE_FROM_QUEUE_FAILURE",
          data: {
            trackId,
            message:
              "Game Studio is not connected to the bridge. Run `make game-studio` and keep that tab open.",
          },
        })
      }
      /** Success/failure is emitted by Game Studio via POST `/preview/queue-remove-result`. */
    })

    socket.on("CANCEL_HELD_QUEUE", async (data: { trackId?: string }) => {
      const trackId = typeof data?.trackId === "string" ? data.trackId : ""
      socket.emit("event", {
        type: "CANCEL_HELD_QUEUE_SUCCESS",
        data: { trackId },
      })
    })

    socket.on("SET_QUEUE_SPLIT", async (data: { belowKey?: string }) => {
      const roomId = socket.data.roomId as string | undefined
      const userId = socket.data.userId as string | undefined
      const belowKey = typeof data?.belowKey === "string" ? data.belowKey : undefined
      const snap = getBridgeSnapshot()
      if (!roomId || !userId || !belowKey || !snap || snap.roomId !== roomId) {
        socket.emit("event", {
          type: "SET_QUEUE_SPLIT_FAILURE",
          data: { message: "Not in a room or missing split position." },
        })
        return
      }
      const roomUser = snap.users.find((u) => u.userId === userId)
      if (!roomUser?.isAdmin) {
        socket.emit("event", {
          type: "SET_QUEUE_SPLIT_FAILURE",
          data: { message: "Not authorized to set the queue split" },
        })
        return
      }
      const playable = snap.queue.filter((item) => !item.locked)
      const index = playable.findIndex((item) => canonicalQueueTrackKey(item) === belowKey)
      if (index < 0) {
        socket.emit("event", {
          type: "SET_QUEUE_SPLIT_FAILURE",
          data: { message: "Invalid queue split position" },
        })
        return
      }
      const nextSplitKey = index === 0 ? null : belowKey
      const nextSnap = withNormalizedSplitKey({ ...snap, splitKey: nextSplitKey })
      setBridgeSnapshot(nextSnap)
      socket.emit("event", { type: "SET_QUEUE_SPLIT_SUCCESS" })
      emitQueueChanged(io, roomId, nextSnap)
    })

    socket.on("REMOVE_QUEUE_SPLIT", async () => {
      const roomId = socket.data.roomId as string | undefined
      const userId = socket.data.userId as string | undefined
      const snap = getBridgeSnapshot()
      if (!roomId || !userId || !snap || snap.roomId !== roomId) {
        socket.emit("event", {
          type: "REMOVE_QUEUE_SPLIT_FAILURE",
          data: { message: "Not in a room." },
        })
        return
      }
      const roomUser = snap.users.find((u) => u.userId === userId)
      if (!roomUser?.isAdmin) {
        socket.emit("event", {
          type: "REMOVE_QUEUE_SPLIT_FAILURE",
          data: { message: "Not authorized to remove the queue split" },
        })
        return
      }
      const nextSnap = withNormalizedSplitKey({ ...snap, splitKey: null })
      setBridgeSnapshot(nextSnap)
      socket.emit("event", { type: "REMOVE_QUEUE_SPLIT_SUCCESS" })
      emitQueueChanged(io, roomId, nextSnap)
    })

    socket.on(
      "EXECUTE_PLUGIN_ACTION",
      async (data: { pluginName?: string; action?: string; params?: Record<string, unknown> }) => {
        const roomId = socket.data.roomId as string | undefined
        const userId = socket.data.userId as string | undefined
        if (!roomId || !userId || !data?.pluginName || !data?.action) {
          socket.emit("event", {
            type: "PLUGIN_ACTION_RESULT",
            data: { success: false, message: "Not in a room or missing plugin action." },
          })
          return
        }
        if (data.pluginName === LYRIC_HERO_PREVIEW_PLUGIN) {
          const { success, message, events } = runStubLyricHeroAction(
            roomId,
            data.action,
            data.params,
          )
          for (const ev of events) {
            io.to(roomSocketPath(roomId)).emit("event", ev)
          }
          socket.emit("event", {
            type: "PLUGIN_ACTION_RESULT",
            data: { success, message },
          })
          return
        }
        if (data.pluginName === ROAD_TRIP_PREVIEW_PLUGIN && getTripSim(roomId)) {
          socket.emit("event", {
            type: "PLUGIN_ACTION_RESULT",
            data: {
              success: false,
              message: "The Game Studio trip simulator is driving this trip. Make changes there.",
            },
          })
          return
        }
        if (data.pluginName === ROAD_TRIP_PREVIEW_PLUGIN) {
          const { success, message, data: actionData, events } = runStubRoadTripAction(
            roomId,
            data.action,
            data.params,
          )
          for (const ev of events) {
            io.to(roomSocketPath(roomId)).emit("event", ev)
          }
          socket.emit("event", {
            type: "PLUGIN_ACTION_RESULT",
            data: {
              success,
              message,
              ...(actionData !== undefined ? { data: actionData } : {}),
              pluginName: data.pluginName,
              action: data.action,
            },
          })
          return
        }
        if (data.pluginName === SKIPPER_PREVIEW_PLUGIN) {
          const { success, message, nextSnap } = runStubSkipperAction(
            getBridgeSnapshot(),
            roomId,
            userId,
            data.action,
          )
          if (nextSnap) {
            setBridgeSnapshot(withNormalizedSplitKey(nextSnap))
            broadcastRefresh(io, roomId)
            io.to(roomSocketPath(roomId)).emit("event", {
              type: `PLUGIN:${SKIPPER_PREVIEW_PLUGIN}:SKIP_STATUS`,
              data: buildStubSkipperState(getBridgeSnapshot(), roomId),
            })
          }
          socket.emit("event", {
            type: "PLUGIN_ACTION_RESULT",
            data: { success, message },
          })
          return
        }
        if (data.pluginName === VOLUME_MANAGER_PLUGIN) {
          const { success, message, events } = runStubVolumeAction(roomId, data.action, data.params)
          for (const ev of events) {
            io.to(roomSocketPath(roomId)).emit("event", ev)
          }
          socket.emit("event", {
            type: "PLUGIN_ACTION_RESULT",
            data: { success, message },
          })
          return
        }
        const forwarded = await forwardRoomUiCommandToStudio(io, roomId, {
          kind: "EXECUTE_PLUGIN_ACTION",
          roomId,
          userId,
          pluginName: data.pluginName,
          action: data.action,
          ...(data.params !== undefined ? { params: data.params } : {}),
        })
        socket.emit("event", {
          type: "PLUGIN_ACTION_RESULT",
          data: forwarded
            ? { success: true, message: "Applied in Game Studio sandbox." }
            : {
                success: false,
                message:
                  "Game Studio is not connected to the bridge. Run `make game-studio` and keep that tab open.",
              },
        })
      },
    )

    socket.on("GET_PLAYBACK_STATE", () => {
      const roomId = socket.data.roomId as string | undefined
      if (!roomId) {
        socket.emit("event", {
          type: "GET_PLAYBACK_STATE_FAILURE",
          data: { message: "Not in a room" },
        })
        return
      }
      socket.emit("event", {
        type: "PLAYBACK_STATE",
        data: stubGetPlaybackState(roomId),
      })
    })

    socket.on("SEEK_PLAYBACK", (payload: { positionMs?: number }) => {
      const roomId = socket.data.roomId as string | undefined
      if (!roomId || typeof payload?.positionMs !== "number") {
        socket.emit("event", {
          type: "SEEK_PLAYBACK_FAILURE",
          data: { message: "Invalid seek request" },
        })
        return
      }
      const result = stubSeekPlayback(roomId, payload.positionMs)
      if (!result.success) {
        socket.emit("event", {
          type: "SEEK_PLAYBACK_FAILURE",
          data: { message: result.message },
        })
        return
      }
      socket.emit("event", {
        type: "SEEK_PLAYBACK_SUCCESS",
        data: { positionMs: result.positionMs },
      })
    })

    socket.on("SET_PLAYBACK_VOLUME", (payload: { volumePercent?: number }) => {
      const roomId = socket.data.roomId as string | undefined
      if (!roomId || typeof payload?.volumePercent !== "number") {
        socket.emit("event", {
          type: "SET_PLAYBACK_VOLUME_FAILURE",
          data: { message: "Invalid volume request" },
        })
        return
      }
      const result = stubSetPlaybackVolume(roomId, payload.volumePercent)
      if (!result.success) {
        socket.emit("event", {
          type: "SET_PLAYBACK_VOLUME_FAILURE",
          data: { message: result.message },
        })
        return
      }
      for (const ev of result.events) {
        io.to(roomSocketPath(roomId)).emit("event", ev)
      }
      socket.emit("event", {
        type: "SET_PLAYBACK_VOLUME_SUCCESS",
        data: { volumePercent: result.volumePercent },
      })
    })

    socket.on("LINK_MEDIA_BRIDGE", () => {
      // Sandbox has no Redis bridge daemon — simulate success for UI wiring.
      socket.emit("event", {
        type: "LINK_MEDIA_BRIDGE_SUCCESS",
        data: { daemonId: "studio-bridge", roomId: socket.data.roomId ?? null },
      })
      socket.emit("event", {
        type: "MEDIA_BRIDGE_STATUS_CHANGED",
        data: {
          roomId: socket.data.roomId,
          connected: true,
          services: ["spotify", "local", "youtube"],
        },
      })
    })

    socket.on("GET_MEDIA_BRIDGE_STATUS", () => {
      // Preview as connected so Add-to-Queue capability filtering sees stub services.
      socket.emit("event", {
        type: "MEDIA_BRIDGE_STATUS_CHANGED",
        data: {
          roomId: socket.data.roomId,
          connected: true,
          services: ["spotify", "local", "youtube"],
        },
      })
    })

    socket.on("GET_MEDIA_BRIDGE_SAY_VOICES", () => {
      socket.emit("event", {
        type: "MEDIA_BRIDGE_SAY_VOICES_RESULT",
        data: {
          voices: [
            { id: "Samantha", name: "Samantha", locale: "en_US" },
            { id: "Zarvox", name: "Zarvox", locale: "en_US" },
            { id: "Whisper", name: "Whisper", locale: "en_US" },
          ],
        },
      })
    })

    socket.on("GET_EFFECTIVE_METADATA_SOURCES", () => {
      socket.emit("event", buildEffectiveMetadataSourcesEvent())
    })

    socket.on(
      "BROWSE_ARTISTS",
      (payload: { source?: string; query?: string; offset?: number; limit?: number }) => {
        const source = typeof payload?.source === "string" ? payload.source : ""
        const deny = requireBrowseableSource(source)
        if (deny) {
          socket.emit("event", {
            type: "BROWSE_ARTISTS_FAILURE",
            data: { message: deny },
          })
          return
        }
        socket.emit("event", stubBrowseArtists(payload?.query, payload?.offset ?? 0, payload?.limit))
      },
    )

    socket.on(
      "BROWSE_ALBUMS",
      (payload: { source?: string; query?: string; offset?: number; limit?: number }) => {
        const source = typeof payload?.source === "string" ? payload.source : ""
        const deny = requireBrowseableSource(source)
        if (deny) {
          socket.emit("event", {
            type: "BROWSE_ALBUMS_FAILURE",
            data: { message: deny },
          })
          return
        }
        socket.emit("event", stubBrowseAlbums(payload?.query, payload?.offset ?? 0, payload?.limit))
      },
    )

    socket.on("BROWSE_ARTIST", (payload: { source?: string; artistId?: string }) => {
      const source = typeof payload?.source === "string" ? payload.source : ""
      const deny = requireBrowseableSource(source)
      if (deny) {
        socket.emit("event", {
          type: "BROWSE_ARTIST_FAILURE",
          data: { message: deny },
        })
        return
      }
      if (!payload?.artistId) {
        socket.emit("event", {
          type: "BROWSE_ARTIST_FAILURE",
          data: { message: "artistId is required" },
        })
        return
      }
      socket.emit("event", stubBrowseArtist(payload.artistId))
    })

    socket.on("BROWSE_ALBUM", (payload: { source?: string; albumId?: string }) => {
      const source = typeof payload?.source === "string" ? payload.source : ""
      const deny = requireBrowseableSource(source)
      if (deny) {
        socket.emit("event", {
          type: "BROWSE_ALBUM_FAILURE",
          data: { message: deny },
        })
        return
      }
      if (!payload?.albumId) {
        socket.emit("event", {
          type: "BROWSE_ALBUM_FAILURE",
          data: { message: "albumId is required" },
        })
        return
      }
      socket.emit("event", stubBrowseAlbum(payload.albumId))
    })

    socket.on("BROWSE_MEDIA_ITEM", (payload: { mediaKey?: string }) => {
      const mediaKey = typeof payload?.mediaKey === "string" ? payload.mediaKey : ""
      if (!mediaKey) {
        socket.emit("event", {
          type: "BROWSE_MEDIA_ITEM_FAILURE",
          data: { message: "mediaKey is required" },
        })
        return
      }
      socket.emit("event", stubBrowseMediaItem(mediaKey))
    })

    socket.on("LIST_MEDIA_ITEM_TRACKS", (payload: { mediaKey?: string }) => {
      const mediaKey = typeof payload?.mediaKey === "string" ? payload.mediaKey : ""
      if (!mediaKey) {
        socket.emit("event", {
          type: "LIST_MEDIA_ITEM_TRACKS_FAILURE",
          data: { message: "mediaKey is required" },
        })
        return
      }
      socket.emit("event", stubListMediaItemTracks(mediaKey))
    })

    socket.on(
      "GET_TRACK_PREVIEW",
      (payload: { trackId?: string; mediaKey?: string; source?: string }) => {
        const trackId = typeof payload?.trackId === "string" ? payload.trackId : ""
        if (!trackId) {
          socket.emit("event", {
            type: "GET_TRACK_PREVIEW_FAILURE",
            data: { message: "trackId is required" },
          })
          return
        }
        socket.emit("event", stubGetTrackPreview())
      },
    )

    socket.on("SEARCH_TRACK", (payload: { query?: string }) => {
      const query = typeof payload?.query === "string" ? payload.query : ""
      if (!query.trim()) {
        socket.emit("event", {
          type: "TRACK_SEARCH_RESULTS_FAILURE",
          data: { message: "Query is required" },
        })
        return
      }
      socket.emit("event", stubSearchTracks(query))
    })

    socket.on("CAST_POLL_VOTE", async (data: { pollId?: string; optionId?: string }) => {
      const roomId = socket.data.roomId as string | undefined
      const userId = socket.data.userId as string | undefined
      const pollId = typeof data?.pollId === "string" ? data.pollId : undefined
      const optionId = typeof data?.optionId === "string" ? data.optionId : undefined

      if (!roomId || !userId || !pollId || !optionId) {
        socket.emit("event", {
          type: "POLL_VOTE_FAILED",
          data: { pollId: pollId ?? "", reason: "UNAUTHORIZED" },
        })
        return
      }

      const ack = await forwardRoomUiCommandToStudioWithAck(io, roomId, {
        kind: "CAST_POLL_VOTE",
        roomId,
        userId,
        pollId,
        optionId,
      })

      if (!ack) {
        socket.emit("event", {
          type: "POLL_VOTE_FAILED",
          data: { pollId, reason: "POLL_NOT_FOUND" },
        })
        return
      }

      if (!ack.success) {
        socket.emit("event", {
          type: "POLL_VOTE_FAILED",
          data: { pollId, reason: ack.voteReason ?? "POLL_NOT_FOUND" },
        })
        return
      }

      socket.emit("event", {
        type: "POLL_VOTE_CONFIRMED",
        data: {
          pollId: ack.pollId ?? pollId,
          optionId: ack.optionId ?? optionId,
          isSwap: ack.isSwap === true,
        },
      })

      if (ack.isSwap !== true) {
        io.to(roomSocketPath(roomId)).emit("event", {
          type: "POLL_VOTE_CAST",
          data: {
            roomId,
            pollId: ack.pollId ?? pollId,
            totalVotes: ack.totalVotes ?? null,
          },
        })
      }
    })

    socket.on(
      "CREATE_POLL",
      async (data: {
        question?: string
        options?: { label: string }[]
        settings?: { hideRunningTotal?: boolean }
        durationMs?: number
      }) => {
        const roomId = socket.data.roomId as string | undefined
        const userId = socket.data.userId as string | undefined
        const snap = getBridgeSnapshot()

        if (!roomId || !userId || !snap || snap.roomId !== roomId) {
          socket.emit("event", {
            type: "ERROR_OCCURRED",
            data: {
              status: 401,
              error: "Unauthorized",
              message: "You must be logged in to a room to create a poll.",
            },
          })
          return
        }

        const roomUser = snap.users.find((u) => u.userId === userId)
        if (!roomUser?.isAdmin) {
          socket.emit("event", {
            type: "ERROR_OCCURRED",
            data: {
              status: 403,
              error: "Forbidden",
              message: "You are not a room admin.",
            },
          })
          return
        }

        const question = typeof data?.question === "string" ? data.question : ""
        const options = Array.isArray(data?.options) ? data.options : []

        const ack = await forwardRoomUiCommandToStudioWithAck(io, roomId, {
          kind: "CREATE_POLL",
          roomId,
          userId,
          question,
          options,
          ...(data?.settings !== undefined ? { settings: data.settings } : {}),
          ...(typeof data?.durationMs === "number" ? { durationMs: data.durationMs } : {}),
        })

        if (!ack) {
          socket.emit("event", {
            type: "ERROR_OCCURRED",
            data: {
              status: 503,
              error: "Studio bridge",
              message: studioNotConnectedMessage(),
            },
          })
          return
        }

        if (!ack.success || !ack.poll) {
          socket.emit("event", {
            type: "ERROR_OCCURRED",
            data: {
              status: ack.message?.includes("already active") ? 409 : 400,
              error: ack.message?.includes("already active") ? "Conflict" : "Bad Request",
              message: ack.message ?? "Could not create poll.",
            },
          })
          return
        }

        io.to(roomSocketPath(roomId)).emit("event", {
          type: "POLL_PUBLISHED",
          data: { roomId, poll: ack.poll },
        })
      },
    )

    socket.on("CLOSE_POLL", async (data: { pollId?: string }) => {
      const roomId = socket.data.roomId as string | undefined
      const userId = socket.data.userId as string | undefined
      const pollId = typeof data?.pollId === "string" ? data.pollId : undefined
      const snap = getBridgeSnapshot()

      if (!roomId || !userId || !pollId || !snap || snap.roomId !== roomId) {
        socket.emit("event", {
          type: "ERROR_OCCURRED",
          data: {
            status: 401,
            error: "Unauthorized",
            message: "You must be logged in to a room to close a poll.",
          },
        })
        return
      }

      const roomUser = snap.users.find((u) => u.userId === userId)
      if (!roomUser?.isAdmin) {
        socket.emit("event", {
          type: "ERROR_OCCURRED",
          data: {
            status: 403,
            error: "Forbidden",
            message: "You are not a room admin.",
          },
        })
        return
      }

      const ack = await forwardRoomUiCommandToStudioWithAck(io, roomId, {
        kind: "CLOSE_POLL",
        roomId,
        userId,
        pollId,
      })

      if (!ack) {
        socket.emit("event", {
          type: "ERROR_OCCURRED",
          data: {
            status: 503,
            error: "Studio bridge",
            message: studioNotConnectedMessage(),
          },
        })
        return
      }

      if (!ack.success || !ack.closedPoll || !ack.results) {
        socket.emit("event", {
          type: "ERROR_OCCURRED",
          data: {
            status: 400,
            error: "Bad Request",
            message: ack.message ?? "Could not close poll.",
          },
        })
        return
      }

      io.to(roomSocketPath(roomId)).emit("event", {
        type: "POLL_CLOSED",
        data: { roomId, poll: ack.closedPoll, results: ack.results },
      })
    })

    socket.on("DELETE_POLL", async (data: { pollId?: string }) => {
      const roomId = socket.data.roomId as string | undefined
      const userId = socket.data.userId as string | undefined
      const pollId = typeof data?.pollId === "string" ? data.pollId : undefined
      const snap = getBridgeSnapshot()

      if (!roomId || !userId || !pollId || !snap || snap.roomId !== roomId) {
        socket.emit("event", {
          type: "ERROR_OCCURRED",
          data: {
            status: 401,
            error: "Unauthorized",
            message: "You must be logged in to a room to delete a poll.",
          },
        })
        return
      }

      const roomUser = snap.users.find((u) => u.userId === userId)
      if (!roomUser?.isAdmin) {
        socket.emit("event", {
          type: "ERROR_OCCURRED",
          data: {
            status: 403,
            error: "Forbidden",
            message: "You are not a room admin.",
          },
        })
        return
      }

      const ack = await forwardRoomUiCommandToStudioWithAck(io, roomId, {
        kind: "DELETE_POLL",
        roomId,
        userId,
        pollId,
      })

      if (!ack) {
        socket.emit("event", {
          type: "ERROR_OCCURRED",
          data: {
            status: 503,
            error: "Studio bridge",
            message: studioNotConnectedMessage(),
          },
        })
        return
      }

      if (!ack.success) {
        socket.emit("event", {
          type: "ERROR_OCCURRED",
          data: {
            status: 404,
            error: "Not Found",
            message: ack.message ?? "Poll not found.",
          },
        })
        return
      }

      io.to(roomSocketPath(roomId)).emit("event", {
        type: "POLL_DELETED",
        data: { roomId, pollId: ack.deletedPollId ?? pollId },
      })
    })

    socket.on(
      "SET_FEEDBACK_TOPICS",
      (data: { topics?: { id?: string; title: string; description?: string }[] }) => {
        const roomId = socket.data.roomId as string | undefined
        const snap = getBridgeSnapshot()
        if (!roomId || !snap || snap.roomId !== roomId) return
        const now = Date.now()
        const topics = (data?.topics ?? []).map((t, i) => ({
          id: t.id ?? `studio-feedback-${i}-${now}`,
          title: t.title,
          description: t.description,
          sortOrder: i,
          status: "active" as const,
          createdAt: now,
          updatedAt: now,
        }))
        snap.feedbackTopics = topics
        io.to(roomSocketPath(roomId)).emit("event", {
          type: "FEEDBACK_TOPICS_CHANGED",
          data: { roomId, topics },
        })
      },
    )

    socket.on(
      "SAVE_FEEDBACK_RESPONSE",
      (data: { topicId?: string; vote?: "up" | "down"; comment?: string }) => {
        const roomId = socket.data.roomId as string | undefined
        const userId = socket.data.userId as string | undefined
        const username = (socket.data.username as string | undefined) ?? "Unknown"
        const topicId = data?.topicId
        if (!roomId || !userId || !topicId) {
          socket.emit("event", {
            type: "FEEDBACK_RESPONSE_FAILED",
            data: { topicId: topicId ?? "", reason: "UNAUTHORIZED" },
          })
          return
        }
        const result = upsertStudioFeedbackResponse({
          roomId,
          userId,
          username,
          topicId,
          vote: data.vote,
          comment: data.comment,
        })
        if (!result.ok) {
          socket.emit("event", {
            type: "FEEDBACK_RESPONSE_FAILED",
            data: { topicId, reason: result.reason },
          })
          return
        }
        socket.emit("event", {
          type: "FEEDBACK_RESPONSE_SAVED",
          data: { response: result.response },
        })
        socket.emit("event", {
          type: "FEEDBACK_INBOX_UPDATED",
          data: {
            entry: {
              topicId: result.response.topicId,
              userId: result.response.userId,
              username,
              vote: result.response.vote,
              comment: result.response.comment,
              updatedAt: result.response.updatedAt,
            },
          },
        })
      },
    )

    socket.on("GET_FEEDBACK_INBOX", () => {
      const roomId = socket.data.roomId as string | undefined
      const snap = getBridgeSnapshot()
      if (!roomId || !snap || snap.roomId !== roomId) return
      const usernameById = new Map(snap.users.map((u) => [u.userId, u.username]))
      const responses = listStudioFeedbackInbox(roomId, usernameById)
      const topics = [
        ...(snap.feedbackTopics ?? buildStubFeedbackTopics()),
        {
          id: GENERAL_FEEDBACK_TOPIC_ID,
          title: "General feedback",
          sortOrder: Number.MAX_SAFE_INTEGER,
          status: "active" as const,
          createdAt: 0,
          updatedAt: 0,
        },
      ]
      socket.emit("event", {
        type: "FEEDBACK_INBOX",
        data: { topics, responses },
      })
    })

    socket.on("GET_STORED_ARTIFACTS", () => {
      const snap = getBridgeSnapshot()
      const artifacts = (snap?.storedArtifacts ?? []).map(toStoredArtifactListing)
      const defsById: Record<string, { storageCapacity?: number; name?: string }> = {}
      for (const def of snap?.itemDefinitions ?? []) {
        defsById[def.id] = def
      }
      socket.emit("event", {
        type: "STORED_ARTIFACTS_RESULT",
        data: { artifacts: hydrateStoredArtifactContainers(artifacts, defsById) },
      })
    })

    socket.on(
      "RETRIEVE_STORED_ARTIFACT",
      async (data: {
        artifactId?: string
        password?: string
        useAccessGrant?: boolean
        contentIds?: string[]
      }) => {
        const roomId = socket.data.roomId as string | undefined
        const userId = socket.data.userId as string | undefined

        const fail = (message: string): void => {
          socket.emit("event", {
            type: "RETRIEVE_STORED_ARTIFACT_RESULT",
            data: { success: false, message },
          })
        }

        if (!roomId || !userId) {
          fail("Not in a room.")
          return
        }

        const artifactId = data?.artifactId?.trim()
        const password = typeof data?.password === "string" ? data.password : ""
        const useAccessGrant = data?.useAccessGrant === true
        if (!artifactId || (!password && !useAccessGrant)) {
          fail("Artifact id and password are required.")
          return
        }

        const studioSockets = await io.in(studioControlRoomPath(roomId)).fetchSockets()
        if (studioSockets.length === 0) {
          fail(
            "Game Studio is not connected to the bridge. Run `make game-studio` and keep that tab open.",
          )
          return
        }

        type StudioEmitWithAck = {
          emit: (ev: string, payload: unknown, ack?: (response: unknown) => void) => void
        }
        const toGameStudio = studioSockets[0]! as unknown as StudioEmitWithAck
        toGameStudio.emit(
          "event",
          {
            type: "STUDIO_BRIDGE_COMMAND",
            data: {
              kind: "RETRIEVE_STORED_ARTIFACT",
              roomId,
              userId,
              artifactId,
              ...(password ? { password } : {}),
              ...(useAccessGrant ? { useAccessGrant: true } : {}),
              ...(Array.isArray(data.contentIds) ? { contentIds: data.contentIds } : {}),
            },
          },
          (response: unknown) => {
            const r = response as { success?: boolean; message?: string } | undefined
            socket.emit("event", {
              type: "RETRIEVE_STORED_ARTIFACT_RESULT",
              data: {
                success: r?.success === true,
                message:
                  r?.message ??
                  (r?.success === true ? "Retrieved from storage." : "Could not retrieve."),
              },
            })
          },
        )
      },
    )

    socket.on(
      "DEPOSIT_STORED_ARTIFACT",
      async (data: {
        artifactId?: string
        password?: string
        targetInventoryItemIds?: string[]
        coinAmount?: number
      }) => {
        const roomId = socket.data.roomId as string | undefined
        const userId = socket.data.userId as string | undefined
        const fail = (message: string): void => {
          socket.emit("event", {
            type: "DEPOSIT_STORED_ARTIFACT_RESULT",
            data: { success: false, message },
          })
        }
        if (!roomId || !userId) {
          fail("Not in a room.")
          return
        }
        const artifactId = data?.artifactId?.trim()
        const password = typeof data?.password === "string" ? data.password : ""
        if (!artifactId || !password) {
          fail("Artifact id and password are required.")
          return
        }
        const studioSockets = await io.in(studioControlRoomPath(roomId)).fetchSockets()
        if (studioSockets.length === 0) {
          fail(
            "Game Studio is not connected to the bridge. Run `make game-studio` and keep that tab open.",
          )
          return
        }
        type StudioEmitWithAck = {
          emit: (ev: string, payload: unknown, ack?: (response: unknown) => void) => void
        }
        const toGameStudio = studioSockets[0]! as unknown as StudioEmitWithAck
        toGameStudio.emit(
          "event",
          {
            type: "STUDIO_BRIDGE_COMMAND",
            data: {
              kind: "DEPOSIT_STORED_ARTIFACT",
              roomId,
              userId,
              artifactId,
              password,
              ...(Array.isArray(data.targetInventoryItemIds)
                ? { targetInventoryItemIds: data.targetInventoryItemIds }
                : {}),
              ...(data.coinAmount != null ? { coinAmount: data.coinAmount } : {}),
            },
          },
          (response: unknown) => {
            const r = response as { success?: boolean; message?: string } | undefined
            socket.emit("event", {
              type: "DEPOSIT_STORED_ARTIFACT_RESULT",
              data: {
                success: r?.success === true,
                message:
                  r?.message ?? (r?.success === true ? "Added to stash." : "Could not add to stash."),
              },
            })
          },
        )
      },
    )
  })
}

function validateSnapshot(body: unknown): BridgeSnapshot | null {
  if (!body || typeof body !== "object") return null
  const o = body as Record<string, unknown>
  if (typeof o.roomId !== "string") return null
  if (!Array.isArray(o.users)) return null
  if (!Array.isArray(o.chat)) return null
  if (!Array.isArray(o.queue)) return null
  if (o.activeSession !== null && typeof o.activeSession !== "object") return null
  if (!o.userStates || typeof o.userStates !== "object") return null
  if (!o.inventories || typeof o.inventories !== "object") return null
  if (!Array.isArray(o.itemDefinitions)) return null
  if (!o.pluginConfigs || typeof o.pluginConfigs !== "object") return null
  if (!o.shoppingByUser || typeof o.shoppingByUser !== "object") return null
  if (o.storedArtifacts !== undefined && !Array.isArray(o.storedArtifacts)) return null

  const storedArtifacts = Array.isArray(o.storedArtifacts) ? o.storedArtifacts : []

  return {
    ...(body as BridgeSnapshot),
    storedArtifacts,
  }
}

let io: IOServer | null = null

const app = express()
app.use(cors({ origin: true, credentials: true }))
app.use(express.json({ limit: "8mb" }))

app.get("/health", (_req, res) => {
  res.status(200).json({ ok: true, service: "studio-bridge" })
})

app.get("/me", (_req, res) => {
  res.status(200).json({
    user: {
      userId: "studio-bridge-http-guest",
      username: "Guest",
      status: "listening",
    },
    isNewUser: false,
  })
})

app.post("/logout", (_req, res) => {
  res.status(200).send("Logged out")
})

const pluginSchemas = buildBridgePluginSchemas()

app.get("/api/plugins", (_req, res) => {
  res.status(200).json({ plugins: pluginSchemas })
})

/** Lobby offline copy reads ready shows; an empty list uses the third-Thursday fallback. */
app.get("/api/public/scheduling/ready-shows", (_req, res) => {
  res.status(200).json({ shows: [] })
})

/** Late-joiner hydration for all plugin component stores (`pluginComponentMachine`). */
app.get("/api/rooms/:roomId/plugins/components", (req, res) => {
  const roomId = req.params.roomId
  res.status(200).json({
    states: {
      [VOLUME_MANAGER_PLUGIN]: buildStubVolumeComponentState(roomId),
      [ROUND_ROBIN_PREVIEW_PLUGIN]: buildStubRoundRobinComponentState(roomId),
      [LYRIC_HERO_PREVIEW_PLUGIN]: buildStubLyricHeroComponentState(roomId),
      [ROAD_TRIP_PREVIEW_PLUGIN]: roadTripComponentState(roomId),
      [SKIPPER_PREVIEW_PLUGIN]: buildStubSkipperState(getBridgeSnapshot(), roomId),
    },
  })
})

/** Late-joiner hydration for a single plugin's component store. Unknown plugins hydrate empty. */
app.get("/api/rooms/:roomId/plugins/:pluginName/components", (req, res) => {
  const { roomId, pluginName } = req.params
  const state =
    pluginName === VOLUME_MANAGER_PLUGIN
      ? buildStubVolumeComponentState(roomId)
      : pluginName === ROUND_ROBIN_PREVIEW_PLUGIN
        ? buildStubRoundRobinComponentState(roomId)
        : pluginName === LYRIC_HERO_PREVIEW_PLUGIN
          ? buildStubLyricHeroComponentState(roomId)
          : pluginName === ROAD_TRIP_PREVIEW_PLUGIN
            ? roadTripComponentState(roomId)
            : pluginName === SKIPPER_PREVIEW_PLUGIN
              ? buildStubSkipperState(getBridgeSnapshot(), roomId)
              : {}
  res.status(200).json({ state })
})

/** Published-show track stats stub for Game Studio playlist preview. */
app.get("/api/rooms/:roomId/track-stats", (_req, res) => {
  res.status(200).json({
    stats: {
      firstPlay: true,
      showCount: 0,
      appearanceCount: 0,
      firstAppearance: null,
      recentAppearances: [],
      topDjs: [],
    },
  })
})

/** Must be registered before `/rooms/:roomId` — otherwise `/rooms/all` is captured as roomId `"all"`. */
app.get("/rooms/all", (_req, res) => {
  const snap = getBridgeSnapshot()
  const refreshedAt = bridgeRoomTimestampIso()
  if (!snap) {
    res.status(200).json({ rooms: [] })
    return
  }
  const room = stubStudioBridgeRoom(snap.roomId, snap, refreshedAt)
  res.status(200).json({
    rooms: [
      {
        ...room,
        creatorName: room.creator,
        userCount: snap.users.length,
        nowPlaying: snap.queue[0] ?? null,
      },
    ],
  })
})

app.get("/rooms/:roomId", (req, res) => {
  const roomId = req.params.roomId
  const snap = getBridgeSnapshot()
  const doc = stubStudioBridgeRoom(
    roomId,
    snap && snap.roomId === roomId ? snap : null,
    bridgeRoomTimestampIso(),
  )
  res.status(200).json({
    room: doc,
    scheduleSnapshot: null,
  })
})

/** Game Studio's record picker: Spotify and local album search (ADR 0224 / 0230). */
app.get("/records/search", async (req, res) => {
  const query = typeof req.query.q === "string" ? req.query.q : ""
  res.status(200).json(await searchRecords(query))
})

/** Game Studio's enqueue track picker: Spotify and local song search (ADR 0274). */
app.get("/tracks/search", async (req, res) => {
  const query = typeof req.query.q === "string" ? req.query.q : ""
  res.status(200).json(await searchTracks(query))
})

/** The designer's Navidrome albums, for Game Studio's sandbox library (ADR 0224 / 0230). */
app.get("/records/library", async (_req, res) => {
  try {
    res.status(200).json({ albums: await listLibraryAlbums() })
  } catch (error: unknown) {
    res.status(503).json({ albums: [], error: error instanceof Error ? error.message : "Library failed" })
  }
})

/** Active local library source: live Subsonic or a navidrome.db file (ADR 0230 / 0243). */
app.get("/records/source", (_req, res) => {
  res.status(200).json(getRecordLibrarySourceStatus())
})

app.put("/records/source", (req, res) => {
  const mode = req.body?.mode
  if (mode !== "live" && mode !== "file") {
    res.status(400).json({ error: 'Expected mode "live" or "file"' })
    return
  }
  const path =
    req.body?.path === null
      ? null
      : typeof req.body?.path === "string"
        ? req.body.path
        : undefined
  try {
    const live = parseRecordLibraryLiveBody(req.body?.live)
    res.status(200).json(
      setRecordLibrarySource({ mode: mode as RecordLibraryMode, path, live }),
    )
  } catch (error: unknown) {
    res.status(400).json({
      ...getRecordLibrarySourceStatus(),
      error: error instanceof Error ? error.message : "Could not switch library source",
    })
  }
})

/** macOS file chooser for a navidrome.db path (localhost only). */
app.post("/records/source/browse", async (req, res) => {
  const remote = req.socket.remoteAddress
  if (remote !== "127.0.0.1" && remote !== "::1" && remote !== "::ffff:127.0.0.1") {
    res.status(403).json({ error: "Forbidden" })
    return
  }
  try {
    const result = await browseNavidromeDbPath()
    res.status(200).json(result)
  } catch (error: unknown) {
    res.status(500).json({
      error: error instanceof Error ? error.message : "Could not open file chooser",
    })
  }
})

app.get("/records/local/:id/cover", async (req, res) => {
  const cover = await fetchLocalCover(req.params.id).catch(() => null)
  if (!cover) {
    res.status(404).end()
    return
  }
  res.setHeader("content-type", cover.headers.get("content-type") ?? "image/jpeg")
  res.setHeader("cache-control", "private, max-age=3600")
  res.status(200).send(Buffer.from(await cover.arrayBuffer()))
})

app.get("/records/:source/:id", async (req, res) => {
  try {
    const pick = await getRecordPick(req.params.source, req.params.id)
    if (!pick) {
      res.status(404).json({ error: "Album not found" })
      return
    }
    res.status(200).json({ pick })
  } catch (error: unknown) {
    res.status(503).json({ error: error instanceof Error ? error.message : "Lookup failed" })
  }
})

app.post("/sync", (req, res) => {
  const parsed = validateSnapshot(req.body)
  if (!parsed) {
    res.status(400).json({ error: "Invalid BridgeSnapshot body" })
    return
  }
  const prev = getBridgeSnapshot()
  const merged: BridgeSnapshot =
    parsed.splitKey !== undefined
      ? parsed
      : {
          ...parsed,
          splitKey: prev?.roomId === parsed.roomId ? (prev.splitKey ?? null) : null,
        }
  setBridgeSnapshot(withNormalizedSplitKey(merged))
  res.status(204).end()
  if (io) {
    broadcastRefresh(io, parsed.roomId)
  }
})

/** Game Studio trip simulator snapshot, or `snapshot: null` to clear it (ADR 0221). */
app.post("/trip-sim", (req, res) => {
  const roomId = typeof req.body?.roomId === "string" ? req.body.roomId : null
  const snapshot = req.body?.snapshot
  if (!roomId || (snapshot !== null && !isTripSimSnapshot(snapshot))) {
    res.status(400).json({ error: "Expected { roomId, snapshot: TripSimSnapshot | null }" })
    return
  }
  const events = setTripSim(roomId, snapshot, () => buildStubRoadTripComponentState(roomId))
  res.status(204).end()
  if (!io) return
  for (const event of events) io.to(roomSocketPath(roomId)).emit("event", event)
})

app.post("/broadcast", (req, res) => {
  const roomId = typeof req.body?.roomId === "string" ? req.body.roomId : null
  if (!roomId || !io) {
    res.status(400).json({ error: "Missing roomId or server not ready" })
    return
  }
  broadcastRefresh(io, roomId)
  res.status(204).end()
})

app.post("/emit", (req, res) => {
  const roomId = typeof req.body?.roomId === "string" ? req.body.roomId : null
  const type = typeof req.body?.type === "string" ? req.body.type : null
  if (!roomId || !type || !io) {
    res.status(400).json({ error: "Expected { roomId, type, data? }" })
    return
  }
  const data = req.body?.data
  io.to(roomSocketPath(roomId)).emit("event", { type, data })
  res.status(204).end()
})

/**
 * Apply “view as” to every socket in the room (Listening Room preview tabs).
 * Called from Game Studio so sandbox authors can switch preview identity without the browser console.
 */
app.post("/preview/view-as", async (req, res) => {
  const roomId = typeof req.body?.roomId === "string" ? req.body.roomId : null
  const userId = typeof req.body?.userId === "string" ? req.body.userId : undefined
  const username = typeof req.body?.username === "string" ? req.body.username : undefined
  if (!roomId || !io) {
    res.status(400).json({ error: "Expected { roomId, userId? | username? }" })
    return
  }
  if (!userId && !username) {
    res.status(400).json({ error: "Provide userId or username" })
    return
  }
  const snap = getBridgeSnapshot()
  if (!snap || snap.roomId !== roomId) {
    res.status(404).json({ error: "No snapshot for this room" })
    return
  }
  const newUser = resolveBridgeUser(snap, userId, username)
  try {
    const sockets = await io.in(roomSocketPath(roomId)).fetchSockets()
    for (const s of sockets) {
      applyViewAsToSocket(s, snap, newUser)
    }
    res.status(204).end()
  } catch (e) {
    console.error("[studio-bridge] POST /preview/view-as", e)
    res.status(500).json({ error: String(e) })
  }
})

const httpServer = http.createServer(app)

io = new Server(httpServer, {
  cors: { origin: true, credentials: true },
  transports: ["websocket", "polling"],
})

wireSocketHandlers(io)

/**
 * Game Studio reports queue removal outcome after mutating the sandbox (Listening Room awaits socket events).
 * Localhost-only — same origin as Game Studio → bridge POST /sync.
 */
app.post("/preview/queue-remove-result", (req, res) => {
  if (!io) {
    res.status(503).json({ error: "Server not ready" })
    return
  }
  const remote = req.socket.remoteAddress
  if (remote !== "127.0.0.1" && remote !== "::1" && remote !== "::ffff:127.0.0.1") {
    res.status(403).json({ error: "Forbidden" })
    return
  }
  const roomId = typeof req.body?.roomId === "string" ? req.body.roomId : null
  const trackId = typeof req.body?.trackId === "string" ? req.body.trackId : null
  const success = req.body?.success === true
  const message = typeof req.body?.message === "string" ? req.body.message : undefined
  const trackTitle = typeof req.body?.trackTitle === "string" ? req.body.trackTitle : undefined
  if (!roomId || !trackId) {
    res.status(400).json({ error: "Expected roomId and trackId" })
    return
  }
  const path = roomSocketPath(roomId)
  if (success) {
    io.to(path).emit("event", {
      type: "REMOVE_FROM_QUEUE_SUCCESS",
      data: { trackId, trackTitle: trackTitle ?? "" },
    })
  } else {
    io.to(path).emit("event", {
      type: "REMOVE_FROM_QUEUE_FAILURE",
      data: { trackId, message: message ?? "Could not remove track from queue" },
    })
  }
  res.status(204).end()
})

void loadSellbackBehaviors().then(() => {
  httpServer.listen(PORT, "127.0.0.1", () => {
    console.log(`[studio-bridge] listening on http://127.0.0.1:${PORT}`)
  })
})
