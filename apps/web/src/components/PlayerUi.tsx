import { memo, lazy, Suspense, useMemo } from "react"
import { Box, Center, Flex, HStack, Spinner } from "@chakra-ui/react"

import NowPlaying from "./NowPlaying"

import {
  useAuthState,
  useIsStationOnline,
  useIsPlaying,
  useStationMeta,
  useCurrentTrackId,
  useCurrentRoom,
  useCurrentRoomHasAudio,
} from "../hooks/useActors"
import JukeboxControls from "./JukeboxControls"
import ButtonAddToQueue from "./ButtonAddToQueue"
import ButtonPlaylist from "./ButtonPlaylist"
import useCanDj from "./useCanDj"
const RadioControls = lazy(() => import("./RadioControls"))
const LivePlayer = lazy(() => import("./LivePlayer"))
import { useHybridListeningTransport } from "../hooks/useHybridListeningTransport"
import { StatusBarSlot } from "./PluginComponents/StatusBarArea"

interface PlayerUiProps {
  onShowPlaylist: () => void
  hasPlaylist: boolean
  listenerCount: number
}

const PlayerUi = ({ onShowPlaylist, hasPlaylist }: PlayerUiProps) => {
  const authState = useAuthState()
  const hasAudio = useCurrentRoomHasAudio()
  const room = useCurrentRoom()
  const isUnauthorized = authState === "unauthorized"

  const isOnline = useIsStationOnline()
  const isPlaying = useIsPlaying()
  const meta = useStationMeta()
  const trackId = useCurrentTrackId()
  const canDj = useCanDj()
  const { listeningTransport, isHybrid, hybridReady, webrtcExperimentalStatus } =
    useHybridListeningTransport()

  const showPlayer = useMemo(() => {
    if (!hasAudio || !room) return false
    if (!isHybrid) return isOnline || isPlaying
    if (listeningTransport === "shoutcast") return isOnline || isPlaying
    return webrtcExperimentalStatus !== "offline" || isPlaying
  }, [
    hasAudio,
    room,
    isHybrid,
    listeningTransport,
    isOnline,
    isPlaying,
    webrtcExperimentalStatus,
  ])

  /** Stream rooms only: fallback playlist opener (and, on phones, Add to Queue) when the stream player strip is hidden. Jukebox rooms use {@link JukeboxControls} only — never combine both or you duplicate Library/Reactions rows (same layout as {@link RadioControls}). */
  const showOfflineControls = hasAudio && !showPlayer && (hasPlaylist || canDj)

  return (
    <Flex
      css={{
        filter: isUnauthorized ? "blur(0.5rem)" : "none",
        "&:has(#status-bar-slot:not(:empty)) [data-mobile-track-reactions]": {
          display: "none",
        },
      }}
      direction="column"
      height="100%"
      minH={0}
      overflow="hidden"
      background="primary.solid"
      layerStyle="themeTransition"
    >
      <NowPlaying meta={meta} />
      <StatusBarSlot trackId={trackId} />
      {hasAudio ? (
        <>
          {showPlayer && (
            <Suspense
              fallback={
                <Box p={4} bg="secondaryBg">
                  <Center>
                    <Spinner />
                  </Center>
                </Box>
              }
            >
              {room?.type === "live" ? (
                <LivePlayer
                  trackId={trackId}
                  onShowPlaylist={onShowPlaylist}
                  hasPlaylist={hasPlaylist}
                  whepUrl={room.radioListenUrl}
                  hlsUrl={room.radioMetaUrl}
                />
              ) : isHybrid && listeningTransport === "webrtc" && hybridReady ? (
                <LivePlayer
                  key="hybrid-webrtc"
                  trackId={trackId}
                  onShowPlaylist={onShowPlaylist}
                  hasPlaylist={hasPlaylist}
                  whepUrl={room.liveWhepUrl}
                  hlsUrl={room.liveHlsUrl}
                />
              ) : (
                <RadioControls
                  key="shoutcast"
                  trackId={trackId}
                  onShowPlaylist={onShowPlaylist}
                  hasPlaylist={hasPlaylist}
                  streamUrl={room?.radioListenUrl ?? room?.radioMetaUrl}
                />
              )}
            </Suspense>
          )}

          {showOfflineControls && (
            <Box p={2} bg="actionBgDark" hideFrom={hasPlaylist ? undefined : "sm"}>
              <HStack justify="space-between">
                {hasPlaylist && (
                  <ButtonPlaylist variant="bright" colorPalette="action" onClick={onShowPlaylist} />
                )}
                {/* Wider screens have this button in NowPlaying. */}
                <Box hideFrom="sm" ms="auto">
                  <ButtonAddToQueue variant="bright" />
                </Box>
              </HStack>
            </Box>
          )}
        </>
      ) : (
        <JukeboxControls
          trackId={trackId}
          onShowPlaylist={onShowPlaylist}
          hasPlaylist={hasPlaylist}
        />
      )}
    </Flex>
  )
}

export default memo(PlayerUi)
