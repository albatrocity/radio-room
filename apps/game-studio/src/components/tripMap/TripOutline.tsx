import { Box, Button, HStack, Text } from "@chakra-ui/react"
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from "react"
import { MAIN_ROUTE_ID, type TripMap, type TripMapInput } from "@repo/road-trip-map"
import { trackLayout } from "../../tripMap/branchesDraft"
import {
  scrollToCenterSharedMile,
  spanToBandPercent,
  visibleSharedSpan,
  type MileAnchor,
} from "../../tripMap/minimapGeometry"
import { OUTLINE_STRIP_HEIGHT_PX } from "../../tripMap/tripOutlineMotion"
import { TripFuelCurve } from "./TripFuelCurve"
import { TripRouteTrack, type TrackSelection } from "./TripRouteTrack"
import type { TripInsertActions } from "./TripInsertPanel"
import type { FuelProjection } from "../../tripMap/tripMapDraft"
import "./tripBoard.css"

/** Matches the sticky file bar inset used by the sidebar. */
export const TRIP_FILE_BAR_INSET_PX = 60
/**
 * Expanded overview + in-flow placeholder height. Stays put when the sticky
 * shell condenses so the board below never shifts.
 */
const OUTLINE_SLOT_HEIGHT = "80vh"
/** Room inside the strip for padding and border, so the scaled track fits. */
const STRIP_TRACK_PX = OUTLINE_STRIP_HEIGHT_PX - 16

/** Scroll-derived presentation. No user toggle — the strip is the sticky overview. */
type OutlineMode = "expanded" | "strip"
/**
 * The compact sticky strip is paused while the vertical minimap is the
 * comparison. The expanded overview stays in the page.
 */
const STICKY_STRIP_ENABLED = false
/** Same as the editor `SimpleGrid` `gap="4"`, so the sidebar clears the mini overview. */
const MINI_SIDEBAR_GAP = "var(--chakra-spacing-4, 1rem)"

function applyMiniOffset(root: HTMLElement | null, heightPx: number) {
  if (!root) return
  if (heightPx <= 0) {
    root.style.setProperty("--trip-mini-h", "0px")
    root.style.setProperty("--trip-mini-gap", "0px")
    return
  }
  root.style.setProperty("--trip-mini-h", `${heightPx}px`)
  root.style.setProperty("--trip-mini-gap", MINI_SIDEBAR_GAP)
}

const MIN_ZOOM = 1
const MAX_ZOOM = 8
const ZOOM_LEVELS = [1, 1.5, 2, 3, 4, 6, 8]

function nextZoomLevel(current: number, direction: 1 | -1): number {
  if (direction > 0) return ZOOM_LEVELS.find((level) => level > current + 0.001) ?? MAX_ZOOM
  for (let i = ZOOM_LEVELS.length - 1; i >= 0; i--) {
    const level = ZOOM_LEVELS[i]!
    if (level < current - 0.001) return level
  }
  return MIN_ZOOM
}

function readAnchors(board: HTMLElement): {
  anchors: MileAnchor[]
  routeId: string
  /** Board-relative Y of the focused spine. Alternate lanes are offset to their fork. */
  spineOffset: number
} {
  const lane =
    board.querySelector<HTMLElement>('[data-road-lane][data-focused="true"]') ??
    board.querySelector<HTMLElement>(`[data-road-lane="${MAIN_ROUTE_ID}"]`)
  if (!lane) return { anchors: [], routeId: MAIN_ROUTE_ID, spineOffset: 0 }
  const routeId = lane.getAttribute("data-road-lane") ?? MAIN_ROUTE_ID
  const spine =
    lane.querySelector<HTMLElement>(`[data-road-spine="${routeId}"]`) ??
    board.querySelector<HTMLElement>(`[data-road-spine="${routeId}"]`)
  if (!spine) return { anchors: [], routeId, spineOffset: 0 }
  const boardRect = board.getBoundingClientRect()
  const spineRect = spine.getBoundingClientRect()
  const anchors: MileAnchor[] = []
  spine.querySelectorAll<HTMLElement>("[data-mile]").forEach((el) => {
    const m = parseFloat(el.getAttribute("data-mile") ?? "")
    if (!Number.isFinite(m)) return
    const r = el.getBoundingClientRect()
    anchors.push({ mile: m, y: r.top - spineRect.top + r.height / 2 })
  })
  anchors.sort((a, b) => a.mile - b.mile)
  return { anchors, routeId, spineOffset: spineRect.top - boardRect.top }
}

