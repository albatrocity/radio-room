import { useCallback, useEffect, useRef, useState } from "react"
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
 * Admin-only voicemail deck (ADR 0212, ADR 0213). Rendered next to the
 * schedule panel whenever the room's active segment role is `voicemail` and the
 * viewer is a room admin. The list, window picker, and scrubber are the shared
 * `VoicemailInbox`; this component owns the room-socket transport:
 *
 *  - list / hide go over the socket,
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

  // Browser playback. `local.id` is also the selected row while the bridge owns
  // transport (the URL is loaded without autoplay so it is ready to fall back).
  const local = useLocalVoicemailAudio()
  const { load: loadLocal, stop: stopLocal } = local
  const localRef = useRef(local)
  localRef.current = local

  /**
   * When true, the DJ Mac's URL sidechain owns playback. The browser `<audio>`
   * element stays silent; transport flows through PAUSE_VOICEMAIL /
   * SEEK_VOICEMAIL / GET_VOICEMAIL_PLAYBACK. Flips to false the moment the
   * bridge disconnects, acks `bridgeOk: false`, or reports `observed: false`.
   */
  const [bridgeOwnsPlayback, setBridgeOwnsPlayback] = useState(false)
  const [bridgePlaying, setBridgePlaying] = useState(false)
  const [bridgePositionMs, setBridgePositionMs] = useState(0)
  const [bridgeDurationMs, setBridgeDurationMs] = useState(0)
  const [playError, setPlayError] = useState<string | null>(null)

  // Mirror of the selected row so the long-lived socket subscriber can read it
  // without re-subscribing on every selection change.
  const selectedIdRef = useRef<string | null>(null)
  useEffect(() => {
    selectedIdRef.current = local.id
  }, [local.id])

  // Same pattern for `bridgeOwnsPlayback` — the GET_VOICEMAIL_PLAYBACK_RESULT
  // handler only updates when the bridge still owns transport.
  const bridgeOwnsPlaybackRef = useRef(false)
  useEffect(() => {
    bridgeOwnsPlaybackRef.current = bridgeOwnsPlayback
  }, [bridgeOwnsPlayback])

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
            setPlayError(null)
            // Bridge owns transport only when the server attempted the RPC
            // AND it acked ok. Otherwise we fall through to the browser
            // `<audio>` path — same behavior as a disconnected bridge.
            const bridgeOwns = event.data.bridgeAttempted === true && event.data.bridgeOk === true
            setBridgeOwnsPlayback(bridgeOwns)
            setBridgePlaying(false)
            setBridgePositionMs(0)
            setBridgeDurationMs(event.data.durationMs)
            loadLocal({
              id: event.data.id,
              url: event.data.url,
              durationMs: event.data.durationMs,
              autoplay: !bridgeOwns,
            })
            return
          }
          case "PLAY_VOICEMAIL_FAILURE": {
            setPlayError(event.data.message || "Failed to start voicemail.")
            setBridgePlaying(false)
            return
          }
          case "HIDE_VOICEMAIL_SUCCESS": {
            setItems((prev) => prev.filter((row) => row.id !== event.data.id))
            // If the hidden row was selected, drop the player.
            if (selectedIdRef.current === event.data.id) {
              stopLocal()
              setBridgePlaying(false)
              setBridgePositionMs(0)
              setBridgeOwnsPlayback(false)
            }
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
            // Bridge paused — stay in bridge mode and reflect it in local UI.
            setBridgePlaying(false)
            return
          }
          case "SEEK_VOICEMAIL_SUCCESS": {
            // Position already reflected optimistically in the slider handler.
            return
          }
          case "GET_VOICEMAIL_PLAYBACK_RESULT": {
            // Observed=false indicates an old pack or disabled sidechain —
            // fall back to <audio>, keeping the current presigned URL.
            if (!event.data.observed) {
              setBridgeOwnsPlayback(false)
              return
            }
            if (!bridgeOwnsPlaybackRef.current) return
            setBridgePlaying(event.data.state === "playing")
            if (event.data.progressMs != null) {
              setBridgePositionMs(event.data.progressMs)
            }
            if (event.data.durationMs != null && event.data.durationMs > 0) {
              setBridgeDurationMs(event.data.durationMs)
            }
            return
          }
          case "PAUSE_VOICEMAIL_FAILURE":
          case "SEEK_VOICEMAIL_FAILURE":
          case "GET_VOICEMAIL_PLAYBACK_FAILURE": {
            // Any transport failure flips us back to local <audio> so the
            // admin's scrubber keeps working.
            setBridgeOwnsPlayback(false)
            return
          }
        }
      },
      eventTypes: DECK_EVENT_TYPES,
    })
    return () => unsubscribeById(subscriptionId)
  }, [visible, room?.id, loadLocal, stopLocal])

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
    setBridgePlaying(false)
    setBridgePositionMs(0)
    setBridgeDurationMs(0)
    setPlayError(null)
    setBridgeOwnsPlayback(false)
  }, [visible, stopLocal])

  // Bridge disconnect → immediately hand playback back to <audio>.
  useEffect(() => {
    if (!bridgeConnected) setBridgeOwnsPlayback(false)
  }, [bridgeConnected])

  // Bridge → browser handoff (disconnect, failed transport, unobserved player):
  // replay the loaded row locally so the admin keeps hearing it.
  const prevBridgeOwnsRef = useRef(false)
  useEffect(() => {
    const was = prevBridgeOwnsRef.current
    prevBridgeOwnsRef.current = bridgeOwnsPlayback
    if (!was || bridgeOwnsPlayback) return
    const current = localRef.current
    if (!current.id || !current.url) return
    loadLocal({
      id: current.id,
      url: current.url,
      durationMs: current.durationMs,
      autoplay: true,
    })
  }, [bridgeOwnsPlayback, loadLocal])

  // Poll the ducked URL player while the bridge owns playback. The daemon
  // publishes no STATE events for URL players (ADR 0212), so the scrubber
  // relies on getPlayback instead.
  useEffect(() => {
    if (!visible || !bridgeOwnsPlayback) return
    emitToSocket("GET_VOICEMAIL_PLAYBACK", {})
    const id = window.setInterval(() => {
      emitToSocket("GET_VOICEMAIL_PLAYBACK", {})
    }, BRIDGE_POLL_INTERVAL_MS)
    return () => window.clearInterval(id)
  }, [visible, bridgeOwnsPlayback])

  const handleRefresh = useCallback(() => {
    if (windowValid) requestList(from, to)
  }, [windowValid, from, to, requestList])

  const handlePlayRow = useCallback((row: VoicemailListItem) => {
    setPlayError(null)
    emitToSocket("PLAY_VOICEMAIL", { id: row.id })
  }, [])

  const handleHide = useCallback((row: VoicemailListItem) => {
    emitToSocket("HIDE_VOICEMAIL", { id: row.id })
  }, [])

  const selectedId = local.id
  const localTogglePlay = local.togglePlay
  const localSeek = local.seek

  const handleTogglePlay = useCallback(() => {
    if (bridgeOwnsPlayback) {
      // Bridge owns transport. Pause goes through the socket; resume reuses
      // PLAY_VOICEMAIL (mode: "replace" at the daemon) because the sidechain
      // player keeps the file loaded between pauses.
      if (bridgePlaying) {
        emitToSocket("PAUSE_VOICEMAIL", {})
      } else if (selectedId) {
        emitToSocket("PLAY_VOICEMAIL", { id: selectedId })
      }
      return
    }
    localTogglePlay()
  }, [bridgeOwnsPlayback, bridgePlaying, selectedId, localTogglePlay])

  const handleSeek = useCallback(
    (valueMs: number) => {
      if (!Number.isFinite(valueMs)) return
      if (bridgeOwnsPlayback) {
        const clamped = Math.max(0, valueMs)
        setBridgePositionMs(clamped)
        emitToSocket("SEEK_VOICEMAIL", { positionMs: clamped })
        return
      }
      localSeek(valueMs)
    },
    [bridgeOwnsPlayback, localSeek],
  )

  const handleStop = useCallback(() => {
    if (bridgeOwnsPlayback) {
      emitToSocket("PAUSE_VOICEMAIL", {})
    }
    stopLocal()
    setBridgePlaying(false)
    setBridgePositionMs(0)
    setBridgeOwnsPlayback(false)
    setPlayError(null)
  }, [bridgeOwnsPlayback, stopLocal])

  if (!visible) return null

  const player: VoicemailInboxPlayer | null = selectedId
    ? {
        id: selectedId,
        playing: bridgeOwnsPlayback ? bridgePlaying : local.playing,
        positionMs: bridgeOwnsPlayback ? bridgePositionMs : local.positionMs,
        durationMs: bridgeOwnsPlayback ? bridgeDurationMs : local.durationMs,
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
