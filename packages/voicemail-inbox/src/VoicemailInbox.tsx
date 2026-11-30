import {
  Badge,
  Box,
  Button,
  Heading,
  HStack,
  Icon,
  IconButton,
  Input,
  Slider,
  Spinner,
  Text,
  VStack,
} from "@chakra-ui/react"
import { LuPause, LuPlay, LuRefreshCcw, LuTrash2 } from "react-icons/lu"
import { VOICEMAIL_LIST_CAP, type VoicemailListItem } from "@repo/types"

import {
  formatDurationMs,
  formatRelative,
  fromDatetimeLocal,
  isValidVoicemailWindow,
  toDatetimeLocal,
} from "./format"

export interface VoicemailInboxPlayer {
  /** Row id currently loaded (highlights the row, supplies the "Now playing" label). */
  id: string
  playing: boolean
  positionMs: number
  durationMs: number
  error: string | null
  onTogglePlay: () => void
  onSeek: (positionMs: number) => void
  onStop: () => void
}

export interface VoicemailInboxProps {
  items: VoicemailListItem[]
  truncated: boolean
  loading: boolean
  /** List/transport error from the container (e.g. failed fetch). */
  error: string | null
  from: Date
  to: Date
  onWindowChange: (from: Date, to: Date) => void
  onRefresh: () => void
  onPlayRow: (row: VoicemailListItem) => void
  onHideRow: (row: VoicemailListItem) => void
  /** Null when nothing is loaded; the scrubber is hidden. */
  player: VoicemailInboxPlayer | null
  /** CSS max-height of the scrolling row list. Defaults to `220px`. */
  listMaxH?: string | number
  /** Show the "Voicemails" heading row. Default true. */
  showHeading?: boolean
}

/**
 * Transport-agnostic admin voicemail inbox (ADR 0213): window picker, row
 * list, and scrubber. Containers own data fetching (room socket in the web
 * deck, REST in the scheduler) and playback (browser `<audio>` via
 * `useLocalVoicemailAudio`, optionally the DJ Mac bridge).
 */
