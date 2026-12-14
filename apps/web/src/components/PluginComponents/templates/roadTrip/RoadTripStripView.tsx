import { useRef } from "react"
import { Box, HStack, Stack, Text } from "@chakra-ui/react"
import type { TripStore } from "@repo/road-trip-map"
import {
  fuelView,
  routeLabel,
  stripContext,
  stripReadout,
  stripWindow,
  vanAlerts,
  vanPhase,
  type StripWindow,
  type VanMotion,
} from "../../../../lib/roadTripVanPhase"
import { ExpiryBar } from "../../../ExpiryBar"
import { FuelGauge } from "./FuelGauge"
import { TripRouteLine } from "./TripRouteLine"

/**
 * A refuel publishes its start. Other holds only publish an end, so the bar
 * drains whatever time is left from the moment this client first sees that end.
 */
function useStripWindowStart(window: StripWindow | null): StripWindow | null {
  const latched = useRef<{ id: string; startAt: number } | null>(null)
  if (!window) {
    latched.current = null
    return null
  }
  if (window.startAt !== undefined) return window
  if (latched.current?.id !== window.id) {
    latched.current = { id: window.id, startAt: Date.now() }
  }
  return { ...window, startAt: latched.current.startAt }
}

export type RoadTripStripViewProps = {
  trip: TripStore
  mile: number
  gallons: number
  now: number
  motion?: VanMotion
  animationsEnabled?: boolean
  onOpen?: () => void
}

/** Pure presentational trip strip: route line over a status row and fuel gauge. */
export function RoadTripStripView({
  trip,
  mile,
  gallons,
  now,
  motion,
  animationsEnabled = true,
  onOpen,
}: RoadTripStripViewProps) {
  const phase = vanPhase(trip, mile)
  const context = stripContext(trip, mile, now)
  const readout = stripReadout(trip, mile, now, motion?.phase ?? phase)
  const route = routeLabel(trip)
  const alerts = vanAlerts(trip, gallons)
  const deadline = useStripWindowStart(stripWindow(trip, now))
  const interactive = typeof onOpen === "function"

  return (
    // inline-size containment: the status row mustn't widen the chat column.
    <Box width="full" css={{ contain: "inline-size" }} data-road-trip-strip>
      <Stack
        gap={0}
        h="auto"
        overflow="hidden"
        borderRadius="md"
        borderWidth="1px"
        bg={{ base: "appBg", sm: "bg" }}
        css={{
          "@media (max-width: 29.99em)": {
            "& [data-road-trip-van] svg": {
              background: "var(--chakra-colors-app-bg)",
              boxShadow: "0 0 6px 4px var(--chakra-colors-app-bg)",
            },
          },
        }}
        cursor={interactive ? "pointer" : undefined}
        role={interactive ? "button" : undefined}
        tabIndex={interactive ? 0 : undefined}
        aria-label={
          interactive
            ? `Road trip: ${context}${route ? `, via ${route}` : ""}. Open the Trip tab`
            : `Road trip: ${context}${route ? `, via ${route}` : ""}`
        }
        onClick={onOpen}
        onKeyDown={
          interactive
            ? (e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault()
                  onOpen()
                }
              }
            : undefined
        }
      >
        <Stack gap={1} px={2} pt={1.5} pb={deadline ? 1 : 1.5}>
          <TripRouteLine
            trip={trip}
            mile={mile}
            motion={motion}
            animationsEnabled={animationsEnabled}
            alerts={alerts}
          />
          <HStack gap={2} fontSize="sm" lineHeight="short" minW={0} hideBelow="sm">
            <Text fontWeight="bold" truncate flexShrink={0} maxW="60%">
              {readout.status}
            </Text>
            {route ? (
              <Text
                color="fg.muted"
                fontSize="xs"
                truncate
                minW={0}
                flexShrink={1}
                data-road-trip-route
              >
                via {route}
              </Text>
            ) : null}
            <Box flex={1} />
            {readout.destination ? (
              <Text color="fg.muted" truncate minW={0} textAlign="right">
                {readout.destination}
              </Text>
            ) : null}
            {readout.countdown ? (
              <Text
                color="fg.muted"
                fontStyle="italic"
                flexShrink={0}
                fontVariantNumeric="tabular-nums"
              >
                {readout.countdown}
              </Text>
            ) : null}
            <FuelGauge fuel={fuelView(trip, gallons)} />
          </HStack>
        </Stack>
        {deadline?.startAt !== undefined ? (
          <Box hideFrom="sm">
            <ExpiryBar
              startAt={deadline.startAt}
              endAt={deadline.endAt}
              color={deadline.color}
              height="3px"
            />
          </Box>
        ) : null}
      </Stack>
    </Box>
  )
}
