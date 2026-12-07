import { Box, Button, HStack, Text } from "@chakra-ui/react"
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react"
import type { TripMap, TripMapInput } from "@repo/road-trip-map"
import { trackLayout } from "../../tripMap/branchesDraft"
import {
  readFocusedSpineAnchors,
  scrollToCenterSharedMile,
  type MileAnchor,
} from "../../tripMap/minimapGeometry"
import { TripFuelCurve } from "./TripFuelCurve"
import { TripRouteTrack, type TrackSelection } from "./TripRouteTrack"
import type { TripInsertActions } from "./TripInsertPanel"
import type { FuelProjection } from "../../tripMap/tripMapDraft"
import "./tripBoard.css"

/** Matches the sticky file bar inset used by the sidebar. */
export const TRIP_FILE_BAR_INSET_PX = 60

/** Expanded overview + in-flow slot height. */
const OUTLINE_SLOT_HEIGHT = "80vh"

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
 * in-flow slot. The vertical minimap is the sticky comparison beside the board.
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
  const scrollerRef = useRef<HTMLDivElement>(null)
  const anchorsRef = useRef<MileAnchor[]>([])
  const routeXRef = useRef(0)
  const spineOffsetRef = useRef(0)
  const zoomRef = useRef(MIN_ZOOM)
  const pendingScroll = useRef<{ ratio: number; viewportX: number } | null>(null)

  const [zoom, setZoom] = useState(MIN_ZOOM)
  const { rows } = useMemo(() => trackLayout(draft), [draft])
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

  useEffect(() => {
    const el = scrollerRef.current
    if (!el) return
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
  }, [])

  const refreshAnchors = useCallback(() => {
    const board = rootRef.current?.querySelector<HTMLElement>(".tb-board")
    if (!board) {
      anchorsRef.current = []
      return
    }
    const { anchors, routeId, spineOffset } = readFocusedSpineAnchors(board)
    anchorsRef.current = anchors
    spineOffsetRef.current = spineOffset
    const row = rows.find((r) => r.route === routeId)
    routeXRef.current = row?.x ?? 0
  }, [rootRef, rows])

  useLayoutEffect(() => {
    refreshAnchors()
  }, [refreshAnchors, draft.sites.length, draft.events?.length, selection, focusedRoute])

  useEffect(() => {
    const board = rootRef.current?.querySelector<HTMLElement>(".tb-board")
    const onResize = () => refreshAnchors()
    window.addEventListener("resize", onResize)
    const ro = board ? new ResizeObserver(onResize) : null
    if (board && ro) ro.observe(board)
    return () => {
      window.removeEventListener("resize", onResize)
      ro?.disconnect()
    }
  }, [refreshAnchors, rootRef])

  const scrubTo = useCallback(
    (sharedMile: number) => {
      const board = rootRef.current?.querySelector<HTMLElement>(".tb-board")
      if (!board || anchorsRef.current.length === 0) return
      const viewHeight = Math.max(1, window.innerHeight - TRIP_FILE_BAR_INSET_PX)
      const boardTop = board.getBoundingClientRect().top + window.scrollY
      const y = scrollToCenterSharedMile(anchorsRef.current, {
        sharedMile,
        routeX: routeXRef.current,
        boardTop,
        viewHeight,
        stickyInset: TRIP_FILE_BAR_INSET_PX,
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
    <Box h={OUTLINE_SLOT_HEIGHT}>
      <Box
        borderWidth="1px"
        borderRadius="md"
        px="3"
        py="3"
        bg="bg"
        display="flex"
        flexDirection="column"
        style={{ height: OUTLINE_SLOT_HEIGHT }}
      >
        <HStack gap="1" justify="flex-end" mb="2">
          <Text fontSize="xs" color="fg.muted">
            Zoom
          </Text>
          <Button
            size="xs"
            variant="outline"
            aria-label="Zoom out"
            disabled={zoom <= MIN_ZOOM}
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
            disabled={zoom >= MAX_ZOOM}
            onClick={() => zoomAroundCenter(nextZoomLevel(zoom, 1))}
          >
            +
          </Button>
          <Button
            size="xs"
            variant="ghost"
            disabled={zoom === MIN_ZOOM}
            onClick={() => zoomAroundCenter(MIN_ZOOM)}
          >
            Fit
          </Button>
        </HStack>

        <Box position="relative" flex="1" minH="0" display="flex" flexDirection="column" justifyContent="center">
          <Box ref={scrollerRef} overflowX="auto" position="relative" zIndex={1}>
            <Box w={`${zoom * 100}%`}>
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
              {fuel ? (
                <Box overflow="hidden" maxH="120px">
                  <TripFuelCurve fuel={fuel} routeMiles={routeMiles} />
                </Box>
              ) : null}
            </Box>
          </Box>
        </Box>
      </Box>
    </Box>
  )
}
