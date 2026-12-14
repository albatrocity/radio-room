import type { SegmentDTO } from "@repo/types"

const ROAD_TRIP_PLUGIN = "road-trip"

/**
 * True when the segment's plugin preset includes road-trip with
 * `enabled: true` ("Show in Quick Access"). Missing config or a missing /
 * false `enabled` flag is treated as not enabled.
 */
export function segmentHasRoadTripEnabled(
  segment: Pick<SegmentDTO, "pluginPreset">,
): boolean {
  const config = segment.pluginPreset?.pluginConfigs?.[ROAD_TRIP_PLUGIN]
  return config?.enabled === true
}
