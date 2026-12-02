import { useCallback, useEffect, useRef, useState } from "react"
import { useMachine } from "@xstate/react"
import { Box } from "@chakra-ui/react"
import type { VoicemailListItem } from "@repo/types"
import {
  VoicemailInbox,
  useLocalVoicemailAudio,
  useVoicemailWindow,
  type VoicemailInboxPlayer,
} from "@repo/voicemail-inbox"

import { emitToSocket, subscribeById, unsubscribeById } from "../actors/socketActor"
import {
  useCurrentRoom,
  useIsAdmin,
  useMediaBridgeConnected,
  useSettings,
} from "../hooks/useActors"
import { toast } from "../lib/toasts"
import { voicemailTransportMachine } from "../machines/voicemailTransportMachine"

// ---------------------------------------------------------------------------
// Payload shapes (match packages/server/handlers/voicemailAdminHandlersAdapter.ts)
// ---------------------------------------------------------------------------

type ListVoicemailsResultEvent = {
  type: "LIST_VOICEMAILS_RESULT"
  data: {
    from: string
    to: string
    truncated: boolean
    items: VoicemailListItem[]
  }
}

type PlayVoicemailResultEvent = {
  type: "PLAY_VOICEMAIL_RESULT"
  data: {
    id: string
    url: string
    durationMs: number
    label: string | null
    /** Server attempted to call bridge `playUrl`. */
    bridgeAttempted: boolean
    /** Bridge `playUrl` RPC succeeded (daemon acked). */
    bridgeOk?: boolean
  }
}

type HideVoicemailSuccessEvent = {
  type: "HIDE_VOICEMAIL_SUCCESS"
  data: { id: string }
}

type PauseVoicemailSuccessEvent = { type: "PAUSE_VOICEMAIL_SUCCESS"; data: unknown }
type SeekVoicemailSuccessEvent = { type: "SEEK_VOICEMAIL_SUCCESS"; data: { positionMs: number } }
type GetVoicemailPlaybackResultEvent = {
  type: "GET_VOICEMAIL_PLAYBACK_RESULT"
  data: {
    state: "playing" | "paused" | "stopped"
    progressMs: number | null
    durationMs: number | null
    observed: boolean
  }
}

type FailureEvent = {
  type:
    | "LIST_VOICEMAILS_FAILURE"
    | "PLAY_VOICEMAIL_FAILURE"
    | "HIDE_VOICEMAIL_FAILURE"
    | "PAUSE_VOICEMAIL_FAILURE"
    | "SEEK_VOICEMAIL_FAILURE"
    | "GET_VOICEMAIL_PLAYBACK_FAILURE"
  data: { code: string; message: string }
}

type DeckServerEvent =
  | ListVoicemailsResultEvent
  | PlayVoicemailResultEvent
  | HideVoicemailSuccessEvent
  | PauseVoicemailSuccessEvent
  | SeekVoicemailSuccessEvent
  | GetVoicemailPlaybackResultEvent
  | FailureEvent

const DECK_EVENT_TYPES = [
  "LIST_VOICEMAILS_RESULT",
  "LIST_VOICEMAILS_FAILURE",
  "PLAY_VOICEMAIL_RESULT",
  "PLAY_VOICEMAIL_FAILURE",
  "HIDE_VOICEMAIL_SUCCESS",
  "HIDE_VOICEMAIL_FAILURE",
  "PAUSE_VOICEMAIL_SUCCESS",
  "PAUSE_VOICEMAIL_FAILURE",
  "SEEK_VOICEMAIL_SUCCESS",
  "SEEK_VOICEMAIL_FAILURE",
  "GET_VOICEMAIL_PLAYBACK_RESULT",
  "GET_VOICEMAIL_PLAYBACK_FAILURE",
]

/** Bridge transport polling cadence (ms). Matches the daemon's own 1s mpv poll. */
const BRIDGE_POLL_INTERVAL_MS = 1000

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

/**
 * Admin-only voicemail deck (ADR 0212, ADR 0241). Rendered next to the
 * schedule panel whenever the room's active segment role is `voicemail` and the
 * viewer is a room admin. The list, window picker, and scrubber are the shared
 * `VoicemailInbox`; this component owns the room-socket transport:
 *
 *  - list / hide go over the socket,
 *  - `voicemailTransportMachine` decides whether the DJ Mac sidechain or the
 *    browser element owns playback (never both),
 *  - play asks the server to start the DJ Mac sidechain (`playUrl`), and when
 *    the bridge acks, transport (pause / seek / poll) stays on the socket,
 *  - otherwise the browser `<audio>` from `useLocalVoicemailAudio` plays the
 *    presigned URL.
 */