type Props = {
  draft: TripMapInput
  resolved: TripMap | null
  selection: TrackSelection
  hiddenLayers: ReadonlySet<string>
  /** Editor root that contains `.tb-board`. */
  rootRef: RefObject<HTMLElement | null>
  fuel: FuelProjection | null
  routeMiles: number
  onSelect: (selection: TrackSelection) => void
  onMoveSite: (siteId: string, mile: number) => void
  onMoveEvent: (eventId: string, mile: number) => void
  onMoveFork: (routeId: string, mile: number) => void
  onMoveEnd: (routeId: string, mile: number) => void
  insertActions?: TripInsertActions
  /** Route whose lane is expanded on the roads board. */
  focusedRoute: string
}

/**
 * The trip outline: full timeline (zoom, drag pins, gas curve) in a tall
 * in-flow slot. The same component can pin a short sticky strip once the roads
 * board reaches it (`STICKY_STRIP_ENABLED`); that strip is off for now.
 */
export function TripOutline({
  draft,
  resolved,
  selection,
  hiddenLayers,
  rootRef,
  fuel,
  routeMiles,
  onSelect,
  onMoveSite,
  onMoveEvent,
  onMoveFork,
  onMoveEnd,
  insertActions,
  focusedRoute,
}: Props) {
  const shellRef = useRef<HTMLDivElement>(null)
  const bandRef = useRef<HTMLDivElement>(null)
  const scrollerRef = useRef<HTMLDivElement>(null)
  const scaleInnerRef = useRef<HTMLDivElement>(null)
  const anchorsRef = useRef<MileAnchor[]>([])
  const routeXRef = useRef(0)
  const spineOffsetRef = useRef(0)
  const scaleRef = useRef(1)
  const miniHeightRef = useRef(0)
  const boardTallRef = useRef(false)
  const zoomRef = useRef(MIN_ZOOM)
  const savedZoomRef = useRef(MIN_ZOOM)
  const pendingScroll = useRef<{ ratio: number; viewportX: number } | null>(null)
  const rafRef = useRef(0)

  const [boardTall, setBoardTall] = useState(false)
  /** True once the roads board top has scrolled up to the overview. */
  const [boardAtOverview, setBoardAtOverview] = useState(false)
  const boardAtOverviewRef = useRef(false)
  const [zoom, setZoom] = useState(MIN_ZOOM)
  /** Unscaled track stack height; clip + transform animate from this. */
  const [trackNaturalH, setTrackNaturalH] = useState(0)
  /** Viewport box while the strip is `position: fixed`. */
  const [fixedBox, setFixedBox] = useState<{ left: number; width: number } | null>(null)

  // Mode is a pure function of scroll: expanded stays in flow; once the roads
  // board reaches the overview, pin a short strip. A machine would only name
  // this same derivation — there is no user-driven mode to transition.
  const mode: OutlineMode =
    STICKY_STRIP_ENABLED && boardTall && boardAtOverview ? "strip" : "expanded"
  const strip = mode === "strip"
  const modeRef = useRef<OutlineMode>("expanded")
  modeRef.current = mode
  const visualScale =
    strip && trackNaturalH > 0 ? Math.min(1, STRIP_TRACK_PX / trackNaturalH) : 1
  const { rows, scale } = useMemo(() => trackLayout(draft), [draft])
  scaleRef.current = scale
  zoomRef.current = zoom

  const queueZoom = useCallback((next: number, ratio: number, viewportX: number) => {
    const clamped = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next))
    if (clamped === zoomRef.current) return
    pendingScroll.current = { ratio, viewportX }
    zoomRef.current = clamped
    setZoom(clamped)
  }, [])

  const queueZoomRef = useRef(queueZoom)
  queueZoomRef.current = queueZoom

  useLayoutEffect(() => {
    const pending = pendingScroll.current
    const scroller = scrollerRef.current
    if (!pending || !scroller) return
    pendingScroll.current = null
    scroller.scrollLeft = pending.ratio * scroller.scrollWidth - pending.viewportX
  }, [zoom])

  // Force fit on the strip; restore the author's zoom when expanded again.
  useLayoutEffect(() => {
    if (strip) {
      if (zoomRef.current !== MIN_ZOOM) {
        savedZoomRef.current = zoomRef.current
        zoomRef.current = MIN_ZOOM
        setZoom(MIN_ZOOM)
      }
      const scroller = scrollerRef.current
      if (scroller) scroller.scrollLeft = 0
    } else if (savedZoomRef.current !== zoomRef.current) {
      const restore = savedZoomRef.current
      zoomRef.current = restore
      setZoom(restore)
    }
  }, [strip])

  // Track natural height for the strip scale; while stripped, keep
  // --trip-mini-h in sync with the live fixed shell (sidebar sticky offset).
  useLayoutEffect(() => {
    const shell = shellRef.current
    const inner = scaleInnerRef.current
    if (!shell) return

    const measure = () => {
      if (inner) {
        const trackH = inner.offsetHeight
        if (trackH > 0) setTrackNaturalH((prev) => (prev === trackH ? prev : trackH))
      }
      if (modeRef.current !== "strip") return
      const h = shell.offsetHeight
      if (h <= 0) return
      miniHeightRef.current = h
      applyMiniOffset(rootRef.current, h)
    }

    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(shell)
    if (inner) ro.observe(inner)

    return () => ro.disconnect()
  }, [strip, draft, zoom, selection, hiddenLayers, rootRef])

  // While stripped: fix the overview and offset the sidebar. Placeholder stays.
  useLayoutEffect(() => {
    const shell = shellRef.current
    if (!shell) return

    if (!strip) {
      setFixedBox(null)
      miniHeightRef.current = 0
      applyMiniOffset(rootRef.current, 0)
      return
    }

    const slot = shell.parentElement
    const place = () => {
      if (!slot) return
      const r = slot.getBoundingClientRect()
      setFixedBox({ left: r.left, width: r.width })
    }
    place()

    const h = shell.offsetHeight
    miniHeightRef.current = h
    applyMiniOffset(rootRef.current, h)

    window.addEventListener("resize", place)
    return () => window.removeEventListener("resize", place)
  }, [strip, rootRef, trackNaturalH])

  useEffect(() => {
    const el = scrollerRef.current
    if (!el || strip) return
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return
      event.preventDefault()
      const viewportX = event.clientX - el.getBoundingClientRect().left
      const ratio = el.scrollWidth > 0 ? (el.scrollLeft + viewportX) / el.scrollWidth : 0
      const factor = event.deltaY < 0 ? 1.1 : 1 / 1.1
      queueZoomRef.current(zoomRef.current * factor, ratio, viewportX)
    }
    el.addEventListener("wheel", onWheel, { passive: false })
    return () => el.removeEventListener("wheel", onWheel)
  }, [strip])

  // Switch to the strip once the roads board reaches the overview under the
  // file bar. Until then the overview scrolls away in normal document flow.
  useEffect(() => {
    const updateBoardAtOverview = () => {
      const board = rootRef.current?.querySelector<HTMLElement>(".tb-board")
      if (!board || !boardTallRef.current) {
        if (boardAtOverviewRef.current) {
          boardAtOverviewRef.current = false
          setBoardAtOverview(false)
        }
        return
      }
      const boardTop = board.getBoundingClientRect().top
      // Hysteresis avoids flicker at the boundary.
      const condenseBelow = TRIP_FILE_BAR_INSET_PX + 120
      const expandAbove = condenseBelow + 48
      const next = boardAtOverviewRef.current
        ? boardTop <= expandAbove
        : boardTop <= condenseBelow
      if (next !== boardAtOverviewRef.current) {
        boardAtOverviewRef.current = next
        setBoardAtOverview(next)
      }
    }
    updateBoardAtOverview()
    window.addEventListener("scroll", updateBoardAtOverview, { passive: true })
    window.addEventListener("resize", updateBoardAtOverview)
    return () => {
      window.removeEventListener("scroll", updateBoardAtOverview)
      window.removeEventListener("resize", updateBoardAtOverview)
    }
  }, [rootRef, boardTall])

  const paintBand = useCallback(() => {
    const band = bandRef.current
    const board = rootRef.current?.querySelector<HTMLElement>(".tb-board")
    if (!band || !board || !boardTallRef.current || modeRef.current !== "strip") {
      if (band) {
        band.style.opacity = "0"
      }
      return
    }
    band.style.opacity = "1"

    const stickyInset = TRIP_FILE_BAR_INSET_PX + miniHeightRef.current
    const boardRect = board.getBoundingClientRect()
    const boardTop = boardRect.top + window.scrollY
    const viewTop = window.scrollY + stickyInset
    const viewHeight = Math.max(1, window.innerHeight - stickyInset)

    const span = visibleSharedSpan(
      anchorsRef.current,
      { boardTop, viewTop, viewHeight, spineOffset: spineOffsetRef.current },
      routeXRef.current,
    )
    if (!span) {
      band.style.left = "0%"
      band.style.width = "100%"
      return
    }
    const { left, width } = spanToBandPercent(span, scaleRef.current)
    band.style.left = `${left}%`
    band.style.width = `${Math.max(width, 1.5)}%`
  }, [rootRef])

  const refreshAnchors = useCallback(() => {
    const board = rootRef.current?.querySelector<HTMLElement>(".tb-board")
    if (!board) {
      if (boardTallRef.current) {
        boardTallRef.current = false
        setBoardTall(false)
      }
      return
    }
    const { anchors, routeId, spineOffset } = readAnchors(board)
    anchorsRef.current = anchors
    spineOffsetRef.current = spineOffset
    const row = rows.find((r) => r.route === routeId)
    routeXRef.current = row?.x ?? 0

    const stickyInset = TRIP_FILE_BAR_INSET_PX + (strip ? miniHeightRef.current : 0)
    const viewHeight = Math.max(1, window.innerHeight - stickyInset)
    const tall = board.getBoundingClientRect().height > viewHeight + 8
    if (tall !== boardTallRef.current) {
      boardTallRef.current = tall
      setBoardTall(tall)
    }

    if (modeRef.current === "strip" && shellRef.current) {
      const h = shellRef.current.offsetHeight
      miniHeightRef.current = h
      applyMiniOffset(rootRef.current, h)
    }
    paintBand()
  }, [strip, paintBand, rootRef, rows])

  const schedulePaint = useCallback(() => {
    if (rafRef.current) return
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = 0
      paintBand()
    })
  }, [paintBand])

  useLayoutEffect(() => {
    refreshAnchors()
  }, [refreshAnchors, draft.sites.length, draft.events?.length, selection, strip])

  useEffect(() => {
    const board = rootRef.current?.querySelector<HTMLElement>(".tb-board")
    const onScroll = () => schedulePaint()
    const onResize = () => refreshAnchors()
    window.addEventListener("scroll", onScroll, { passive: true })
    window.addEventListener("resize", onResize)
    const ro = board ? new ResizeObserver(onResize) : null
    if (board && ro) ro.observe(board)
    const shell = shellRef.current
    const shellRo = shell ? new ResizeObserver(onResize) : null
    if (shell && shellRo) shellRo.observe(shell)
    return () => {
      window.removeEventListener("scroll", onScroll)
      window.removeEventListener("resize", onResize)
      ro?.disconnect()
      shellRo?.disconnect()
      if (rafRef.current) window.cancelAnimationFrame(rafRef.current)
    }
  }, [refreshAnchors, rootRef, schedulePaint, strip])

  useEffect(() => {
    return () => {
      applyMiniOffset(rootRef.current, 0)
    }
  }, [rootRef])

  const scrubTo = useCallback(
    (sharedMile: number) => {
      const board = rootRef.current?.querySelector<HTMLElement>(".tb-board")
      if (!board || anchorsRef.current.length === 0) return
      const stickyInset = TRIP_FILE_BAR_INSET_PX + miniHeightRef.current
      const viewHeight = Math.max(1, window.innerHeight - stickyInset)
      const boardTop = board.getBoundingClientRect().top + window.scrollY
      const y = scrollToCenterSharedMile(anchorsRef.current, {
        sharedMile,
        routeX: routeXRef.current,
        boardTop,
        viewHeight,
        stickyInset,
        spineOffset: spineOffsetRef.current,
      })
      window.scrollTo({ top: Math.max(0, y), behavior: "auto" })
    },
    [rootRef],
  )

  const zoomAroundCenter = (next: number) => {
    const el = scrollerRef.current
    const ratio =
      el && el.scrollWidth > 0 ? (el.scrollLeft + el.clientWidth / 2) / el.scrollWidth : 0
    queueZoom(next, ratio, el ? el.clientWidth / 2 : 0)
  }

  return (
    <>
      {/*
        Full-size placeholder stays in document flow forever. Expanded overview
        scrolls with the page; only the strip is `position: fixed`.
      */}
      <Box h={OUTLINE_SLOT_HEIGHT}>
      <Box
        ref={shellRef}
        position={strip ? "fixed" : "relative"}
        top={strip ? `${TRIP_FILE_BAR_INSET_PX}px` : undefined}
        zIndex="sticky"
        bg="bg"
        borderWidth="1px"
        borderRadius="md"
        px={strip ? "2" : "3"}
        py={strip ? "1.5" : "3"}
        boxShadow={strip ? "sm" : undefined}
        aria-label={strip ? "Trip overview" : undefined}
        data-condensed={strip ? "true" : "false"}
        display="flex"
        flexDirection="column"
        overflow={strip ? "hidden" : undefined}
        style={
          {
            height: strip ? `${OUTLINE_STRIP_HEIGHT_PX}px` : OUTLINE_SLOT_HEIGHT,
            ["--trip-strip-scale"]: String(visualScale || 1),
            ...(strip && fixedBox
              ? { left: `${fixedBox.left}px`, width: `${fixedBox.width}px` }
              : null),
          } as CSSProperties
        }
      >
        <Box
          overflow="hidden"
          flexShrink={0}
          maxH={strip ? "0" : "40px"}
          opacity={strip ? 0 : 1}
          mb={strip ? "0" : "2"}
          aria-hidden={strip}
        >
          <HStack gap="1" justify="flex-end">
            <Text fontSize="xs" color="fg.muted">
              Zoom
            </Text>
            <Button
              size="xs"
              variant="outline"
              aria-label="Zoom out"
              disabled={zoom <= MIN_ZOOM || strip}
              onClick={() => zoomAroundCenter(nextZoomLevel(zoom, -1))}
            >
              −
            </Button>
            <Text fontSize="xs" minW="9" textAlign="center" fontVariantNumeric="tabular-nums">
              {Math.round(zoom * 100)}%
            </Text>
            <Button
              size="xs"
              variant="outline"
              aria-label="Zoom in"
              disabled={zoom >= MAX_ZOOM || strip}
              onClick={() => zoomAroundCenter(nextZoomLevel(zoom, 1))}
            >
              +
            </Button>
            <Button
              size="xs"
              variant="ghost"
              disabled={zoom === MIN_ZOOM || strip}
              onClick={() => zoomAroundCenter(MIN_ZOOM)}
            >
              Fit
            </Button>
          </HStack>
        </Box>

        <Box
          position="relative"
          flex={strip ? undefined : "1"}
          minH={strip ? undefined : "0"}
          display="flex"
          flexDirection="column"
          justifyContent={strip ? undefined : "center"}
        >
          <Box
            ref={bandRef}
            position="absolute"
            top="0"
            bottom="0"
            left="0%"
            width="100%"
            bg="blue.subtle"
            opacity={0}
            borderRadius="sm"
            borderWidth="1px"
            borderColor="blue.muted"
            pointerEvents="none"
            zIndex={0}
          />
          <Box
            ref={scrollerRef}
            overflowX={strip ? "hidden" : "auto"}
            position="relative"
            zIndex={1}
          >
            <Box w={strip ? "100%" : `${zoom * 100}%`}>
              {/*
                Condense with a GPU transform instead of re-laying out every pin.
                Clip height tracks the scaled size; track props stay stable so
                memo(TripRouteTrack) skips the large pin tree on stick/unstick.
              */}
              <Box
                overflow="hidden"
                style={{
                  height:
                    trackNaturalH > 0 ? `${trackNaturalH * visualScale}px` : undefined,
                }}
              >
                <Box
                  ref={scaleInnerRef}
                  style={{
                    transform:
                      visualScale === 1 ? undefined : `scale(${visualScale})`,
                    transformOrigin: "top left",
                    width:
                      visualScale === 1 ? undefined : `${100 / visualScale}%`,
                  }}
                >
                  <TripRouteTrack
                    draft={draft}
                    resolved={resolved}
                    selection={selection}
                    hiddenLayers={hiddenLayers}
                    onSelect={onSelect}
                    onMoveSite={onMoveSite}
                    onMoveEvent={onMoveEvent}
                    onMoveFork={onMoveFork}
                    onMoveEnd={onMoveEnd}
                    insertActions={insertActions}
                    onScrubSharedMile={scrubTo}
                    focusedRoute={focusedRoute}
                  />
                </Box>
              </Box>
              <Box
                overflow="hidden"
                maxH={strip || !fuel ? "0" : "120px"}
                opacity={strip || !fuel ? 0 : 1}
                aria-hidden={strip || !fuel}
              >
                {fuel ? <TripFuelCurve fuel={fuel} routeMiles={routeMiles} /> : null}
              </Box>
            </Box>
          </Box>
        </Box>
      </Box>
      </Box>
    </>
  )
}
