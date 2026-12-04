import { Box } from "@chakra-ui/react"
import { openGameStateOnTab } from "../../../../actors/modalsActor"
import { useAnimationsEnabled } from "../../../../hooks/useReducedMotion"
import type { RoadTripStripComponentProps } from "../../../../types/PluginComponent"
import { usePluginComponentContext } from "../../context"
import { RoadTripStripView } from "./RoadTripStripView"
import { DEFAULT_TRIP_KEY, useInterpolatedVanMile, useTripStore, vanPhase } from "./tripView"
import { useRoadTripVanMotion } from "./useRoadTripVanMotion"

/** Trip strip in `aboveChat` (M7): route line over a status row. Tap opens the Trip tab. */
export function RoadTripStripTemplateComponent({
  tripKey = DEFAULT_TRIP_KEY,
  tabId = "trip",
}: RoadTripStripComponentProps) {
  const { pluginName } = usePluginComponentContext()
  const trip = useTripStore(tripKey)
  const { mile, gallons, now } = useInterpolatedVanMile(trip)
  const phase = trip ? vanPhase(trip, mile) : null
  const motion = useRoadTripVanMotion(`${pluginName ?? "road-trip"}:${tripKey}`, phase)
  const animationsEnabled = useAnimationsEnabled()

  if (!trip || !phase) return null

  const openTripTab = () => {
    if (pluginName) openGameStateOnTab({ tabId: `${pluginName}:${tabId}` })
  }

  return (
    <Box px={3} pt={1} width="full">
      <RoadTripStripView
        trip={trip}
        mile={mile}
        gallons={gallons}
        now={now}
        motion={motion}
        animationsEnabled={animationsEnabled}
        onOpen={openTripTab}
      />
    </Box>
  )
}
