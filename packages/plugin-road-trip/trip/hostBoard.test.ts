import { describe, expect, it } from "vitest"
import { parseTripMap, SAMPLE_BRANCH_MAP } from "@repo/road-trip-map"
import { createTripState } from "./state"
import { buildHostBoard, hostBoardCanEdit } from "./hostBoard"

const parsed = parseTripMap(JSON.stringify(SAMPLE_BRANCH_MAP))
if (!parsed.ok) throw new Error("sample branch map failed to parse")
const STORED = { map: parsed.map, hash: parsed.hash, loadedAt: 0 }

describe("buildHostBoard (ADR 0257)", () => {
  it("lists every layer and key with locked / absent defaults while loaded", () => {
    const state = createTripState(STORED, "trip-1", 1)
    expect(hostBoardCanEdit(state)).toBe(true)
    expect(buildHostBoard(state, parsed.map)).toEqual({
      layers: [
        { id: "local-tips", name: "Local tips", icon: "🗺️", unlocked: false },
        { id: "ridge", name: "Ridge path", icon: "⛰️", unlocked: false },
      ],
      keyItems: [{ id: "trail-pass", name: "Trail Pass", icon: "🎟️", held: false }],
      canEdit: true,
    })
  })

  it("returns an empty board when nothing is loaded", () => {
    expect(buildHostBoard(null, null)).toEqual({ layers: [], keyItems: [], canEdit: false })
  })
})
