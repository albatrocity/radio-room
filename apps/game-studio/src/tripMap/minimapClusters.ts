/** Stops closer than this on the minimap share one counted marker. */
export const MINIMAP_CLUSTER_PX = 10

export type ClusteredStops<T> = {
  key: string
  route: string
  /** Average mile of the stops in the pile, where the marker sits. */
  mile: number
  stops: T[]
}

/**
 * Group stops that would land within `MINIMAP_CLUSTER_PX` of the previous
 * stop on the same route. `pxPerMile` is the minimap track height divided by
 * the shared mile scale. A non-positive scale leaves every stop alone.
 */
export function clusterMinimapStops<T extends { key: string; route: string; mile: number }>(
  stops: readonly T[],
  pxPerMile: number,
): ClusteredStops<T>[] {
  if (pxPerMile <= 0) {
    return stops.map((stop) => ({
      key: stop.key,
      route: stop.route,
      mile: stop.mile,
      stops: [stop],
    }))
  }

  const byRoute = new Map<string, T[]>()
  for (const stop of stops) {
    const list = byRoute.get(stop.route)
    if (list) list.push(stop)
    else byRoute.set(stop.route, [stop])
  }

  const markers: ClusteredStops<T>[] = []
  for (const [route, list] of byRoute) {
    list.sort((a, b) => a.mile - b.mile || a.key.localeCompare(b.key))
    let group: T[] = []
    const flush = () => {
      if (group.length === 0) return
      const mile = group.reduce((sum, stop) => sum + stop.mile, 0) / group.length
      markers.push({
        key: group.map((stop) => stop.key).join("+"),
        route,
        mile,
        stops: group,
      })
      group = []
    }
    for (const stop of list) {
      const prev = group[group.length - 1]
      const gapPx = prev ? (stop.mile - prev.mile) * pxPerMile : Infinity
      if (prev && gapPx < MINIMAP_CLUSTER_PX) group.push(stop)
      else {
        flush()
        group = [stop]
      }
    }
    flush()
  }
  return markers
}
