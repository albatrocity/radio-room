import { SAMPLE_TRIP_MAP, type TripMapInput } from "@repo/road-trip-map"
import { describe, expect, it } from "vitest"
import {
  applyEdit,
  COALESCE_MS,
  createHistory,
  editSignature,
  HISTORY_CAP,
  redoHistory,
  undoHistory,
} from "./tripMapHistory"

function clone(): TripMapInput {
  return structuredClone(SAMPLE_TRIP_MAP)
}

function withSiteName(draft: TripMapInput, siteId: string, name: string): TripMapInput {
  return {
    ...draft,
    stops: draft.stops.map((s) => (s.id === siteId ? { ...s, name } : s)),
  }
}

function withTitle(draft: TripMapInput, title: string): TripMapInput {
  return { ...draft, title }
}

function withDriveMinutes(draft: TripMapInput, driveMinutes: number): TripMapInput {
  return { ...draft, route: { ...draft.route, driveMinutes } }
}

function addBeat(draft: TripMapInput, siteId: string): TripMapInput {
  return {
    ...draft,
    stops: draft.stops.map((s) => {
      if (s.kind !== "site" || s.id !== siteId) return s
      const beats = [...(s.beats ?? []), { at: "arrival" as const, narrative: "hi" }]
      return { ...s, beats }
    }),
  }
}

function addSite(draft: TripMapInput): TripMapInput {
  return {
    ...draft,
    stops: [
      ...draft.stops,
      {
        kind: "site",
        id: "new-stop",
        name: "New Stop",
        description: "A new stop",
        icon: "📍",
        mile: 1,
      },
    ],
  }
}

describe("editSignature", () => {
  it("returns null for the same reference", () => {
    const draft = clone()
    expect(editSignature(draft, draft)).toBeNull()
  })

  it("returns null when only the wrapper is new", () => {
    const draft = clone()
    const twin = { ...draft, stops: draft.stops, route: draft.route, tuning: draft.tuning }
    expect(editSignature(draft, twin)).toBeNull()
  })

  it("marks a title change as non-structural", () => {
    const draft = clone()
    const next = withTitle(draft, "Other")
    expect(editSignature(draft, next)).toEqual({ structural: false, key: "title" })
  })

  it("marks a same-site field change as non-structural", () => {
    const draft = clone()
    const next = withSiteName(draft, "gas-n-go", "Gas Plus")
    expect(editSignature(draft, next)).toEqual({
      structural: false,
      key: "stops:gas-n-go",
    })
  })

  it("marks a beat add as structural", () => {
    const draft = clone()
    const next = addBeat(draft, "gas-n-go")
    const sig = editSignature(draft, next)
    expect(sig?.structural).toBe(true)
    expect(sig?.key).toContain("stops:gas-n-go:list")
  })

  it("marks an added site as structural", () => {
    const draft = clone()
    const next = addSite(draft)
    const sig = editSignature(draft, next)
    expect(sig?.structural).toBe(true)
    expect(sig?.key).toContain("stops:+new-stop")
  })
})

