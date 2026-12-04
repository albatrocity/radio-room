import {
  Box,
  Button,
  Field,
  HStack,
  Image,
  SimpleGrid,
  Stack,
  Text,
} from "@chakra-ui/react"
import { ModelViewer } from "@repo/model-viewer"
import { useRef, useState, type DragEvent, type ReactNode } from "react"
import {
  ASSET_ACCEPT,
  type PendingSiteAsset,
  type SiteAssetKind,
  type SiteAssetStatus,
} from "../../tripMap/siteAssets"
import type { TripSiteDraft } from "../../tripMap/tripMapDraft"
import { DraftInput, DraftTextarea } from "./DraftField"

type Props = {
  site: TripSiteDraft
  assetStatus: SiteAssetStatus | null
  pendingImage?: PendingSiteAsset
  pendingModel?: PendingSiteAsset
  onChange: (patch: Partial<TripSiteDraft>) => void
  onUpload: (kind: SiteAssetKind, file: File) => void
  onDiscardPending: (kind: SiteAssetKind) => void
}

const LABELS: Record<SiteAssetKind, { empty: string; hint: string }> = {
  image: {
    empty: "Drop or click to add an image",
    hint: "PNG, JPEG, WebP, AVIF, or GIF. Published as WebP, 1600px max.",
  },
  model: {
    empty: "Drop or click to add a 3D model",
    hint: "Binary glTF 2.0 (.glb), 2 MB max. Shown once visited.",
  },
}

