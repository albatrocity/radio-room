import { mapSites } from "@repo/road-trip-map"
import {
  Box,
  Button,
  Field,
  HStack,
  Image,
  NativeSelect,
  SimpleGrid,
  Stack,
  Text,
} from "@chakra-ui/react"
import { useRef, useState } from "react"
import { DraftInput } from "./DraftField"
import {
  ASSET_ACCEPT,
  uploadSiteAsset,
  type PendingSiteAsset,
} from "../../tripMap/siteAssets"
import type { TripCharacterDraft } from "../../tripMap/branchesDraft"
import type { TripMapInput } from "@repo/road-trip-map"

type Props = {
  character: TripCharacterDraft
  draft: TripMapInput
  onChange: (patch: Partial<TripCharacterDraft>) => void
  onRemove: () => void
}

/** A named speaker for story-beat dialogue (ADR 0254). Portrait is a still or the icon. */
export function TripCharacterInspector({ character, draft, onChange, onRemove }: Props) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [pending, setPending] = useState<PendingSiteAsset | null>(null)
  const preview = pending?.previewUrl ?? character.imageUrl

  const upload = async (file: File) => {
    const previewUrl = URL.createObjectURL(file)
    setPending({
      siteId: character.id,
      kind: "image",
      previewUrl,
      status: "uploading",
    })
    const result = await uploadSiteAsset("image", file)
    if (!result.ok) {
      setPending({
        siteId: character.id,
        kind: "image",
        previewUrl,
        status: "failed",
        message: result.message,
      })
      return
    }
    URL.revokeObjectURL(previewUrl)
    setPending(null)
    onChange({ imageUrl: result.url })
  }

  return (
    <Stack gap="3">
      <HStack justify="space-between">
        <Text fontWeight="semibold">
          {character.icon ?? "🗣️"} {character.name}
        </Text>
        <Button size="xs" variant="outline" colorPalette="red" onClick={onRemove}>
          Remove
        </Button>
      </HStack>
      <SimpleGrid columns={{ base: 1, md: 2 }} gap="3">
        <Field.Root>
          <Field.Label fontSize="xs">Name</Field.Label>
          <DraftInput
            size="sm"
            maxLength={40}
            value={character.name}
            onCommit={(name) => onChange({ name })}
          />
        </Field.Root>
        <Field.Root>
          <Field.Label fontSize="xs">Icon</Field.Label>
          <DraftInput
            size="sm"
            maxLength={16}
            placeholder="🗣️"
            value={character.icon ?? ""}
            onCommit={(icon) => onChange({ icon: icon || undefined })}
          />
        </Field.Root>
        <Field.Root>
          <Field.Label fontSize="xs">Home site</Field.Label>
          <NativeSelect.Root size="sm">
            <NativeSelect.Field
              aria-label="Home site"
              value={character.homeSiteId ?? ""}
              onChange={(e) =>
                onChange({ homeSiteId: e.target.value ? e.target.value : undefined })
              }
            >
              <option value="">None</option>
              {mapSites(draft).map((site) => (
                <option key={site.id} value={site.id}>
                  {site.icon} {site.name}
                </option>
              ))}
            </NativeSelect.Field>
            <NativeSelect.Indicator />
          </NativeSelect.Root>
          <Field.HelperText fontSize="xs">Editor grouping only; any beat can still use this speaker.</Field.HelperText>
        </Field.Root>
      </SimpleGrid>

      <Field.Root>
        <Field.Label fontSize="xs">Portrait</Field.Label>
        <HStack align="flex-start" gap="3">
          <Box
            boxSize="64px"
            borderRadius="full"
            overflow="hidden"
            bg="bg.muted"
            display="flex"
            alignItems="center"
            justifyContent="center"
            flexShrink={0}
          >
            {preview ? (
              <Image src={preview} alt="" boxSize="64px" objectFit="cover" />
            ) : (
              <Text fontSize="2xl" lineHeight={1}>
                {character.icon ?? "🗣️"}
              </Text>
            )}
          </Box>
          <Stack gap="2" flex="1" minW={0}>
            <HStack gap="1" flexWrap="wrap">
              <Button size="xs" variant="outline" onClick={() => inputRef.current?.click()}>
                Upload image
              </Button>
              {character.imageUrl ? (
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => {
                    setPending(null)
                    onChange({ imageUrl: undefined })
                  }}
                >
                  Clear
                </Button>
              ) : null}
            </HStack>
            <DraftInput
              size="sm"
              placeholder="https://cdn.listeningroom.club/…"
              value={character.imageUrl ?? ""}
              onCommit={(imageUrl) => onChange({ imageUrl: imageUrl.trim() || undefined })}
            />
            {pending?.status === "uploading" ? (
              <Text fontSize="xs" color="fg.muted">
                Uploading…
              </Text>
            ) : null}
            {pending?.status === "failed" ? (
              <Text fontSize="xs" color="fg.error">
                {pending.message ?? "Upload failed."}
              </Text>
            ) : null}
          </Stack>
        </HStack>
        <input
          ref={inputRef}
          type="file"
          accept={ASSET_ACCEPT.image}
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ""
            if (file) void upload(file)
          }}
        />
      </Field.Root>
    </Stack>
  )
}
