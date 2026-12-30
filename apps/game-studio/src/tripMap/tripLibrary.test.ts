import { beforeEach, describe, expect, it, vi } from "vitest"
import { SAMPLE_TRIP_MAP } from "@repo/road-trip-map"
import { loadTripLibrary } from "./tripLibrary"
import { listSavedTripMapInfo, loadSavedTripMap } from "./tripMapFiles"

vi.mock("./tripMapFiles", () => ({ listSavedTripMapInfo: vi.fn(), loadSavedTripMap: vi.fn() }))

const FILES: Record<string, string | null> = {
  current: JSON.stringify(SAMPLE_TRIP_MAP),
  older: JSON.stringify({ ...SAMPLE_TRIP_MAP, title: "Older" }),
  newer: JSON.stringify({ ...SAMPLE_TRIP_MAP, title: "Newer" }),
  v1: JSON.stringify({ ...SAMPLE_TRIP_MAP, schemaVersion: 1 }),
  gone: null,
  broken: "{",
}

beforeEach(() => {
  vi.mocked(listSavedTripMapInfo).mockResolvedValue(
    Object.keys(FILES).map((id) => ({
      id,
      updatedAt: id === "newer" ? "2026-12-30T00:00:00.000Z" : "2026-12-01T00:00:00.000Z",
    })),
  )
  vi.mocked(loadSavedTripMap).mockImplementation(async (id) => FILES[id] ?? null)
})

describe("loadTripLibrary (ADR 0296)", () => {
  it("groups by map, newest first, without the current map or unreadable ones", async () => {
    const result = await loadTripLibrary("current")
    if (!result.ok) throw new Error("expected a library")
    expect(result.groups.map((group) => group.title)).toEqual(["Newer", "Older"])
    expect(result.groups[0]!.sites.length).toBeGreaterThan(0)
    expect(result.skipped).toEqual(["v1", "gone", "broken"])
  })

  it("reports a list that can't be read", async () => {
    vi.mocked(listSavedTripMapInfo).mockResolvedValue(null)
    expect(await loadTripLibrary("current")).toEqual({ ok: false })
  })
})
