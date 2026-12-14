import { memo, lazy, Suspense } from "react"
import { Box, Flex, Heading, VStack } from "@chakra-ui/react"

import {
  useCurrentRoom,
  useRoomState,
  useIsAdmin,
  useMediaSourceStatus,
  useNowPlaying,
  useUserInventory,
} from "../../hooks/useActors"
import { RoomMeta } from "../../types/Room"
import { inventoryOwnsOscilloscope } from "../../lib/oscilloscopeOwnership"

import { NowPlayingLoading } from "./NowPlayingLoading"
import { NowPlayingEmpty } from "./NowPlayingEmpty"
import { NowPlayingTrack } from "./NowPlayingTrack"
import ButtonAddToQueue from "../ButtonAddToQueue"
import ButtonPolls from "../ButtonPolls"
import { PluginArea } from "../PluginComponents"

const OscilloscopeBackground = lazy(() => import("./OscilloscopeBackground"))

interface NowPlayingProps {
  meta?: RoomMeta
}

type DisplayState = "loading" | "waiting" | "empty" | "playing" | "streamingNoTrack"

function useDisplayState(meta?: RoomMeta): DisplayState {
  const roomState = useRoomState()
  const mediaSourceStatus = useMediaSourceStatus()
  const nowPlaying = useNowPlaying()
  const hasTrackData = !!meta?.nowPlaying?.track || !!nowPlaying?.track

  if (roomState === "loading") {
    return "loading"
  }

  if (roomState === "success" && mediaSourceStatus === "unknown") {
    return "waiting"
  }

  if (roomState === "success" && mediaSourceStatus === "offline" && !hasTrackData) {
    return "empty"
  }

  if (hasTrackData) {
    return "playing"
  }

  if (mediaSourceStatus === "online") {
    return "streamingNoTrack"
  }

  return "empty"
}

function NowPlaying({ meta }: NowPlayingProps) {
  const room = useCurrentRoom()
  const isAdmin = useIsAdmin()
  const inventory = useUserInventory()

  const displayState = useDisplayState(meta)
  const showOscilloscope =
    room?.type === "radio" && inventoryOwnsOscilloscope(inventory)

  return (
    <Box
      p={3}
      position="relative"
      alignContent="center"
      alignItems="center"
      justifyContent="center"
      flex="1 1 auto"
      minH={0}
      overflow="hidden"
      layerStyle="themeTransition"
    >
      {showOscilloscope && (
        <Suspense fallback={null}>
          <OscilloscopeBackground />
        </Suspense>
      )}

      <VStack
        position="relative"
        zIndex={1}
        gap={4}
        justify="space-between"
        height="100%"
        width="100%"
        minH={0}
        overflow="hidden"
      >
        {displayState === "loading" && <NowPlayingLoading />}

        {displayState === "waiting" && <NowPlayingLoading message="Getting Now Playing data..." />}

        {displayState === "empty" && (
          <NowPlayingEmpty roomType={room?.type ?? "jukebox"} isAdmin={isAdmin} />
        )}

        {displayState === "streamingNoTrack" && (
          <VStack gap={2} px={4} alignContent="flex-start" flexShrink={0}>
            <Heading w="100%" as="h2" size="lg" color="whiteAlpha.900" textAlign="left">
              {room?.title ?? "Live"}
            </Heading>
          </VStack>
        )}

        {displayState === "playing" && meta && (
          <NowPlayingTrack meta={meta} room={room} />
        )}

        <Box
          flexShrink={0}
          w="100%"
          css={{ "&:not(:has([data-plugin-component-id]))": { display: "none" } }}
        >
          <PluginArea area="nowPlaying" />
        </Box>

        <Box hideBelow="sm" colorPalette="primary" flexShrink={0} maxW="100%">
          <Flex wrap="wrap" justify="center" gap={2}>
            <ButtonAddToQueue variant="subtle" />
            <ButtonPolls variant="subtle" />
          </Flex>
        </Box>
      </VStack>
    </Box>
  )
}

export default memo(NowPlaying)