function DropZone({
  kind,
  disabled,
  pending,
  onUpload,
  onDiscardPending,
  children,
}: {
  kind: SiteAssetKind
  disabled: boolean
  pending?: PendingSiteAsset
  onUpload: (kind: SiteAssetKind, file: File) => void
  onDiscardPending: (kind: SiteAssetKind) => void
  children: ReactNode
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const accept = (file: File | undefined) => {
    if (file && !disabled) onUpload(kind, file)
  }
  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setOver(false)
    accept(e.dataTransfer.files[0])
  }

  return (
    <Stack gap="1">
      <Box
        borderWidth="2px"
        borderStyle="dashed"
        borderColor={over ? "blue.solid" : pending?.status === "failed" ? "red.solid" : "border"}
        borderRadius="md"
        p="2"
        minH="140px"
        display="flex"
        alignItems="center"
        justifyContent="center"
        cursor={disabled ? "not-allowed" : "pointer"}
        opacity={pending?.status === "uploading" ? 0.6 : 1}
        onClick={() => !disabled && inputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault()
          if (!disabled) setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
      >
        {children}
        <input
          ref={inputRef}
          type="file"
          hidden
          accept={ASSET_ACCEPT[kind]}
          onChange={(e) => {
            accept(e.target.files?.[0])
            e.target.value = ""
          }}
        />
      </Box>
      {pending ? (
        <HStack justify="space-between" gap="2">
          <Text fontSize="xs" color={pending.status === "failed" ? "red.fg" : "fg.muted"}>
            {pending.status === "uploading" ? "Publishing to the CDN…" : pending.message}
          </Text>
          {pending.status === "failed" ? (
            <Button size="2xs" variant="ghost" onClick={() => onDiscardPending(kind)}>
              Discard
            </Button>
          ) : null}
        </HStack>
      ) : null}
    </Stack>
  )
}

/**
 * Site look & lore (ADR 0218): image / GLB publish to the CDN, plus Markdown
 * lore. Image, model, and lore are all shown once the stop is visited.
 */
export function TripSiteArt({
  site,
  assetStatus,
  pendingImage,
  pendingModel,
  onChange,
  onUpload,
  onDiscardPending,
}: Props) {
  const uploadsOff = assetStatus !== null && !assetStatus.configured
  const imageSrc = pendingImage?.previewUrl ?? site.imageUrl
  const modelSrc = pendingModel?.previewUrl ?? site.model?.url
  const empty = (kind: SiteAssetKind) => (
    <Text fontSize="xs" color="fg.muted" textAlign="center">
      {uploadsOff ? "Uploads unavailable" : LABELS[kind].empty}
    </Text>
  )

  return (
    <Box borderWidth="1px" borderRadius="md" p="3">
      <Text fontSize="sm" fontWeight="semibold" mb="2">
        Look & lore
      </Text>
      {uploadsOff ? (
        <Text fontSize="xs" color="yellow.fg" mb="2">
          {assetStatus?.message} You can still paste CDN URLs below.
        </Text>
      ) : null}
      <Stack gap="3">
        <SimpleGrid columns={{ base: 1, md: 2 }} gap="3">
          <Stack gap="2">
            <DropZone
              kind="image"
              disabled={uploadsOff}
              pending={pendingImage}
              onUpload={onUpload}
              onDiscardPending={onDiscardPending}
            >
              {imageSrc ? (
                <Image
                  src={imageSrc}
                  alt={site.name}
                  maxH="180px"
                  objectFit="contain"
                  borderRadius="sm"
                />
              ) : (
                empty("image")
              )}
            </DropZone>
            <Field.Root>
              <Field.Label fontSize="xs">Image URL</Field.Label>
              <HStack gap="1" w="full">
                <DraftInput
                  size="sm"
                  placeholder="https://cdn.listeningroom.club/…"
                  value={site.imageUrl ?? ""}
                  onCommit={(imageUrl) => onChange({ imageUrl: imageUrl.trim() || undefined })}
                />
                {site.imageUrl ? (
                  <Button size="xs" variant="ghost" onClick={() => onChange({ imageUrl: undefined })}>
                    Clear
                  </Button>
                ) : null}
              </HStack>
              <Field.HelperText fontSize="xs">{LABELS.image.hint}</Field.HelperText>
            </Field.Root>
          </Stack>

          <Stack gap="2">
            <DropZone
              kind="model"
              disabled={uploadsOff}
              pending={pendingModel}
              onUpload={onUpload}
              onDiscardPending={onDiscardPending}
            >
              {modelSrc ? (
                <Box w="full" maxW="220px" onClick={(e) => e.stopPropagation()}>
                  <ModelViewer
                    key={modelSrc}
                    src={modelSrc}
                    alt={`${site.name} model`}
                    mode="stage"
                    spin={false}
                    fallback={
                      <Text fontSize="xs" color="fg.muted">
                        {site.icon} Model preview unavailable
                      </Text>
                    }
                  />
                </Box>
              ) : (
                empty("model")
              )}
            </DropZone>
            <Field.Root>
              <Field.Label fontSize="xs">3D model URL</Field.Label>
              <HStack gap="1" w="full">
                <DraftInput
                  size="sm"
                  placeholder="https://cdn.listeningroom.club/….glb"
                  value={site.model?.url ?? ""}
                  onCommit={(raw) => {
                    const url = raw.trim()
                    onChange({ model: url ? { url } : undefined })
                  }}
                />
                {site.model ? (
                  <Button size="xs" variant="ghost" onClick={() => onChange({ model: undefined })}>
                    Clear
                  </Button>
                ) : null}
              </HStack>
              <Field.HelperText fontSize="xs">{LABELS.model.hint}</Field.HelperText>
            </Field.Root>
          </Stack>
        </SimpleGrid>
        <Field.Root>
          <Field.Label fontSize="xs">Lore</Field.Label>
          <DraftTextarea
            size="sm"
            rows={3}
            maxLength={4000}
            value={site.lore ?? ""}
            onCommit={(lore) => onChange({ lore: lore || undefined })}
          />
          <Field.HelperText fontSize="xs">
            Markdown. Shown on the site detail once visited, with the image and model.
          </Field.HelperText>
        </Field.Root>
      </Stack>
    </Box>
  )
}
