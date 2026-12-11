"use client"

import { Box, Container, Stack } from "@chakra-ui/react"
import { useEffect } from "react"
import { SandboxPage } from "./components/studio/SandboxPage"
import { StudioHeader } from "./components/studio/StudioHeader"
import { TripMapEditor } from "./components/tripMap/TripMapEditor"
import { TripSimPage } from "./components/tripSim/TripSimPage"
import { useStudioBootstrap } from "./hooks/useStudioBootstrap"
import { useStudioPage } from "./hooks/useStudioPage"
import { connectStudioBridge, connectStudioBridgeControl } from "./studio/bridgeClient"
import { isMapsMode } from "./studio/studioMode"
import { startModifierTicker, stopModifierTicker } from "./studio/studioEnvironment"

/**
 * Studio shell. Locally, the sandbox, bridge sync, and modifier ticker keep the
 * Room UI preview connected. Hosted maps mode (ADR 0263) only shows the editor
 * and trip sim.
 */
export function GameStudioApp() {
  const boot = useStudioBootstrap()
  const page = useStudioPage()
  const mapsMode = isMapsMode()

  useEffect(() => {
    if (mapsMode) return
    startModifierTicker()
    return () => stopModifierTicker()
  }, [mapsMode])

  useEffect(() => {
    if (mapsMode || !boot) return
    const url = import.meta.env.VITE_STUDIO_BRIDGE_URL ?? "http://127.0.0.1:3099"
    const sync = connectStudioBridge(boot.room, url)
    // Re-send the sandbox whenever the bridge (re)connects, e.g. after `tsx watch` restarts it.
    const unsubControl = connectStudioBridgeControl(url, boot.room.roomId, {
      onConnect: sync.resync,
    })
    return () => {
      sync.stop()
      unsubControl()
    }
  }, [boot, mapsMode])

  return (
    <Box minH="100dvh" py="6">
      <Container maxW="breakpoint-xl">
        <Stack gap="6">
          <StudioHeader page={page} />
          {page === "trip-maps" ? (
            <TripMapEditor />
          ) : page === "trip-sim" ? (
            <TripSimPage />
          ) : mapsMode ? (
            <TripMapEditor />
          ) : (
            <SandboxPage boot={boot} />
          )}
        </Stack>
      </Container>
    </Box>
  )
}
