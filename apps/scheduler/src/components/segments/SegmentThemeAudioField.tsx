import { useRef } from "react"
import { Box, Button, HStack, Text } from "@chakra-ui/react"
import type { SegmentDTO } from "@repo/types"
import { useSetSegmentThemeAudio } from "../../hooks/useSegments"

interface SegmentThemeAudioFieldProps {
  segment: SegmentDTO
}

/**
 * Uploads apply immediately (not on form Save). Played on the DJ Mac ducked
 * sidechain when this segment is activated (ADR 0242).
 */
export function SegmentThemeAudioField({ segment }: SegmentThemeAudioFieldProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const setThemeAudio = useSetSegmentThemeAudio()

  const handleFile = (file: File | undefined) => {
    if (!file) return
    setThemeAudio.mutate(
      { id: segment.id, file },
      {
        onSettled: () => {
          if (inputRef.current) inputRef.current.value = ""
        },
      },
    )
  }

  return (
    <Box>
      <Box mb={1} fontSize="sm" fontWeight="medium">
        Theme audio
      </Box>
      {segment.themeAudioUrl && (
        <Box mb={2}>
          <audio controls src={segment.themeAudioUrl} style={{ width: "100%" }} />
        </Box>
      )}
      <input
        ref={inputRef}
        type="file"
        accept="audio/mpeg,audio/wav,audio/ogg,audio/mp4,audio/x-m4a,.mp3,.wav,.ogg,.m4a"
        hidden
        onChange={(e) => handleFile(e.target.files?.[0])}
      />
      <HStack gap={2}>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => inputRef.current?.click()}
          loading={setThemeAudio.isPending && setThemeAudio.variables?.file !== null}
          disabled={setThemeAudio.isPending}
        >
          {segment.themeAudioUrl ? "Replace audio" : "Upload audio"}
        </Button>
        {segment.themeAudioUrl && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            colorPalette="red"
            onClick={() => setThemeAudio.mutate({ id: segment.id, file: null })}
            loading={setThemeAudio.isPending && setThemeAudio.variables?.file === null}
            disabled={setThemeAudio.isPending}
          >
            Remove
          </Button>
        )}
      </HStack>
      {setThemeAudio.error && (
        <Text fontSize="xs" color="fg.error" mt={1}>
          {setThemeAudio.error.message}
        </Text>
      )}
      <Text fontSize="xs" color="fg.muted" mt={1}>
        Played on the DJ Mac ducked sidechain when this segment activates (MP3, WAV, OGG, M4A).
        Saved immediately.
      </Text>
    </Box>
  )
}
