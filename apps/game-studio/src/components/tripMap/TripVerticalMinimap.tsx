import { Box } from "@chakra-ui/react"
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react"
import { MAIN_ROUTE_ID, eventTrigger, type TripMapInput } from "@repo/road-trip-map"
import { routeLabel, trackLayout } from "../../tripMap/branchesDraft"
import {
  scrollToCenterSharedMile,
  spanToBandPercent,
  visibleSharedSpan,
  type MileAnchor,
} from "../../tripMap/minimapGeometry"
import { clusterMinimapStops } from "../../tripMap/minimapClusters"
import { TRIP_FILE_BAR_INSET_PX } from "./TripOutline"
import type { TrackSelection } from "./TripRouteTrack"

const LANE = 26
const PAD = 10

type Props = {
  draft: TripMapInput
  rootRef: RefObject<HTMLElement | null>
  focusedRoute: string
  hiddenLayers: ReadonlySet<string>
  selection: TrackSelection
}

function readSpine(board: HTMLElement): {
  anchors: MileAnchor[]
  routeId: string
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
    const mile = parseFloat(el.getAttribute("data-mile") ?? "")
    if (!Number.isFinite(mile)) return
    const rect = el.getBoundingClientRect()
    anchors.push({ mile, y: rect.top - spineRect.top + rect.height / 2 })
  })
  anchors.sort((a, b) => a.mile - b.mile)
  return { anchors, routeId, spineOffset: spineRect.top - boardRect.top }
}

function stickyInset(root: HTMLElement | null): number {
  const mini = root ? parseFloat(getComputedStyle(root).getPropertyValue("--trip-mini-h")) : 0
  return TRIP_FILE_BAR_INSET_PX + (Number.isFinite(mini) ? mini : 0)
}

/**
 * Comparison beside the horizontal overview: the same shared mile scale drawn
 * top-to-bottom, with one column per route and a band for the visible window.
 */
