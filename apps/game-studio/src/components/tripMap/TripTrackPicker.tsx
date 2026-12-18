import { Box, Button, HStack, Input, Stack, Text } from "@chakra-ui/react"
import type { TripTrackPick } from "@repo/road-trip-map"
import { useEffect, useState } from "react"
import { searchStudioTracks, type StudioTrackHit } from "../../studio/bridgeClient"
import { studioBridgeUrl } from "../../tripMap/tripMapDraft"

const SEARCH_DEBOUNCE_MS = 300

type Props = {
  track: TripTrackPick
  onChange: (track: TripTrackPick) => void
}

/** Search Spotify / Navidrome and snapshot a playable track (ADR 0274). */
export function TripTrackPicker({ track, onChange }: Props) {
  const [query, setQuery] = useState("")
  const [hits, setHits] = useState<StudioTrackHit[]>([])
  const [unavailable, setUnavailable] = useState<{ source: string; reason: string }[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const trimmed = query.trim()
    if (!trimmed) {
      setHits([])
      setError(null)
      return
    }
    const handle = window.setTimeout(() => {
      setBusy(true)
      searchStudioTracks(studioBridgeUrl(), trimmed)
        .then((result) => {
          setHits(result.results)
          setUnavailable(result.unavailable)
          setError(null)
        })
        .catch((err: unknown) => {
          setHits([])
          setError(err instanceof Error ? err.message : "Track search failed")
        })
        .finally(() => setBusy(false))
    }, SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(handle)
  }, [query])

  const pick = (hit: StudioTrackHit) => {
    onChange({
      source: hit.source,
      id: hit.id,
      title: hit.title,
      artist: hit.artist,
      ...(hit.imageUrl ? { imageUrl: hit.imageUrl } : {}),
    })
    setQuery("")
    setHits([])
  }

  return (
    <Stack gap="1.5">
      {track.id ? (
        <Text fontSize="xs">
          {track.title} — {track.artist}{" "}
          <Text as="span" color="fg.muted">
            ({track.source})
          </Text>
        </Text>
      ) : (
        <Text fontSize="xs" color="fg.muted">
          No track picked yet.
        </Text>
      )}
      <Input
        size="xs"
        aria-label="Search tracks"
        placeholder="Search Spotify or the library"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {busy ? (
        <Text fontSize="xs" color="fg.muted">
          Searching…
        </Text>
      ) : null}
      {error ? (
        <Text fontSize="xs" color="red.fg">
          {error}
        </Text>
      ) : null}
      {unavailable.map((entry) => (
        <Text key={entry.source} fontSize="xs" color="fg.muted">
          {entry.source}: {entry.reason}
        </Text>
      ))}
      {hits.length > 0 ? (
        <Stack gap="0.5" maxH="160px" overflowY="auto">
          {hits.map((hit) => (
            <Button
              key={`${hit.source}:${hit.id}`}
              size="2xs"
              variant="ghost"
              justifyContent="flex-start"
              onClick={() => pick(hit)}
            >
              <HStack gap="1" truncate>
                <Box truncate>
                  {hit.title} — {hit.artist}
                </Box>
                <Text color="fg.muted">{hit.source}</Text>
              </HStack>
            </Button>
          ))}
        </Stack>
      ) : null}
    </Stack>
  )
}
