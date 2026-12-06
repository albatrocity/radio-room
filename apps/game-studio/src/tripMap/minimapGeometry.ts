/**
 * Map the page's visible window onto the focused road's mile scale, using the
 * same `[data-mile]` anchors the roads board measures for rail alignment.
 */

export type MileAnchor = { mile: number; y: number }

export type VisibleWindow = {
  /** Document Y of the board's top edge. */
  boardTop: number
  /** Visible area top (under sticky chrome), in document coordinates. */
  viewTop: number
  /** Visible area height in px. */
  viewHeight: number
  /**
   * Board-relative Y of the focused spine's top. Alternate routes are pushed
   * down to line up with their fork, so anchor Y is not board Y.
   */
  spineOffset?: number
}

/**
 * Local mile at a Y offset within the spine (0 = spine top). Interpolates
 * between sorted anchors; clamps outside them.
 */
export function mileAtY(anchors: readonly MileAnchor[], y: number): number {
  if (anchors.length === 0) return 0
  const sorted = [...anchors].sort((a, b) => a.y - b.y)
  if (y <= sorted[0]!.y) return sorted[0]!.mile
  for (let i = 1; i < sorted.length; i++) {
    const a = sorted[i - 1]!
    const b = sorted[i]!
    if (y <= b.y) {
      const span = b.y - a.y
      const t = span > 0 ? (y - a.y) / span : 0
      return a.mile + t * (b.mile - a.mile)
    }
  }
  return sorted[sorted.length - 1]!.mile
}

/**
 * Spine-local Y for a local mile. Inverse of `mileAtY`.
 */
export function yAtMile(anchors: readonly MileAnchor[], mile: number): number {
  if (anchors.length === 0) return 0
  const sorted = [...anchors].sort((a, b) => a.mile - b.mile)
  if (mile <= sorted[0]!.mile) return sorted[0]!.y
  for (let i = 1; i < sorted.length; i++) {
    const a = sorted[i - 1]!
    const b = sorted[i]!
    if (mile <= b.mile) {
      const span = b.mile - a.mile
      const t = span > 0 ? (mile - a.mile) / span : 0
      return a.y + t * (b.y - a.y)
    }
  }
  return sorted[sorted.length - 1]!.y
}

export type SharedSpan = {
  /** Shared-scale mile at the left of the band. */
  start: number
  /** Shared-scale mile at the right of the band. */
  end: number
}

/**
 * Shared-scale mile span covered by the visible window on the focused route.
 * `routeX` is the focused `TrackRow.x` (0 for main).
 */
export function visibleSharedSpan(
  anchors: readonly MileAnchor[],
  window: VisibleWindow,
  routeX: number,
): SharedSpan | null {
  if (anchors.length === 0) return null
  const spineOffset = window.spineOffset ?? 0
  const topY = window.viewTop - window.boardTop - spineOffset
  const bottomY = topY + window.viewHeight
  const startLocal = mileAtY(anchors, topY)
  const endLocal = mileAtY(anchors, bottomY)
  return {
    start: routeX + Math.min(startLocal, endLocal),
    end: routeX + Math.max(startLocal, endLocal),
  }
}

/**
 * Band left/width as percentages of the shared scale (0–100).
 * When the window covers the whole board, fills the track.
 */
export function spanToBandPercent(
  span: SharedSpan,
  scale: number,
): { left: number; width: number } {
  const safeScale = Math.max(1e-9, scale)
  const left = Math.min(100, Math.max(0, (span.start / safeScale) * 100))
  const right = Math.min(100, Math.max(0, (span.end / safeScale) * 100))
  return { left, width: Math.max(0, right - left) }
}

/**
 * Scroll position that centers `sharedMile` in the visible area.
 * Returns the document Y for `window.scrollTo`.
 */
export function scrollToCenterSharedMile(
  anchors: readonly MileAnchor[],
  opts: {
    sharedMile: number
    routeX: number
    boardTop: number
    viewHeight: number
    /** Sticky chrome height that sits above the visible board area. */
    stickyInset: number
    /** Board-relative Y of the focused spine's top. */
    spineOffset?: number
  },
): number {
  const local = opts.sharedMile - opts.routeX
  const y = yAtMile(anchors, local)
  // Center that spine Y in the visible area under the sticky stack.
  return opts.boardTop + (opts.spineOffset ?? 0) + y - opts.stickyInset - opts.viewHeight / 2
}