export function TripVerticalMinimap({
  draft,
  rootRef,
  focusedRoute,
  hiddenLayers,
  selection,
}: Props) {
  const trackRef = useRef<HTMLDivElement>(null)
  const bandRef = useRef<HTMLDivElement>(null)
  const [trackHeight, setTrackHeight] = useState(0)
  const anchorsRef = useRef<MileAnchor[]>([])
  const routeXRef = useRef(0)
  const spineOffsetRef = useRef(0)
  const rafRef = useRef(0)

  const { rows, scale } = useMemo(() => trackLayout(draft), [draft])
  const scaleRef = useRef(scale)
  scaleRef.current = scale
  const width = PAD * 2 + Math.max(1, rows.length) * LANE
  const xPct = (index: number) => ((PAD + index * LANE + LANE / 2) / width) * 100
  const yPct = (shared: number) => (shared / Math.max(scale, 1e-9)) * 100
  const routeOf = (item: { route?: string }) => item.route ?? MAIN_ROUTE_ID
  const laneIndex = new Map(rows.map((row, index) => [row.route, index]))

  const paintBand = useCallback(() => {
    const band = bandRef.current
    const board = rootRef.current?.querySelector<HTMLElement>(".tb-board")
    if (!band || !board) {
      if (band) band.style.opacity = "0"
      return
    }
    const { anchors, routeId, spineOffset } = readSpine(board)
    anchorsRef.current = anchors
    spineOffsetRef.current = spineOffset
    routeXRef.current = rows.find((row) => row.route === routeId)?.x ?? 0
    if (anchors.length === 0) {
      band.style.opacity = "0"
      return
    }
    const inset = stickyInset(rootRef.current)
    const boardRect = board.getBoundingClientRect()
    const span = visibleSharedSpan(
      anchors,
      {
        boardTop: boardRect.top + window.scrollY,
        viewTop: window.scrollY + inset,
        viewHeight: Math.max(1, window.innerHeight - inset),
        spineOffset,
      },
      routeXRef.current,
    )
    band.style.opacity = "1"
    if (!span) {
      band.style.top = "0%"
      band.style.height = "100%"
      return
    }
    const { left, width: bandHeight } = spanToBandPercent(span, scaleRef.current)
    band.style.top = `${left}%`
    band.style.height = `${Math.max(bandHeight, 2)}%`
  }, [rootRef, rows])

  const schedulePaint = useCallback(() => {
    if (rafRef.current) return
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = 0
      paintBand()
    })
  }, [paintBand])

  useLayoutEffect(() => {
    const track = trackRef.current
    if (!track) return
    const measure = () => setTrackHeight(track.clientHeight)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(track)
    return () => observer.disconnect()
  }, [])

  useLayoutEffect(() => {
    paintBand()
  }, [paintBand, draft, focusedRoute, hiddenLayers, selection])

  useEffect(() => {
    const onScroll = () => schedulePaint()
    const onResize = () => paintBand()
    window.addEventListener("scroll", onScroll, { passive: true })
    window.addEventListener("resize", onResize)
    const board = rootRef.current?.querySelector<HTMLElement>(".tb-board")
    const ro = board ? new ResizeObserver(onResize) : null
    if (board && ro) ro.observe(board)
    return () => {
      window.removeEventListener("scroll", onScroll)
      window.removeEventListener("resize", onResize)
      ro?.disconnect()
      if (rafRef.current) window.cancelAnimationFrame(rafRef.current)
    }
  }, [paintBand, rootRef, schedulePaint])

  const scrubTo = (clientY: number) => {
    const track = trackRef.current
    const board = rootRef.current?.querySelector<HTMLElement>(".tb-board")
    if (!track || !board || anchorsRef.current.length === 0) return
    const rect = track.getBoundingClientRect()
    if (rect.height <= 0) return
    const t = Math.min(1, Math.max(0, (clientY - rect.top) / rect.height))
    const inset = stickyInset(rootRef.current)
    const top = scrollToCenterSharedMile(anchorsRef.current, {
      sharedMile: t * scaleRef.current,
      routeX: routeXRef.current,
      boardTop: board.getBoundingClientRect().top + window.scrollY,
      viewHeight: Math.max(1, window.innerHeight - inset),
      stickyInset: inset,
      spineOffset: spineOffsetRef.current,
    })
    window.scrollTo({ top: Math.max(0, top), behavior: "auto" })
  }

  const dots = [
    ...draft.sites
      .filter((site) => !(site.layer && hiddenLayers.has(site.layer)))
      .map((site) => ({
        key: `site:${site.id}`,
        route: routeOf(site),
        mile: site.mile,
        icon: site.icon || "📍",
        name: site.name,
        selected: selection?.kind === "site" && selection.id === site.id,
      })),
    ...(draft.events ?? [])
      .filter(
        (event) =>
          eventTrigger(event) === "mile" &&
          event.mile !== undefined &&
          !(event.layer && hiddenLayers.has(event.layer)),
      )
      .map((event) => ({
        key: `event:${event.id}`,
        route: routeOf(event),
        mile: event.mile!,
        icon: event.icon || "⚠️",
        name: event.name,
        selected: selection?.kind === "event" && selection.id === event.id,
      })),
  ]
  const pxPerMile = trackHeight > 0 ? trackHeight / Math.max(scale, 1e-9) : 0
  const markers = clusterMinimapStops(dots, pxPerMile)

  return (
    <Box
      aria-label="Vertical trip minimap"
      display={{ base: "none", lg: "flex" }}
      flexDirection="column"
      flexShrink={0}
      position="sticky"
      top="calc(60px + var(--trip-mini-h, 0px) + var(--trip-mini-gap, 0px))"
      h="calc(100vh - 76px - var(--trip-mini-h, 0px) - var(--trip-mini-gap, 0px))"
      w={`${width}px`}
      borderWidth="1px"
      borderRadius="md"
      bg="bg"
      py="2"
    >
      <Box
        ref={trackRef}
        position="relative"
        flex="1"
        minH="0"
        mx="1"
        cursor="ns-resize"
        title="Drag to scroll the trip"
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId)
          scrubTo(event.clientY)
        }}
        onPointerMove={(event) => {
          if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
          scrubTo(event.clientY)
        }}
        onPointerUp={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId)
          }
        }}
      >
        <Box
          ref={bandRef}
          position="absolute"
          left="0"
          right="0"
          top="0%"
          h="0%"
          zIndex={0}
          bg="blue.subtle"
          opacity={0}
          borderTopWidth="1px"
          borderBottomWidth="1px"
          borderColor="blue.muted"
          pointerEvents="none"
        />
        <svg
          width="100%"
          height="100%"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          style={{ position: "absolute", inset: 0, zIndex: 1, pointerEvents: "none", overflow: "visible" }}
        >
          {rows.map((row) => {
            const index = laneIndex.get(row.route)
            if (index === undefined || !row.fork) return null
            const parent = laneIndex.get(row.fork.route)
            if (parent === undefined) return null
            const focused = row.route === focusedRoute && focusedRoute !== MAIN_ROUTE_ID
            const stroke = focused
              ? "var(--chakra-colors-blue-solid, #2563eb)"
              : "currentColor"
            const end = row.end
            const target =
              end && "route" in end ? laneIndex.get(end.route) : undefined
            const targetRow = end && "route" in end ? rows.find((r) => r.route === end.route) : undefined
            return (
              <g key={row.route} opacity={focused ? 1 : 0.45}>
                <line
                  x1={xPct(parent)}
                  y1={yPct(row.x)}
                  x2={xPct(index)}
                  y2={yPct(row.x)}
                  stroke={stroke}
                  strokeWidth="1"
                  vectorEffect="non-scaling-stroke"
                />
                {target !== undefined && targetRow && end && "route" in end ? (
                  <line
                    x1={xPct(index)}
                    y1={yPct(row.x + row.length)}
                    x2={xPct(target)}
                    y2={yPct(targetRow.x + end.mile)}
                    stroke={stroke}
                    strokeWidth="1"
                    vectorEffect="non-scaling-stroke"
                  />
                ) : null}
              </g>
            )
          })}
        </svg>

        {rows.map((row, index) => {
          const focused = row.route === focusedRoute && focusedRoute !== MAIN_ROUTE_ID
          return (
            <Box
              key={row.route}
              position="absolute"
              left={`${xPct(index)}%`}
              top={`${yPct(row.x)}%`}
              h={`${Math.max(yPct(row.length), 0.8)}%`}
              w={focused ? "3px" : "1px"}
              zIndex={1}
              transform="translateX(-50%)"
              bg={focused ? "blue.solid" : "fg.muted"}
              borderRadius="full"
              pointerEvents="none"
              title={routeLabel(draft, row.route)}
            />
          )
        })}

        {markers.map((marker) => {
          const index = laneIndex.get(marker.route)
          const row = rows.find((r) => r.route === marker.route)
          if (index === undefined || !row) return null
          const selected = marker.stops.some((stop) => stop.selected)
          const piled = marker.stops.length > 1
          return (
            <Box
              key={marker.key}
              position="absolute"
              left={`${xPct(index)}%`}
              top={`${yPct(row.x + marker.mile)}%`}
              zIndex={1}
              transform="translate(-50%, -50%)"
              fontSize={piled ? "9px" : "10px"}
              fontWeight={piled ? "semibold" : undefined}
              lineHeight="1"
              minW={piled ? "14px" : undefined}
              h={piled ? "14px" : undefined}
              px={piled ? "0.5" : undefined}
              display="flex"
              alignItems="center"
              justifyContent="center"
              bg="bg"
              borderRadius={piled ? "full" : "sm"}
              borderWidth={piled || selected ? "1px" : "0"}
              borderColor={selected ? "blue.solid" : "border"}
              pointerEvents="none"
              title={marker.stops.map((stop) => stop.name).join(", ")}
            >
              {piled ? marker.stops.length : marker.stops[0]!.icon}
            </Box>
          )
        })}
      </Box>
    </Box>
  )
}
