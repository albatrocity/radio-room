import { beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({
  delete: vi.fn(),
  where: vi.fn(),
  returning: vi.fn(),
}))

vi.mock("@repo/db", () => ({
  db: {
    delete: m.delete,
  },
  tripMap: { id: "id" },
}))

vi.mock("@repo/road-trip-map", () => ({
  parseTripMap: vi.fn(),
  siteIdSchema: {
    safeParse: (id: string) =>
      /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)
        ? { success: true as const, data: id }
        : { success: false as const, error: {} },
  },
}))

import { deleteTripMap, TripMapInUseError } from "./TripMapService"

describe("deleteTripMap", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    m.delete.mockReturnValue({ where: m.where })
    m.where.mockReturnValue({ returning: m.returning })
  })

  it("returns true when a row is deleted", async () => {
    m.returning.mockResolvedValue([{ id: "holly-jollys" }])
    await expect(deleteTripMap("holly-jollys")).resolves.toBe(true)
  })

  it("returns false when no row matches", async () => {
    m.returning.mockResolvedValue([])
    await expect(deleteTripMap("holly-jollys")).resolves.toBe(false)
  })

  it("throws TripMapInUseError on foreign key violation (ADR 0266)", async () => {
    m.returning.mockRejectedValue({ code: "23503" })
    await expect(deleteTripMap("holly-jollys")).rejects.toBeInstanceOf(TripMapInUseError)
  })

  it("throws TripMapInUseError when the FK code is nested under cause", async () => {
    m.returning.mockRejectedValue({ cause: { code: "23503" } })
    await expect(deleteTripMap("holly-jollys")).rejects.toBeInstanceOf(TripMapInUseError)
  })
})
