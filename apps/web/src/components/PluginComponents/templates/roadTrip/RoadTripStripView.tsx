import { Box, HStack, Stack, Text } from "@chakra-ui/react"
import type { TripStore } from "@repo/road-trip-map"
import {
  fuelView,
  routeLabel,
  stripContext,
  stripReadout,
  vanPhase,
  type VanMotion,
} from "../../../../lib/roadTripVanPhase"
import { FuelGauge } from "./FuelGauge"
import { TripRouteLine } from "./TripRouteLine"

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
  const interactive = typeof onOpen === "function"

  return (
    // inline-size containment: the status row mustn't widen the chat column.
    <Box width="full" css={{ contain: "inline-size" }} data-road-trip-strip>
      <Stack
        gap={1}
        h="auto"
        px={2}
        py={1.5}
        borderRadius="md"
        borderWidth="1px"
        bg="bg"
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
        <TripRouteLine
          trip={trip}
          mile={mile}
          motion={motion}
          animationsEnabled={animationsEnabled}
        />
        <HStack gap={2} fontSize="sm" lineHeight="short" minW={0}>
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
    </Box>
  )
}