export function VoicemailInbox({
  items,
  truncated,
  loading,
  error,
  from,
  to,
  onWindowChange,
  onRefresh,
  onPlayRow,
  onHideRow,
  player,
  listMaxH = "220px",
  showHeading = true,
}: VoicemailInboxProps) {
  const windowValid = isValidVoicemailWindow(from, to)
  const displayError = !windowValid ? "End time must be after start time." : error

  // Relative times stay stable within a render; refresh or list changes re-render.
  const now = Date.now()

  const selectedRow = player ? items.find((row) => row.id === player.id) : undefined
  const selectedLabel = selectedRow?.label?.trim() || "Anonymous"

  return (
    <VStack align="stretch" gap={2}>
      <HStack justify={showHeading ? "space-between" : "flex-end"}>
        {showHeading && (
          <Heading as="h3" size="sm">
            Voicemails
          </Heading>
        )}
        <HStack gap={1}>
          {truncated && (
            <Badge size="sm" colorPalette="yellow">
              Showing newest {VOICEMAIL_LIST_CAP}
            </Badge>
          )}
          <IconButton
            aria-label="Refresh voicemails"
            size="xs"
            variant="ghost"
            onClick={onRefresh}
            disabled={loading}
          >
            <Icon as={LuRefreshCcw} />
          </IconButton>
        </HStack>
      </HStack>

      <HStack gap={2} align="end">
        <VStack align="stretch" gap={0} flex={1}>
          <Text fontSize="xs" color="fg.muted">
            From
          </Text>
          <Input
            size="xs"
            type="datetime-local"
            value={toDatetimeLocal(from)}
            onChange={(e) => {
              const d = fromDatetimeLocal(e.target.value)
              if (d) onWindowChange(d, to)
            }}
            aria-label="Voicemail window start"
          />
        </VStack>
        <VStack align="stretch" gap={0} flex={1}>
          <Text fontSize="xs" color="fg.muted">
            To
          </Text>
          <Input
            size="xs"
            type="datetime-local"
            value={toDatetimeLocal(to)}
            onChange={(e) => {
              const d = fromDatetimeLocal(e.target.value)
              if (d) onWindowChange(from, d)
            }}
            aria-label="Voicemail window end"
          />
        </VStack>
      </HStack>

      {loading && (
        <HStack py={1}>
          <Spinner size="sm" />
          <Text fontSize="sm">Loading voicemails…</Text>
        </HStack>
      )}

      {displayError && (
        <Text fontSize="xs" color="red.500">
          {displayError}
        </Text>
      )}

      {!loading && !displayError && items.length === 0 && (
        <Text fontSize="sm" color="fg.muted">
          No voicemails in this window.
        </Text>
      )}

      <VStack align="stretch" gap={1} maxH={listMaxH} overflowY="auto">
        {items.map((row) => {
          const isSelected = row.id === player?.id
          const rowLabel = row.label?.trim() || "Anonymous"
          return (
            <HStack
              key={row.id}
              justify="space-between"
              gap={2}
              py={1}
              borderBottomWidth="1px"
              borderColor="border.muted"
              fontSize="sm"
              bg={isSelected ? "bg.subtle" : undefined}
            >
              <VStack align="start" gap={0} minW={0} flex={1}>
                <HStack gap={1}>
                  <Text
                    fontWeight="medium"
                    fontSize="xs"
                    color="fg.muted"
                    title={new Date(row.createdAt).toLocaleString()}
                  >
                    {formatRelative(row.createdAt, now)}
                  </Text>
                  <Text fontSize="xs" color="fg.muted">
                    · {formatDurationMs(row.durationMs)}
                  </Text>
                  {isSelected && (
                    <Badge size="sm" colorPalette="green">
                      Playing
                    </Badge>
                  )}
                </HStack>
                <Text lineClamp={1}>{rowLabel}</Text>
              </VStack>
              <HStack gap={1} flexShrink={0}>
                <IconButton
                  size="xs"
                  variant="outline"
                  aria-label={`Play voicemail from ${rowLabel}`}
                  onClick={() => onPlayRow(row)}
                >
                  <Icon as={LuPlay} />
                </IconButton>
                <IconButton
                  size="xs"
                  variant="ghost"
                  aria-label={`Hide voicemail from ${rowLabel}`}
                  onClick={() => onHideRow(row)}
                >
                  <Icon as={LuTrash2} />
                </IconButton>
              </HStack>
            </HStack>
          )
        })}
      </VStack>

      {player && (
        <Box>
          <VStack align="stretch" gap={2} pt={2} borderTopWidth={1} borderColor="border.muted">
            <HStack gap={2}>
              <IconButton
                size="sm"
                variant="solid"
                colorPalette="action"
                aria-label={player.playing ? "Pause voicemail" : "Resume voicemail"}
                onClick={player.onTogglePlay}
              >
                <Icon as={player.playing ? LuPause : LuPlay} />
              </IconButton>
              <VStack align="start" gap={0} minW={0} flex={1}>
                <Text fontSize="xs" color="fg.muted" lineClamp={1}>
                  Now playing · {selectedLabel}
                </Text>
                <Text fontSize="xs" color="fg.muted">
                  {formatDurationMs(player.positionMs)} / {formatDurationMs(player.durationMs)}
                </Text>
              </VStack>
            </HStack>
            <Slider.Root
              aria-label={["Voicemail position"]}
              min={0}
              max={Math.max(player.durationMs, 1)}
              step={100}
              value={[Math.min(player.positionMs, player.durationMs || player.positionMs)]}
              onValueChange={(details) => player.onSeek(details.value[0] ?? 0)}
              variant="solid"
              colorPalette="action"
            >
              <Slider.Control>
                <Slider.Track>
                  <Slider.Range />
                </Slider.Track>
                <Slider.Thumbs boxSize={3} />
              </Slider.Control>
            </Slider.Root>
            {player.error && (
              <Text fontSize="xs" color="red.500">
                {player.error}
              </Text>
            )}
            <Button size="xs" variant="ghost" onClick={player.onStop}>
              Stop
            </Button>
          </VStack>
        </Box>
      )}
    </VStack>
  )
}
