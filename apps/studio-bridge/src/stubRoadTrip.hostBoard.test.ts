import { describe, expect, it } from "vitest"
import { runStubRoadTripAction } from "./stubRoadTrip.js"

describe("runStubRoadTripAction host board (ADR 0257)", () => {
  it("answers hostBoard with an empty roster", () => {
    expect(runStubRoadTripAction("room-1", "hostBoard")).toEqual({
      success: true,
      data: { layers: [], keyItems: [], canEdit: false },
      events: [],
    })
  })

  it("refuses setLayer and setKeyItem in the fixture preview", () => {
    expect(runStubRoadTripAction("room-1", "setLayer", { layerId: "x", unlocked: true })).toMatchObject({
      success: false,
    })
    expect(runStubRoadTripAction("room-1", "setKeyItem", { keyId: "x", held: true })).toMatchObject({
      success: false,
    })
  })
})
