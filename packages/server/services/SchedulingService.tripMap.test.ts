import { beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({
  findFirst: vi.fn(),
  update: vi.fn(),
  set: vi.fn(),
  where: vi.fn(),
  returning: vi.fn(),
  getTripMap: vi.fn(),
}))

vi.mock("@repo/db", () => ({
  db: {
    query: {
      showSegment: { findFirst: m.findFirst },
    },
    update: m.update,
  },
  show: {},
  segment: {},
  tag: {},
  showSegment: { id: "id", tripMapId: "trip_map_id" },
  segmentTag: {},
  showTag: {},
  user: {},
  roomPlaylistTrack: {},
  showSegmentTrack: {},
}))

vi.mock("./TripMapService", () => ({
  getTripMap: m.getTripMap,
}))

import {
  clearShowSegmentTripMap,
  SchedulingBadRequestError,
  setShowSegmentTripMap,
} from "./SchedulingService"

describe("show segment trip map attachment (ADR 0266)", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    m.update.mockReturnValue({ set: m.set })
    m.set.mockReturnValue({ where: m.where })
    m.where.mockReturnValue({ returning: m.returning })
  })

  it("attaches an existing hosted map id", async () => {
    m.findFirst.mockResolvedValue({ id: "placement-1" })
    m.getTripMap.mockResolvedValue({ id: "holly-jollys", document: {} })
    m.returning.mockResolvedValue([{ tripMapId: "holly-jollys" }])

    await expect(
      setShowSegmentTripMap("placement-1", { tripMapId: "holly-jollys" }),
    ).resolves.toEqual({ tripMapId: "holly-jollys" })
    expect(m.getTripMap).toHaveBeenCalledWith("holly-jollys")
  })

  it("rejects an unknown map id", async () => {
    m.findFirst.mockResolvedValue({ id: "placement-1" })
    m.getTripMap.mockResolvedValue(null)

    await expect(
      setShowSegmentTripMap("placement-1", { tripMapId: "missing" }),
    ).rejects.toBeInstanceOf(SchedulingBadRequestError)
    expect(m.update).not.toHaveBeenCalled()
  })

  it("returns null when the placement is missing", async () => {
    m.findFirst.mockResolvedValue(null)
    await expect(
      setShowSegmentTripMap("missing", { tripMapId: "holly-jollys" }),
    ).resolves.toBeNull()
  })

  it("clears the pointer", async () => {
    m.findFirst.mockResolvedValue({ id: "placement-1" })
    m.where.mockResolvedValue(undefined)

    await expect(clearShowSegmentTripMap("placement-1")).resolves.toEqual({ cleared: true })
    expect(m.set).toHaveBeenCalledWith({ tripMapId: null })
  })

  it("returns null when clearing a missing placement", async () => {
    m.findFirst.mockResolvedValue(null)
    await expect(clearShowSegmentTripMap("missing")).resolves.toBeNull()
  })
})
