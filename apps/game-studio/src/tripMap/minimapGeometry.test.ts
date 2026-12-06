import { describe, expect, it } from "vitest"
import {
  mileAtY,
  scrollToCenterSharedMile,
  spanToBandPercent,
  visibleSharedSpan,
  yAtMile,
} from "./minimapGeometry"

const anchors = [
  { mile: 0, y: 0 },
  { mile: 10, y: 100 },
  { mile: 30, y: 400 },
]

describe("minimapGeometry", () => {
  it("interpolates mile from y between anchors", () => {
    expect(mileAtY(anchors, 0)).toBe(0)
    expect(mileAtY(anchors, 50)).toBe(5)
    expect(mileAtY(anchors, 100)).toBe(10)
    expect(mileAtY(anchors, 250)).toBe(20)
    expect(mileAtY(anchors, 400)).toBe(30)
  })

  it("clamps mile outside the anchor range", () => {
    expect(mileAtY(anchors, -20)).toBe(0)
    expect(mileAtY(anchors, 999)).toBe(30)
    expect(mileAtY([], 50)).toBe(0)
  })

  it("interpolates y from mile between anchors", () => {
    expect(yAtMile(anchors, 0)).toBe(0)
    expect(yAtMile(anchors, 5)).toBe(50)
    expect(yAtMile(anchors, 20)).toBe(250)
    expect(yAtMile(anchors, 30)).toBe(400)
  })

  it("maps the visible window to a shared span on the focused route", () => {
    const span = visibleSharedSpan(
      anchors,
      { boardTop: 1000, viewTop: 1050, viewHeight: 200 },
      5,
    )
    // topY = 50 → mile 5; bottomY = 250 → mile 20; shared = 5+local
    expect(span).toEqual({ start: 10, end: 25 })
  })

  it("offsets the window by the focused spine when an alternate route is pushed down", () => {
    // Spine starts 400px below the board. Viewport looks at that spine, not the board top.
    const span = visibleSharedSpan(
      anchors,
      { boardTop: 1000, viewTop: 1450, viewHeight: 200, spineOffset: 400 },
      40,
    )
    // spine-local topY = 50 → mile 5; bottomY = 250 → mile 20; shared = 40+local
    expect(span).toEqual({ start: 45, end: 60 })
  })

  it("returns null with no anchors", () => {
    expect(
      visibleSharedSpan([], { boardTop: 0, viewTop: 0, viewHeight: 100 }, 0),
    ).toBeNull()
  })

  it("converts a span to band left/width percentages", () => {
    expect(spanToBandPercent({ start: 10, end: 30 }, 100)).toEqual({
      left: 10,
      width: 20,
    })
    expect(spanToBandPercent({ start: 0, end: 100 }, 100)).toEqual({
      left: 0,
      width: 100,
    })
    expect(spanToBandPercent({ start: -5, end: 110 }, 100)).toEqual({
      left: 0,
      width: 100,
    })
  })

  it("computes scroll that centers a shared mile in the view", () => {
    // local 10 → y 100; boardTop 1000; sticky 60; viewH 200
    // scroll = 1000 + 100 - 60 - 100 = 940
    expect(
      scrollToCenterSharedMile(anchors, {
        sharedMile: 10,
        routeX: 0,
        boardTop: 1000,
        viewHeight: 200,
        stickyInset: 60,
      }),
    ).toBe(940)

    // alt route starts at x=5; shared 15 → local 10
    expect(
      scrollToCenterSharedMile(anchors, {
        sharedMile: 15,
        routeX: 5,
        boardTop: 1000,
        viewHeight: 200,
        stickyInset: 60,
      }),
    ).toBe(940)

    // Same mile on a spine pushed 400px down the board.
    expect(
      scrollToCenterSharedMile(anchors, {
        sharedMile: 15,
        routeX: 5,
        boardTop: 1000,
        viewHeight: 200,
        stickyInset: 60,
        spineOffset: 400,
      }),
    ).toBe(1340)
  })
})
