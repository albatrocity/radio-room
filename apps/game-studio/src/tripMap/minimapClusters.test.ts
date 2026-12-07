import { describe, expect, it } from "vitest"
import { clusterMinimapStops } from "./minimapClusters"

const stop = (key: string, route: string, mile: number) => ({ key, route, mile })

describe("clusterMinimapStops", () => {
  it("leaves stops alone when a mile is at least 10px", () => {
    const markers = clusterMinimapStops(
      [stop("a", "main", 0), stop("b", "main", 2)],
      5,
    )
    expect(markers.map((marker) => marker.stops.map((item) => item.key))).toEqual([["a"], ["b"]])
  })

  it("groups stops less than 10px apart and sits the marker at their average mile", () => {
    const markers = clusterMinimapStops(
      [stop("a", "main", 10), stop("b", "main", 11)],
      5,
    )
    expect(markers).toHaveLength(1)
    expect(markers[0]?.mile).toBe(10.5)
    expect(markers[0]?.stops.map((item) => item.key)).toEqual(["a", "b"])
  })

  it("keeps folding while each next stop is still within 10px of the previous", () => {
    const markers = clusterMinimapStops(
      [stop("a", "main", 0), stop("b", "main", 1), stop("c", "main", 2)],
      5,
    )
    expect(markers).toHaveLength(1)
    expect(markers[0]?.stops).toHaveLength(3)
  })

  it("does not group stops on different routes", () => {
    const markers = clusterMinimapStops(
      [stop("a", "main", 5), stop("b", "shortcut", 5)],
      10,
    )
    expect(markers).toHaveLength(2)
  })

  it("does not group before the track height is known", () => {
    const markers = clusterMinimapStops(
      [stop("a", "main", 0), stop("b", "main", 0.1)],
      0,
    )
    expect(markers).toHaveLength(2)
  })
})