export default function VoicemailDeck() {
  const isAdmin = useIsAdmin()
  const room = useCurrentRoom()
  const settings = useSettings()
  const bridgeConnected = useMediaBridgeConnected()
  const isVoicemailSegment = settings.activeSegmentRole === "voicemail"
  const visible = isAdmin && isVoicemailSegment && !!room?.id

  // Datetime window: default last 30 days → now. Changing either refetches.
  const { from, to, valid: windowValid, setWindow } = useVoicemailWindow()

  const [items, setItems] = useState<VoicemailListItem[]>([])
  const [truncated, setTruncated] = useState(false)
  const [listLoading, setListLoading] = useState(false)
  const [listError, setListError] = useState<string | null>(null)

  const [transport, sendTransport] = useMachine(voicemailTransportMachine)
  const sendTransportRef = useRef(sendTransport)
  sendTransportRef.current = sendTransport
  const transportRef = useRef(transport)
  transportRef.current = transport
  const { owner, selectedId, playbackUrl, playing, positionMs, durationMs, playError } =
    transport.context
  const bridgeOwnsPlayback = owner === "bridge"

  // Browser playback. Loaded even while the bridge owns transport (autoplay
  // off) so a handoff can replay the same URL.
  const local = useLocalVoicemailAudio()
  const { load: loadLocal, stop: stopLocal } = local
  const loadLocalRef = useRef(loadLocal)
  loadLocalRef.current = loadLocal
  const stopLocalRef = useRef(stopLocal)
  stopLocalRef.current = stopLocal

  // Request LIST_VOICEMAILS. Called on mount + whenever the from/to window
  // changes while the deck is visible.
  const requestList = useCallback(
    (f: Date, t: Date) => {
      if (!visible) return
      setListError(null)
      setListLoading(true)
      emitToSocket("LIST_VOICEMAILS", {
        from: f.toISOString(),
        to: t.toISOString(),
      })
    },
    [visible],
  )

  // Subscribe to socket responses only while the deck is visible.
  useEffect(() => {
    if (!visible || !room?.id) return
    const subscriptionId = `voicemail-deck-${room.id}`
    subscribeById(subscriptionId, {
      send: (raw) => {
        const event = raw as DeckServerEvent
        const send = sendTransportRef.current
        switch (event.type) {
          case "LIST_VOICEMAILS_RESULT": {
            setListLoading(false)
            setListError(null)
            setItems(event.data.items)
            setTruncated(event.data.truncated)
            return
          }
          case "LIST_VOICEMAILS_FAILURE": {
            setListLoading(false)
            setItems([])
            setTruncated(false)
            setListError(event.data.message || "Failed to load voicemails.")
            return
          }
          case "PLAY_VOICEMAIL_RESULT": {
            const bridge = event.data.bridgeAttempted === true && event.data.bridgeOk === true
            const wasBridge = transportRef.current.context.owner === "bridge"
            send({
              type: "PLAY_RESULT",
              data: {
                id: event.data.id,
                url: event.data.url,
                durationMs: event.data.durationMs,
                bridge,
              },
            })
            // A bridge → local transition is replayed by the handoff effect.
            if (!bridge && wasBridge) return
            loadLocalRef.current({
              id: event.data.id,
              url: event.data.url,
              durationMs: event.data.durationMs,
              autoplay: !bridge,
            })
            return
          }
          case "PLAY_VOICEMAIL_FAILURE": {
            send({
              type: "PLAY_FAILURE",
              message: event.data.message || "Failed to start voicemail.",
            })
            return
          }
          case "HIDE_VOICEMAIL_SUCCESS": {
            setItems((prev) => prev.filter((row) => row.id !== event.data.id))
            if (transportRef.current.context.selectedId === event.data.id) {
              stopLocalRef.current()
            }
            send({ type: "HIDDEN", id: event.data.id })
            return
          }
          case "HIDE_VOICEMAIL_FAILURE": {
            toast({
              title: "Could not hide voicemail",
              description: event.data.message,
              status: "error",
              duration: 4000,
            })
            return
          }
          case "PAUSE_VOICEMAIL_SUCCESS": {
            send({ type: "BRIDGE_PAUSED" })
            return
          }
          case "SEEK_VOICEMAIL_SUCCESS": {
            // Position already reflected optimistically in the slider handler.
            return
          }
          case "GET_VOICEMAIL_PLAYBACK_RESULT": {
            send({
              type: "PLAYBACK_POLL",
              data: {
                observed: event.data.observed,
                state: event.data.state,
                progressMs: event.data.progressMs,
                durationMs: event.data.durationMs,
              },
            })
            return
          }
          case "PAUSE_VOICEMAIL_FAILURE":
          case "SEEK_VOICEMAIL_FAILURE":
          case "GET_VOICEMAIL_PLAYBACK_FAILURE": {
            // Any transport failure flips us back to local <audio> so the
            // admin's scrubber keeps working.
            send({ type: "TRANSPORT_FAILURE" })
            return
          }
        }
      },
      eventTypes: DECK_EVENT_TYPES,
    })
    return () => unsubscribeById(subscriptionId)
  }, [visible, room?.id])

  // Initial fetch + refetch on window / visibility change.
  useEffect(() => {
    if (!visible || !windowValid) return
    requestList(from, to)
  }, [visible, windowValid, from, to, requestList])

  // Reset player + list when the deck hides (segment changes away from voicemail).
  useEffect(() => {
    if (visible) return
    setItems([])
    setTruncated(false)
    setListError(null)
    stopLocal()
    sendTransport({ type: "RESET" })
  }, [visible, stopLocal, sendTransport])

  // Bridge disconnect hands playback back to <audio>.
  useEffect(() => {
    if (!bridgeConnected) sendTransport({ type: "BRIDGE_LOST" })
  }, [bridgeConnected, sendTransport])

  // Bridge → browser handoff (disconnect, failed transport, unobserved player,
  // or a new play the bridge refused): replay the loaded row locally.
  const prevOwnerRef = useRef(owner)
  useEffect(() => {
    const was = prevOwnerRef.current
    prevOwnerRef.current = owner
    if (was !== "bridge" || owner === "bridge") return
    if (!selectedId || !playbackUrl) return
    loadLocal({
      id: selectedId,
      url: playbackUrl,
      durationMs,
      autoplay: true,
    })
  }, [owner, selectedId, playbackUrl, durationMs, loadLocal])

  // Poll the ducked URL player while the bridge owns playback. The daemon
  // publishes no STATE events for URL players (ADR 0212), so the scrubber
  // relies on getPlayback instead.
  useEffect(() => {
    if (!visible || owner !== "bridge") return
    emitToSocket("GET_VOICEMAIL_PLAYBACK", {})
    const id = window.setInterval(() => {
      emitToSocket("GET_VOICEMAIL_PLAYBACK", {})
    }, BRIDGE_POLL_INTERVAL_MS)
    return () => window.clearInterval(id)
  }, [visible, owner])

  const handleRefresh = useCallback(() => {
    if (windowValid) requestList(from, to)
  }, [windowValid, from, to, requestList])

  const handlePlayRow = useCallback(
    (row: VoicemailListItem) => {
      sendTransport({ type: "CLEAR_ERROR" })
      emitToSocket("PLAY_VOICEMAIL", { id: row.id })
    },
    [sendTransport],
  )

  const handleHide = useCallback((row: VoicemailListItem) => {
    emitToSocket("HIDE_VOICEMAIL", { id: row.id })
  }, [])

  const localTogglePlay = local.togglePlay
  const localSeek = local.seek

  const handleTogglePlay = useCallback(() => {
    if (bridgeOwnsPlayback) {
      // Bridge owns transport. Pause goes through the socket; resume reuses
      // PLAY_VOICEMAIL (mode: "replace" at the daemon) because the sidechain
      // player keeps the file loaded between pauses.
      if (playing) {
        emitToSocket("PAUSE_VOICEMAIL", {})
      } else if (selectedId) {
        emitToSocket("PLAY_VOICEMAIL", { id: selectedId })
      }
      return
    }
    localTogglePlay()
  }, [bridgeOwnsPlayback, playing, selectedId, localTogglePlay])

  const handleSeek = useCallback(
    (valueMs: number) => {
      if (!Number.isFinite(valueMs)) return
      if (bridgeOwnsPlayback) {
        const clamped = Math.max(0, valueMs)
        sendTransport({ type: "SEEK", positionMs: clamped })
        emitToSocket("SEEK_VOICEMAIL", { positionMs: clamped })
        return
      }
      localSeek(valueMs)
    },
    [bridgeOwnsPlayback, localSeek, sendTransport],
  )

  const handleStop = useCallback(() => {
    if (bridgeOwnsPlayback) {
      emitToSocket("PAUSE_VOICEMAIL", {})
    }
    stopLocal()
    sendTransport({ type: "STOP" })
  }, [bridgeOwnsPlayback, stopLocal, sendTransport])

  if (!visible) return null

  const player: VoicemailInboxPlayer | null = selectedId
    ? {
        id: selectedId,
        playing: bridgeOwnsPlayback ? playing : local.playing,
        positionMs: bridgeOwnsPlayback ? positionMs : local.positionMs,
        durationMs: bridgeOwnsPlayback ? durationMs : local.durationMs,
        error: playError ?? local.error,
        onTogglePlay: handleTogglePlay,
        onSeek: handleSeek,
        onStop: handleStop,
      }
    : null

  return (
    <Box px={4} py={3} borderBottomWidth={1} borderBottomColor="secondaryBorder" w="100%">
      <VoicemailInbox
        items={items}
        truncated={truncated}
        loading={listLoading}
        // A failed PLAY with nothing loaded has no scrubber to show it in.
        error={listError ?? (player ? null : playError)}
        from={from}
        to={to}
        onWindowChange={setWindow}
        onRefresh={handleRefresh}
        onPlayRow={handlePlayRow}
        onHideRow={handleHide}
        player={player}
      />
      {/* Single shared audio element; the scrubber drives it (or the bridge). */}
      <audio {...local.audioProps} />
    </Box>
  )
}
