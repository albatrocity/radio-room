import { useEffect, memo } from "react"
import { Box, Icon, IconButton, HStack, Slider, Container } from "@chakra-ui/react"
import { LuVolume2, LuVolumeX } from "react-icons/lu"

import ReactionCounter from "./ReactionCounter"
import ButtonAddToLibrary from "./ButtonAddToLibrary"
import ButtonListeners from "./ButtonListeners"
import ButtonAddToQueue from "./ButtonAddToQueue"
import ButtonPlaylist from "./ButtonPlaylist"
import ButtonPolls from "./ButtonPolls"
import PlayPauseButton from "./PlayPauseButton"
import AdminControls from "./AdminControls"
import { PluginArea } from "./PluginComponents/PluginArea"
import {
  useAudioSend,
  useDuckGain,
  useIsAudioLoading,
  useIsAdmin,
  useIsMuted,
  useIsPlaying,
  useVolume,
} from "../hooks/useActors"
import { useLiveTransport } from "../hooks/useLiveTransport"
import { useHotkeys } from "react-hotkeys-hook"
import {
  registerRadioAudioElement,
  resumeRadioAudioContext,
} from "../lib/radioAudioTap"
import { programmeOutput } from "../lib/programmeDuck"

type Props = {
  trackId: string
  onShowPlaylist: () => void
  hasPlaylist: boolean
  whepUrl?: string
  hlsUrl?: string
}

const LivePlayer = ({
  trackId,
  onShowPlaylist,
  hasPlaylist,
  whepUrl,
  hlsUrl,
}: Props) => {
  const audioSend = useAudioSend()
  const playing = useIsPlaying()
  const muted = useIsMuted()
  const duckGain = useDuckGain()
  const volume = useVolume()
  const loading = useIsAudioLoading()
  const isAdmin = useIsAdmin()
  const { outputVolume, outputMuted } = programmeOutput(volume, muted, duckGain)

  const { audioRef } = useLiveTransport(whepUrl, hlsUrl, audioSend as
    (event: { type: "LOADED" } | { type: "PLAY" } | { type: "STOP" }) => void)

  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return
    registerRadioAudioElement(audio)
    return () => {
      registerRadioAudioElement(null)
    }
  }, [audioRef])

  useEffect(() => {
    if (playing) resumeRadioAudioContext()
  }, [playing])

  const handleVolume = (v: number) => audioSend({ type: "CHANGE_VOLUME", volume: v })
  const handlePlayPause = () => audioSend({ type: "TOGGLE" })
  const handleMute = () => audioSend({ type: "TOGGLE_MUTE" })

  useHotkeys("space", () => handlePlayPause())

  useEffect(() => {
    if (!audioRef.current) return
    audioRef.current.volume = outputMuted ? 0 : outputVolume
    audioRef.current.muted = outputMuted
  }, [outputVolume, outputMuted, audioRef])

  useEffect(() => {
    if (!audioRef.current) return
    if (playing) {
      audioRef.current.play().catch(() => {})
    } else {
      audioRef.current.pause()
    }
  }, [playing, audioRef])

  return (
    <Box>
      <Box
        display={["none", "flex"]}
        background="actionBg"
        layerStyle="themeTransition"
        alignItems="center"
        py="1"
      >
        <Container>
          <HStack>
            <ButtonAddToLibrary />
            <ReactionCounter
              reactTo={{ type: "track", id: trackId }}
              darkBg={true}
              showAddButton={true}
            />
          </HStack>
        </Container>
      </Box>

      <Box hideFrom="sm" background="actionBg" layerStyle="themeTransition" data-mobile-track-reactions>
        <Box py={1} h={10} overflowX="auto">
          <Box px={4} flexDir="row">
            <HStack alignItems="flex-start">
              <ButtonAddToLibrary />
              <ReactionCounter
                reactTo={{ type: "track", id: trackId }}
                showAddButton={true}
                darkBg={true}
                scrollHorizontal
              />
            </HStack>
          </Box>
        </Box>
      </Box>

      <audio ref={audioRef} style={{ display: "none" }} />

      <Box background="actionBgLite" py={1} layerStyle="themeTransition">
        <Container px={3}>
          <HStack w="100%" direction="row" justify="space-between" align="center">
            <HStack>
              {hasPlaylist && <ButtonPlaylist onClick={onShowPlaylist} />}
              <PlayPauseButton
                playing={playing}
                loading={loading}
                onClick={handlePlayPause}
              />
              {!isAdmin && (
                <IconButton
                  size="md"
                  aria-label={muted ? "Unmute" : "Mute"}
                  variant="ghost"
                  onClick={handleMute}
                >
                  {muted ? (
                    <Icon as={LuVolumeX} boxSize={5} />
                  ) : (
                    <Icon as={LuVolume2} boxSize={5} />
                  )}
                </IconButton>
              )}
              <PluginArea area="playerControls" width="auto" />
            </HStack>
            <Box hideBelow="sm" w="100%" pr={3}>
              <Slider.Root
                aria-label={["Volume"]}
                value={[muted ? 0 : volume]}
                max={1.0}
                min={0}
                step={0.1}
                onValueChange={(details) => handleVolume(details.value[0])}
                variant="solid"
                colorPalette="primary"
              >
                <Slider.Control>
                  <Slider.Track bg="whiteAlpha.500">
                    <Slider.Range bg="action.500" />
                  </Slider.Track>
                  <Slider.Thumbs boxSize={3.5} />
                </Slider.Control>
              </Slider.Root>
            </Box>
            <Box hideFrom="sm">
              <HStack>
                {isAdmin && <AdminControls buttonColorScheme="action" buttonVariant="subtle" />}
                <ButtonPolls showText={false} />
                <ButtonAddToQueue showText={false} />
                <ButtonListeners variant="ghost" padding={0} />
              </HStack>
            </Box>
          </HStack>
        </Container>
      </Box>
    </Box>
  )
}

export default memo(LivePlayer)
