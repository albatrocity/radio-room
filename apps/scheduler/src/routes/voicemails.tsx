import { useCallback, useMemo, useRef } from "react"
import { createFileRoute } from "@tanstack/react-router"
import { Box, Heading, Text } from "@chakra-ui/react"
import type { VoicemailListItem } from "@repo/types"
import {
  VoicemailInbox,
  formatDurationMs,
  useLocalVoicemailAudio,
  useVoicemailWindow,
  type VoicemailInboxPlayer,
} from "@repo/voicemail-inbox"

import { PageContent } from "../components/layout/PageContent"
import { useHideVoicemail, useVoicemails } from "../hooks/useVoicemails"

export const Route = createFileRoute("/voicemails")({
  component: VoicemailsPage,
})

/**
 * Pre-show voicemail review (ADR 0213). Same inbox UI as the room deck, over
 * the platform-admin REST API and browser-only playback. Nothing here touches
 * the DJ Mac or requires a voicemail segment to be active.
 */
function VoicemailsPage() {
  const { from, to, valid, setWindow } = useVoicemailWindow()
  // Until the admin edits the window, Refresh moves "to" forward to now so new
  // arrivals show up; once they pick a window, Refresh just refetches it.
  const followNowRef = useRef(true)

  const query = useVoicemails(from, to, valid)
  const hide = useHideVoicemail()
  const local = useLocalVoicemailAudio()
  const { load: loadLocal, stop: stopLocal, id: selectedId } = local

  const items = useMemo(() => query.data?.items ?? [], [query.data])
  const totalMs = useMemo(() => items.reduce((sum, row) => sum + row.durationMs, 0), [items])

  const handleWindowChange = useCallback(
    (nextFrom: Date, nextTo: Date) => {
      followNowRef.current = false
      setWindow(nextFrom, nextTo)
    },
    [setWindow],
  )

  const { refetch } = query
  const handleRefresh = useCallback(() => {
    if (followNowRef.current) {
      setWindow(from, new Date())
      return
    }
    void refetch()
  }, [from, refetch, setWindow])

  const handlePlayRow = useCallback(
    (row: VoicemailListItem) => {
      loadLocal({ id: row.id, url: row.url, durationMs: row.durationMs, autoplay: true })
    },
    [loadLocal],
  )

  const { mutate: hideMutate } = hide
  const handleHideRow = useCallback(
    (row: VoicemailListItem) => {
      hideMutate(row.id, {
        onSuccess: () => {
          if (selectedId === row.id) stopLocal()
        },
      })
    },
    [hideMutate, selectedId, stopLocal],
  )

  const player: VoicemailInboxPlayer | null = selectedId
    ? {
        id: selectedId,
        playing: local.playing,
        positionMs: local.positionMs,
        durationMs: local.durationMs,
        error: local.error,
        onTogglePlay: local.togglePlay,
        onSeek: local.seek,
        onStop: local.stop,
      }
    : null

  return (
    <PageContent>
      <Box maxW="720px" w="100%">
        <Heading size="lg" mb={1}>
          Voicemails
        </Heading>
        <Text fontSize="sm" color="fg.muted" mb={4}>
          Listen to what listeners have left before the show, to decide whether a voicemail segment
          is worth scheduling.
        </Text>

        {query.data && (
          <Text fontSize="sm" mb={3}>
            {items.length} {items.length === 1 ? "voicemail" : "voicemails"} in this window
            {items.length > 0 ? ` · ${formatDurationMs(totalMs)} total` : ""}
          </Text>
        )}

        <VoicemailInbox
          showHeading={false}
          items={items}
          truncated={query.data?.truncated ?? false}
          loading={query.isFetching}
          error={query.error ? query.error.message : null}
          from={from}
          to={to}
          onWindowChange={handleWindowChange}
          onRefresh={handleRefresh}
          onPlayRow={handlePlayRow}
          onHideRow={handleHideRow}
          player={player}
          listMaxH="60vh"
        />
        <audio {...local.audioProps} />
      </Box>
    </PageContent>
  )
}
