import { useEffect, useLayoutEffect, useMemo, useRef, useState, lazy, Suspense } from "react"
import { LuUser } from "react-icons/lu"
import {
  Heading,
  Text,
  HStack,
  LinkBox,
  LinkOverlay,
  VStack,
  Stack,
  Icon,
  Box,
  Image,
  ScrollArea,
} from "@chakra-ui/react"
import { format } from "date-fns"

import AlbumArtwork from "../AlbumArtwork"
import { largestImageUrl, roomBrandingCoverUrl } from "../../lib/metadataImages"
import safeDate from "../../lib/safeDate"
import nullifyEmptyString from "../../lib/nullifyEmptyString"
import { Room, RoomMeta } from "../../types/Room"
import { PluginArea } from "../PluginComponents"
import { usePluginStyles } from "../../hooks/usePluginStyles"
import { usePluginElementProps } from "../../hooks/usePluginElementProps"
import { usePreferredMetadataSource, useUserInventory } from "../../hooks/useActors"
import { usePhysicalMediaArt } from "../../hooks/usePhysicalMediaArt"
import { usePresentedAttribution } from "../../hooks/usePresentedAttribution"
import FramedArtwork from "../artworkFrames/FramedArtwork"
import { MetadataSourceType } from "../../types/Queue"
import { guessTheTuneNowPlayingItemContext } from "../../lib/guessTheTunePluginItemContext"
import type { PluginElementProps } from "@repo/types"
import { NowPlayingTransport } from "./NowPlayingTransport"
import { getTrackExternalUrl } from "../../lib/getTrackExternalUrl"
import { inventoryOwnsBeatDetector, inventoryOwnsVuMeter, inventoryOwnsChromaticTuner } from "../../lib/oscilloscopeOwnership"
import { useAnimationsEnabled } from "../../hooks/useReducedMotion"

const BeatDetector = lazy(() => import("./BeatDetector"))
const VuMeter = lazy(() => import("./VuMeter"))
const ChromaticTuner = lazy(() => import("./ChromaticTuner"))

type RevealedBy = NonNullable<PluginElementProps["revealedBy"]>

interface NowPlayingTrackProps {
  meta: RoomMeta
  room: Partial<Room> | null
}