describe("applyEdit / undo / redo", () => {
  it("no-ops when content is unchanged", () => {
    const draft = clone()
    const state = createHistory(draft)
    const twin = { ...draft, stops: draft.stops, route: draft.route, tuning: draft.tuning }
    const next = applyEdit(state, twin, 1000)
    expect(next).toBe(state)
    expect(next.present).toBe(draft)
  })

  it("undo and redo round-trip", () => {
    let state = createHistory(clone())
    const a = withTitle(state.present, "A")
    state = applyEdit(state, a, 1000)
    const b = withTitle(state.present, "B")
    state = applyEdit(state, b, 1000 + COALESCE_MS)
    expect(state.present.title).toBe("B")
    expect(state.past).toHaveLength(2)

    state = undoHistory(state)
    expect(state.present.title).toBe("A")
    expect(state.future.length).toBeGreaterThan(0)

    state = undoHistory(state)
    expect(state.present.title).toBe(SAMPLE_TRIP_MAP.title)

    state = redoHistory(state)
    expect(state.present.title).toBe("A")
    state = redoHistory(state)
    expect(state.present.title).toBe("B")
  })

  it("a new edit clears redo", () => {
    let state = createHistory(clone())
    state = applyEdit(state, withTitle(state.present, "A"), 1000)
    state = applyEdit(state, withTitle(state.present, "B"), 1000 + COALESCE_MS)
    state = undoHistory(state)
    expect(state.future).toHaveLength(1)
    state = applyEdit(state, withTitle(state.present, "C"), 3000)
    expect(state.future).toHaveLength(0)
    expect(state.present.title).toBe("C")
  })

  it("coalesces same-site text inside the window", () => {
    let state = createHistory(clone())
    state = applyEdit(state, withSiteName(state.present, "gas-n-go", "G"), 1000)
    state = applyEdit(state, withSiteName(state.present, "gas-n-go", "Ga"), 1500)
    state = applyEdit(state, withSiteName(state.present, "gas-n-go", "Gas"), 1800)
    expect(state.past).toHaveLength(1)
    expect(state.present.stops.find((s) => s.id === "gas-n-go")?.name).toBe("Gas")
    state = undoHistory(state)
    expect(state.present.stops.find((s) => s.id === "gas-n-go")?.name).toBe(
      SAMPLE_TRIP_MAP.stops.find((s) => s.id === "gas-n-go")?.name,
    )
  })

  it("does not coalesce a second site", () => {
    let state = createHistory(clone())
    state = applyEdit(state, withSiteName(state.present, "gas-n-go", "G"), 1000)
    state = applyEdit(state, withSiteName(state.present, "record-store", "R"), 1100)
    expect(state.past).toHaveLength(2)
  })

  it("does not coalesce a beat add", () => {
    let state = createHistory(clone())
    state = applyEdit(state, addBeat(state.present, "gas-n-go"), 1000)
    state = applyEdit(state, addBeat(state.present, "gas-n-go"), 1100)
    expect(state.past).toHaveLength(2)
  })

  it("does not coalesce an added site", () => {
    let state = createHistory(clone())
    state = applyEdit(state, addSite(state.present), 1000)
    state = applyEdit(state, withTitle(state.present, "X"), 1100)
    expect(state.past).toHaveLength(2)
  })

  it("does not coalesce an edit after undo", () => {
    let state = createHistory(clone())
    state = applyEdit(state, withTitle(state.present, "A"), 1000)
    state = applyEdit(state, withTitle(state.present, "B"), 1000 + COALESCE_MS)
    expect(state.past).toHaveLength(2)
    state = undoHistory(state)
    // After undo, last is cleared — a same-key edit still pushes a new entry.
    state = applyEdit(state, withTitle(state.present, "C"), 1000 + COALESCE_MS + 100)
    expect(state.past).toHaveLength(2)
    expect(state.present.title).toBe("C")
    expect(state.future).toHaveLength(0)
  })

  it("caps past at HISTORY_CAP", () => {
    let state = createHistory(clone())
    let t = 0
    for (let i = 0; i < HISTORY_CAP + 5; i++) {
      t += COALESCE_MS
      state = applyEdit(state, withTitle(state.present, `T${i}`), t)
    }
    expect(state.past).toHaveLength(HISTORY_CAP)
    expect(state.present.title).toBe(`T${HISTORY_CAP + 4}`)
  })

  it("coalesces scale-style route-plus-sites edits", () => {
    let state = createHistory(clone())
    const scale = (draft: TripMapInput, minutes: number): TripMapInput => {
      const factor = minutes / draft.route.driveMinutes
      return {
        ...draft,
        route: { ...draft.route, driveMinutes: minutes },
        stops: draft.stops.map((s) =>
          s.mile === undefined ? s : { ...s, mile: Math.round(s.mile * factor * 10) / 10 },
        ),
      }
    }
    // First scale from the baseline
    const first = scale(state.present, 24)
    state = applyEdit(state, first, 1000)
    // Second scale from the same baseline pattern: route + same site ids
    // (drive minutes already 24; scale again relative to current)
    const second = scale(state.present, 36)
    state = applyEdit(state, second, 1200)
    // Keys should match: route|sites:... for each site (same set)
    expect(state.past).toHaveLength(1)
    expect(state.present.route.driveMinutes).toBe(36)
  })

  it("coalesces drive-minutes number spins", () => {
    let state = createHistory(clone())
    state = applyEdit(state, withDriveMinutes(state.present, 13), 1000)
    state = applyEdit(state, withDriveMinutes(state.present, 14), 1100)
    state = applyEdit(state, withDriveMinutes(state.present, 15), 1200)
    expect(state.past).toHaveLength(1)
    expect(state.present.route.driveMinutes).toBe(15)
  })
})