/** Neutral “hidden artwork” placeholder (SVG data URI — no network). */
const OBSCURED_ARTWORK_PLACEHOLDER =
  "data:image/svg+xml;charset=utf-8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
      <defs>
        <linearGradient id="obArtG" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#3d3d48"/>
          <stop offset="100%" stop-color="#26262e"/>
        </linearGradient>
      </defs>
      <rect width="512" height="512" fill="url(#obArtG)"/>
      <circle cx="256" cy="256" r="132" fill="none" stroke="#5c5c6a" stroke-width="10"/>
      <circle cx="256" cy="256" r="48" fill="#5c5c6a"/>
    </svg>`,
  )

function getCoverUrl(release: any, brandingCoverUrl: string | null): string | null {
  if (brandingCoverUrl) {
    return brandingCoverUrl
  }

  if (release?.album?.images?.length) {
    const large = largestImageUrl(release.album.images)
    if (large) return large
    const firstImage = release.album.images[0]
    if (typeof firstImage === "object" && firstImage.url) {
      return firstImage.url
    }
    if (typeof firstImage === "string") {
      return firstImage
    }
  }

  return null
}

/**
 * Get the track data for the user's preferred metadata source,
 * falling back to the default track data if preferred source isn't available
 */
function getPreferredTrackData(
  nowPlaying: RoomMeta["nowPlaying"],
  preferredSource: MetadataSourceType | undefined,
) {
  // If we have a preference and the data is available, use it
  if (preferredSource && nowPlaying?.metadataSources?.[preferredSource]) {
    return {
      track: nowPlaying.metadataSources[preferredSource]!.track,
      metadataSource: nowPlaying.metadataSources[preferredSource]!.source,
    }
  }

  // Fall back to default track data
  return {
    track: nowPlaying?.track,
    metadataSource: nowPlaying?.metadataSource,
  }
}

export function NowPlayingTrack({ meta, room }: NowPlayingTrackProps) {
  const { album, artist, track, nowPlaying, title, dj } = meta
  const preferredSource = usePreferredMetadataSource()
  const inventory = useUserInventory()
  const showBeatDetector =
    room?.type === "radio" && inventoryOwnsBeatDetector(inventory)
  const showVuMeter = room?.type === "radio" && inventoryOwnsVuMeter(inventory)
  const showChromaticTuner =
    room?.type === "radio" && inventoryOwnsChromaticTuner(inventory)

  // Get track data based on user's preference
  const { track: preferredTrack } = useMemo(
    () => getPreferredTrackData(nowPlaying, preferredSource),
    [nowPlaying, preferredSource],
  )

  // Use preferred track data if available, otherwise fall back to default
  const release = preferredTrack || nowPlaying?.track

  const brandingCoverUrl = roomBrandingCoverUrl(room, meta.artwork)
  const coverUrl = getCoverUrl(release, brandingCoverUrl)
  const useRoomArtwork = Boolean(brandingCoverUrl)
  const externalUrl = getTrackExternalUrl(release)
  const artworkSize = [24, "100%", "100%"]

  // Handle both old format (release_date) and new format (releaseDate)
  const releaseDate = (release?.album as any)?.release_date || release?.album?.releaseDate

  // Get plugin-provided styles for the title
  const titleStyles = usePluginStyles(nowPlaying?.pluginData, "title")

  const titleElementProps = usePluginElementProps(nowPlaying?.pluginData, "title")
  const artistElementProps = usePluginElementProps(nowPlaying?.pluginData, "artist")
  const albumElementProps = usePluginElementProps(nowPlaying?.pluginData, "album")
  const artworkElementProps = usePluginElementProps(nowPlaying?.pluginData, "artwork")
  const framedArt = usePhysicalMediaArt({
    pluginData: nowPlaying?.pluginData as Record<string, unknown> | undefined,
    trackArtUrl: coverUrl,
    disabled: useRoomArtwork || artworkElementProps.obscured,
  })
  const nowPlayingInfoItemContext = useMemo(
    () => guessTheTuneNowPlayingItemContext(nowPlaying?.pluginData),
    [nowPlaying?.pluginData],
  )

  const djUser = dj ?? nowPlaying?.addedBy ?? null
  // Prefer baked attribution (ADR 0150); X-Ray pierces to the live true name.
  const {
    displayName: djUsername,
    PierceIcon,
  } = usePresentedAttribution({
    userId: djUser?.userId,
    bakedUsername: djUser?.username,
  })

  const titleDisplay =
    nullifyEmptyString(track) ??
    nullifyEmptyString(title?.replace(/\|/g, "")) ??
    nullifyEmptyString(room?.title) ??
    null

  const addedAt = new Date(nowPlaying?.addedAt ?? 0).toString()

  return (
    <ScrollArea.Root flex="1 1 auto" minH={0} w="100%" size="sm" variant="hover">
      <ScrollArea.Viewport>
        <ScrollArea.Content>
          <VStack align="start" gap={{ base: 2, sm: 4 }} w="100%" data-screen-effect-target="nowPlaying">
            <LinkBox width="100%">
              <Stack direction={["row", "column"]} gap={5} justify="center" align="start">
                {(coverUrl || framedArt) && (
                  <Box
                    position="relative"
                    width={artworkSize}
                    height={artworkSize}
                    aspectRatio="1 / 1"
                    flexShrink={0}
                    alignSelf="start"
                    data-now-playing-artwork=""
                  >
                    <Box
                      position="relative"
                      zIndex={0}
                      overflow={framedArt ? "visible" : "hidden"}
                      width="100%"
                      height="100%"
                    >
                      {artworkElementProps.obscured ? (
                        <Image
                          src={OBSCURED_ARTWORK_PLACEHOLDER}
                          alt=""
                          height="100%"
                          width="100%"
                          objectFit="cover"
                          draggable={false}
                        />
                      ) : framedArt ? (
                        <FramedArtwork art={framedArt} size="feature" squareSlot alt="" />
                      ) : (
                        <AlbumArtwork coverUrl={coverUrl!} />
                      )}
                      <Box position="absolute" inset={0} zIndex={1}>
                        <PluginArea area="nowPlayingArt" color="primaryBg" />
                      </Box>
                      {showVuMeter && (
                        <Box
                          position="absolute"
                          left={0}
                          bottom={0}
                          w={["100%", "50%"]}
                          p={1}
                          zIndex={2}
                          overflow="visible"
                          pointerEvents="none"
                        >
                          <Suspense fallback={null}>
                            <VuMeter />
                          </Suspense>
                        </Box>
                      )}
                    </Box>
                  </Box>
                )}
                <VStack align="start" gap={0} minW={0} w="100%">
                  <ObscuredTitleBlock
                    obscured={titleElementProps.obscured}
                    placeholder={titleElementProps.placeholder}
                    revealedBy={titleElementProps.revealedBy}
                    externalUrl={externalUrl}
                    pluginStyles={titleStyles}
                  >
                    {titleDisplay}
                  </ObscuredTitleBlock>

                  <PluginArea area="nowPlayingBadge" />

                  {artist && (
                    <ObscuredTextBlock
                      obscured={artistElementProps.obscured}
                      placeholder={artistElementProps.placeholder}
                      revealedBy={artistElementProps.revealedBy}
                      asHeading
                    >
                      {artist}
                    </ObscuredTextBlock>
                  )}

                  {album && (
                    <ObscuredTextBlock
                      obscured={albumElementProps.obscured}
                      placeholder={albumElementProps.placeholder}
                      revealedBy={albumElementProps.revealedBy}
                    >
                      {album}
                    </ObscuredTextBlock>
                  )}

                  {releaseDate && (
                    <Text as="span" color="primary.contrast/50" fontSize="xs">
                      Released {safeDate(releaseDate)}
                    </Text>
                  )}

                  <Box display={{ base: "none", sm: "block" }}>
                    <AddedByInfo
                      dj={djUser}
                      djUsername={djUsername}
                      PierceIcon={PierceIcon}
                      addedAt={addedAt}
                    />
                  </Box>

                  {showBeatDetector && (
                    <Suspense fallback={null}>
                      <BeatDetector />
                    </Suspense>
                  )}
                  {showChromaticTuner && (
                    <Suspense fallback={null}>
                      <ChromaticTuner />
                    </Suspense>
                  )}
                  <PluginArea
                    area="nowPlayingInfo"
                    direction="column"
                    color="primary.contrast"
                    itemContext={nowPlayingInfoItemContext}
                  />
                </VStack>
              </Stack>
            </LinkBox>

            {djUser && (
              <Box display={{ base: "block", sm: "none" }} w="100%">
                <AddedByInfo
                  dj={djUser}
                  djUsername={djUsername}
                  PierceIcon={PierceIcon}
                  addedAt={addedAt}
                  mt={0}
                />
              </Box>
            )}

            <NowPlayingTransport room={room} />
          </VStack>
        </ScrollArea.Content>
      </ScrollArea.Viewport>
      <ScrollArea.Scrollbar>
        <ScrollArea.Thumb />
      </ScrollArea.Scrollbar>
      <ScrollArea.Corner />
    </ScrollArea.Root>
  )
}

// Sub-components

function guessRevealCreditLine(revealedBy: RevealedBy): string {
  const name = revealedBy.username?.trim() || "someone"
  return revealedBy.source === "admin" ? `Revealed by ${name}` : `Identified by ${name}`
}

const shimmerCss = {
  "@keyframes nowPlayingShimmer": {
    "0%": { opacity: 0.35 },
    "50%": { opacity: 0.95 },
    "100%": { opacity: 0.35 },
  },
  animation: "nowPlayingShimmer 2.2s ease-in-out infinite",
}

/** Matches Chakra `sm` (30em). Below this, metadata sits beside the artwork. */
const MOBILE_LINE_MQ = "(max-width: 29.99em)"

/** Reading pause at each end, then travel. Linear so the holds stay put. */
const MARQUEE_HOLD_MS = 1600
const MARQUEE_PX_PER_SEC = 36

/**
 * One line beside the artwork. When the text is wider than the column it
 * scrolls back and forth. Reduced motion keeps a static ellipsis.
 * The measured node is an inline-block, so its width is the full string and
 * the clip box is the column — comparing the text to itself never overflows.
 */
function MobileMarqueeLine({
  children,
  pluginStyles,
  heading,
  album,
}: {
  children: string | null
  pluginStyles?: React.CSSProperties
  /** Title or artist. Album is the muted meta line. */
  heading?: { as: "h3" | "h4"; size: "sm" | ["md", "2xl"] }
  album?: boolean
}) {
  const animationsEnabled = useAnimationsEnabled()
  const containerRef = useRef<HTMLDivElement>(null)
  const textRef = useRef<HTMLSpanElement>(null)
  const [shiftPx, setShiftPx] = useState(0)

  useLayoutEffect(() => {
    const container = containerRef.current
    const text = textRef.current
    if (!container || !text) return

    const mq = window.matchMedia(MOBILE_LINE_MQ)
    const measure = () => {
      if (!mq.matches) {
        setShiftPx(0)
        return
      }
      const overflow = text.scrollWidth - container.clientWidth
      const next = overflow > 4 ? Math.ceil(overflow) : 0
      setShiftPx((prev) => (prev === next ? prev : next))
    }

    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(container)
    ro.observe(text)
    mq.addEventListener("change", measure)
    const fontsReady = document.fonts?.ready.then(measure)

    return () => {
      ro.disconnect()
      mq.removeEventListener("change", measure)
      void fontsReady
    }
  }, [children])

  useEffect(() => {
    const text = textRef.current
    if (!text || shiftPx <= 0 || !animationsEnabled) return

    const travelMs = Math.max(1200, (shiftPx / MARQUEE_PX_PER_SEC) * 1000)
    const total = MARQUEE_HOLD_MS * 2 + travelMs * 2
    const at = (ms: number) => ms / total
    const end = `translateX(-${shiftPx}px)`
    const anim = text.animate(
      [
        { transform: "translateX(0px)", offset: 0 },
        { transform: "translateX(0px)", offset: at(MARQUEE_HOLD_MS) },
        { transform: end, offset: at(MARQUEE_HOLD_MS + travelMs) },
        { transform: end, offset: at(MARQUEE_HOLD_MS * 2 + travelMs) },
        { transform: "translateX(0px)", offset: 1 },
      ],
      { duration: total, iterations: Infinity, easing: "linear" },
    )
    return () => anim.cancel()
  }, [shiftPx, animationsEnabled, children])

  const ellipsis = shiftPx > 0 && !animationsEnabled
  const line = (
    <Box
      as="span"
      ref={textRef}
      css={{
        "@media (max-width: 29.99em)": ellipsis
          ? {
              display: "block",
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
              maxWidth: "100%",
            }
          : {
              display: "inline-block",
              whiteSpace: "nowrap",
            },
      }}
    >
      {children}
    </Box>
  )

  return (
    <Box ref={containerRef} w="100%" minW={0} overflow="hidden">
      {heading ? (
        <Heading
          color="primary.contrast"
          margin="none"
          as={heading.as}
          size={heading.size}
          css={pluginStyles}
        >
          {line}
        </Heading>
      ) : (
        <Text
          as="span"
          display="block"
          w="100%"
          color={album ? "primary.contrast/50" : "primary.contrast"}
          margin="none"
          fontSize="xs"
          css={pluginStyles}
        >
          {line}
        </Text>
      )}
    </Box>
  )
}

interface ObscuredTitleBlockProps {
  children: string | null
  obscured: boolean
  placeholder?: string
  revealedBy?: RevealedBy | null
  externalUrl: string | null
  pluginStyles: React.CSSProperties
}

function ObscuredTitleBlock({
  children,
  obscured,
  placeholder,
  revealedBy,
  externalUrl,
  pluginStyles,
}: ObscuredTitleBlockProps) {
  if (obscured) {
    const label = placeholder ?? "???"
    return (
      <Heading
        color="primary.contrast"
        margin="none"
        as="h3"
        size={["md", "2xl"]}
        css={shimmerCss}
        userSelect="none"
        aria-hidden="true"
      >
        {label}
      </Heading>
    )
  }

  const credit =
    revealedBy != null ? (
      <Text fontSize="2xs" color="primary.contrast/55" mt={1}>
        {guessRevealCreditLine(revealedBy)}
      </Text>
    ) : null

  const title = (
    <MobileMarqueeLine pluginStyles={pluginStyles} heading={{ as: "h3", size: ["md", "2xl"] }}>
      {children}
    </MobileMarqueeLine>
  )

  if (externalUrl && children) {
    return (
      <>
        <LinkOverlay
          href={externalUrl}
          target="_blank"
          rel="noopener noreferrer"
          display="block"
          w="100%"
          minW={0}
        >
          {title}
        </LinkOverlay>
        {credit}
      </>
    )
  }

  return (
    <>
      {title}
      {credit}
    </>
  )
}

interface ObscuredTextBlockProps {
  children: string
  obscured: boolean
  placeholder?: string
  revealedBy?: RevealedBy | null
  /** Use heading styles for artist line */
  asHeading?: boolean
}

function ObscuredTextBlock({
  children,
  obscured,
  placeholder,
  revealedBy,
  asHeading,
}: ObscuredTextBlockProps) {
  if (obscured) {
    const label = placeholder ?? "???"
    if (asHeading) {
      return (
        <Heading
          color="primary.contrast"
          margin="none"
          as="h4"
          size="sm"
          css={shimmerCss}
          userSelect="none"
          aria-hidden="true"
        >
          {label}
        </Heading>
      )
    }
    return (
      <Text
        as="span"
        color="primary.contrast/50"
        margin="none"
        fontSize="xs"
        css={shimmerCss}
        userSelect="none"
        aria-hidden="true"
      >
        {label}
      </Text>
    )
  }

  const credit =
    revealedBy != null ? (
      <Text fontSize="2xs" color="primary.contrast/45" mt={0.5}>
        {guessRevealCreditLine(revealedBy)}
      </Text>
    ) : null

  if (asHeading) {
    return (
      <Box w="100%" minW={0}>
        <MobileMarqueeLine heading={{ as: "h4", size: "sm" }}>{children}</MobileMarqueeLine>
        {credit}
      </Box>
    )
  }

  return (
    <Box w="100%" minW={0}>
      <MobileMarqueeLine album>{children}</MobileMarqueeLine>
      {credit}
    </Box>
  )
}

interface AddedByInfoProps {
  dj?: { userId: string; username?: string } | null
  djUsername: string
  PierceIcon?: React.ComponentType
  addedAt: string
  mt?: number
}

function AddedByInfo({ dj, djUsername, PierceIcon, addedAt, mt = 4 }: AddedByInfoProps) {
  if (!dj) return null

  return (
    <HStack mt={mt} gap={2}>
      <Icon color="primary.contrast" boxSize={3} as={LuUser} />
      {PierceIcon ? (
        <Icon color="primary.contrast" boxSize={3} as={PierceIcon} />
      ) : null}
      <Text as="i" color="primary.contrast" fontSize="xs">
        Added by {djUsername} at {format(new Date(addedAt), "p")}
      </Text>
    </HStack>
  )
}
