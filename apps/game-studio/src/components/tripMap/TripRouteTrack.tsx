import { Box, Button, HStack, Popover, Portal, Text, Tooltip } from "@chakra-ui/react"
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { LuCornerRightUp } from "react-icons/lu"
import {
  MAIN_ROUTE_ID,
  eventTrigger,
  isDestination,
  revealMileAtBaseSpeed,
  type TripMap,
  type TripMapInput,
} from "@repo/road-trip-map"
import { routeLabel, trackLayout, type TrackRow } from "../../tripMap/branchesDraft"
import { gapInsertInfo } from "../../tripMap/tripBoardModel"
import { TripInsertPanel, type TripInsertActions } from "./TripInsertPanel"

export type TrackSelection =
  | { kind: "site"; id: string }
  | { kind: "event"; id: string }
  | { kind: "route"; id: string }
  | { kind: "layer"; id: string }
  | { kind: "map"; id: string }
  | { kind: "key"; id: string }
  | null

type Props = {
  draft: TripMapInput
  /** Resolved map for reveal ticks; null while the draft doesn't parse. */
  resolved: TripMap | null
  selection: TrackSelection
  hiddenLayers?: ReadonlySet<string>
  onSelect: (selection: TrackSelection) => void
  /** Miles are local to the pin's own route. */
  onMoveSite: (siteId: string, mile: number) => void
  onMoveEvent: (eventId: string, mile: number) => void
  /** Fork mile on the parent route, rejoin mile on the target route. */
  onMoveFork: (routeId: string, mile: number) => void
  onMoveEnd: (routeId: string, mile: number) => void
  /** Click on an empty stretch of a route line: mile is local to that route. */
  /** Clicking a road opens the same insert panel as the board's gap "+ Insert" (with Branch). */
  insertActions?: TripInsertActions
}

const ROW_HEIGHT = 84
const LINE_Y = 34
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

/**
 * Scrolls the route track and the gas curve together. Zoom widens them past
 * the pane so pins that share a mile can be dragged apart.
 */
export function TripTimelineFrame({ children }: { children: ReactNode }) {
  const scrollerRef = useRef<HTMLDivElement>(null)
  const zoomRef = useRef(MIN_ZOOM)
  const pendingScroll = useRef<{ ratio: number; viewportX: number } | null>(null)
  const [zoom, setZoom] = useState(MIN_ZOOM)

  const queueZoom = (next: number, ratio: number, viewportX: number) => {
    const clamped = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next))
    if (clamped === zoomRef.current) return
    pendingScroll.current = { ratio, viewportX }
    zoomRef.current = clamped
    setZoom(clamped)
  }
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

  const zoomAroundCenter = (next: number) => {
    const el = scrollerRef.current
    const ratio =
      el && el.scrollWidth > 0 ? (el.scrollLeft + el.clientWidth / 2) / el.scrollWidth : 0
    queueZoom(next, ratio, el ? el.clientWidth / 2 : 0)
  }

  return (
    <Box>
      <HStack gap="1" mb="2" justify="flex-end">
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
      <Box ref={scrollerRef} overflowX="auto">
        <Box w={`${zoom * 100}%`}>{children}</Box>
      </Box>
    </Box>
  )
}

type Band = { key: string; row: TrackRow; layer?: string; top: number }

type Pin = {
  key: string
  select: TrackSelection
  icon: string
  /** Site name, shown on hover. */
  name?: string
  mile: number
  label: string
  below: boolean
  draggable: boolean
  marked?: boolean
  onMove: (mile: number) => void
}

/**
 * The trip on one mile scale (ADR 0222): the main road, each alternate route
 * as its own row starting at its fork, and each layer's stops as a thin
 * sub-row under their route. Site pins sit above a line, mile events below;
 * forks and rejoins drag along their road.
 */
export function TripRouteTrack({
  draft,
  resolved,
  selection,
  hiddenLayers,
  onSelect,
  onMoveSite,
  onMoveEvent,
  onMoveFork,
  onMoveEnd,
  insertActions,
}: Props) {
  const trackRef = useRef<HTMLDivElement>(null)
  const [pinDrag, setPinDrag] = useState<{
    key: string
    startX: number
    startY: number
    mile: number
    moved: boolean
  } | null>(null)
  const [handleDrag, setHandleDrag] = useState<{
    key: string
    startX: number
    startY: number
    x: number
    moved: boolean
  } | null>(null)
  const { rows, scale } = useMemo(() => trackLayout(draft), [draft])
  const events = (draft.events ?? []).filter(
    (event) => eventTrigger(event) === "mile" && event.mile !== undefined,
  )

  const routeOf = (item: { route?: string }) => item.route ?? MAIN_ROUTE_ID
  const bands: Band[] = []
  for (const row of rows) {
    bands.push({ key: row.route, row, top: bands.length * ROW_HEIGHT })
    const layers = (draft.layers ?? []).filter(
      (layer) =>
        draft.sites.some((s) => s.layer === layer.id && routeOf(s) === row.route) ||
        events.some((e) => e.layer === layer.id && routeOf(e) === row.route),
    )
    for (const layer of layers) {
      bands.push({
        key: `${row.route}:${layer.id}`,
        row,
        layer: layer.id,
        top: bands.length * ROW_HEIGHT,
      })
    }
  }
  const bandOf = (route: string, layer?: string) =>
    bands.find((b) => b.row.route === route && b.layer === (layer ?? undefined))
  const height = bands.length * ROW_HEIGHT

  const pct = (shared: number) => Math.min(100, Math.max(0, (shared / scale) * 100))
  const [insertMenu, setInsertMenu] = useState<{
    routeId: string
    /** Set when the click was on a layer's band: new stops join that layer. */
    layer?: string
    mile: number
    x: number
    y: number
  } | null>(null)

  const insertLayer = insertMenu?.layer
    ? draft.layers?.find((l) => l.id === insertMenu.layer)
    : undefined
  const insertInfo = insertMenu
    ? gapInsertInfo(draft, insertMenu.routeId, insertMenu.mile, insertMenu.mile)
    : null

  const sharedAt = (clientX: number) => {
    const rect = trackRef.current?.getBoundingClientRect()
    if (!rect || rect.width === 0) return 0
    return ((clientX - rect.left) / rect.width) * scale
  }
  const isSelected = (select: TrackSelection) =>
    selection !== null &&
    select !== null &&
    selection.kind === select.kind &&
    selection.id === select.id

  const pinsFor = (band: Band): Pin[] => {
    if (band.layer && hiddenLayers?.has(band.layer)) return []
    const route = band.row.route
    const sites = draft.sites
      .filter((site) => routeOf(site) === route && (site.layer ?? undefined) === band.layer)
      .map(
        (site): Pin => ({
          key: `site:${site.id}`,
          select: { kind: "site", id: site.id },
          icon: site.icon || "📍",
          name: site.name,
          mile: site.mile,
          label: site.mile.toFixed(1),
          below: false,
          draggable: !isDestination(site),
          marked: site.mandatory === true || isDestination(site),
          onMove: (mile) => onMoveSite(site.id, mile),
        }),
      )
    const pins = events
      .filter((event) => routeOf(event) === route && (event.layer ?? undefined) === band.layer)
      .map(
        (event): Pin => ({
          key: `event:${event.id}`,
          select: { kind: "event", id: event.id },
          icon: event.icon || "⚠️",
          mile: event.mile!,
          label: event.mile!.toFixed(1),
          below: true,
          draggable: true,
          onMove: (mile) => onMoveEvent(event.id, mile),
        }),
      )
    return [...sites, ...pins]
  }

  const handle = (
    key: string,
    children: ReactNode,
    x: number,
    y: number,
    title: string,
    select: TrackSelection,
    onCommitX?: (sharedX: number) => void,
  ) => {
    const active = handleDrag?.key === key ? handleDrag : null
    const displayX = active ? active.x : x
    return (
      <Box
        key={key}
        position="absolute"
        top={`${y}px`}
        left={`${pct(displayX)}%`}
        transform="translate(-50%, -50%)"
        cursor={active?.moved ? "grabbing" : onCommitX ? "grab" : "pointer"}
        userSelect="none"
        touchAction="none"
        title={title}
        zIndex={active ? 4 : 2}
        fontSize="sm"
        lineHeight="1"
        px="1"
        borderRadius="sm"
        bg="bg"
        borderWidth={isSelected(select) ? "2px" : "1px"}
        borderColor={isSelected(select) ? "blue.solid" : "border.emphasized"}
        onPointerDown={(e) => {
          if (!onCommitX) {
            onSelect(select)
            return
          }
          e.currentTarget.setPointerCapture(e.pointerId)
          setHandleDrag({
            key,
            startX: e.clientX,
            startY: e.clientY,
            x,
            moved: false,
          })
        }}
        onPointerMove={(e) => {
          if (handleDrag?.key !== key) return
          const moved =
            handleDrag.moved ||
            Math.hypot(e.clientX - handleDrag.startX, e.clientY - handleDrag.startY) >= 4
          if (!moved) return
          const nextX = Math.min(scale, Math.max(0, sharedAt(e.clientX)))
          setHandleDrag({ ...handleDrag, moved: true, x: nextX })
        }}
        onPointerUp={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId)
          }
          if (handleDrag?.key === key) {
            if (handleDrag.moved && onCommitX) {
              onCommitX(handleDrag.x)
            } else {
              onSelect(select)
            }
            setHandleDrag(null)
          }
        }}
        onPointerCancel={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId)
          }
          if (handleDrag?.key === key) setHandleDrag(null)
        }}
      >
        {children}
      </Box>
    )
  }

  return (
    <Box>
      <Box ref={trackRef} position="relative" h={`${height}px`} mx="4">
        <svg
          width="100%"
          height={height}
          viewBox={`0 0 100 ${height}`}
          preserveAspectRatio="none"
          style={{ position: "absolute", inset: 0, pointerEvents: "none", overflow: "visible" }}
        >
          {rows.map((row) => {
            const band = bandOf(row.route)!
            const y = band.top + LINE_Y
            const lines: ReactNode[] = []
            if (row.fork) {
              const parent = bandOf(row.fork.route)
              if (parent) {
                lines.push(
                  <line
                    key={`${row.route}-fork`}
                    x1={pct(row.x)}
                    y1={parent.top + LINE_Y}
                    x2={pct(row.x)}
                    y2={y}
                    stroke="currentColor"
                    strokeDasharray="3 3"
                    vectorEffect="non-scaling-stroke"
                  />,
                )
              }
            }
            const end = row.end
            if (end && "route" in end) {
              const target = bandOf(end.route)
              const targetRow = rows.find((r) => r.route === end.route)
              if (target && targetRow) {
                lines.push(
                  <line
                    key={`${row.route}-end`}
                    x1={pct(row.x + row.length)}
                    y1={y}
                    x2={pct(targetRow.x + end.mile)}
                    y2={target.top + LINE_Y}
                    stroke="currentColor"
                    strokeDasharray="3 3"
                    vectorEffect="non-scaling-stroke"
                  />,
                )
              }
            }
            return (
              <g key={row.route} opacity={0.5}>
                {lines}
              </g>
            )
          })}
        </svg>

        {bands.map((band) => {
          const layer = band.layer ? draft.layers?.find((l) => l.id === band.layer) : undefined
          const select: TrackSelection = layer
            ? { kind: "layer", id: layer.id }
            : band.row.route === MAIN_ROUTE_ID
              ? null
              : { kind: "route", id: band.row.route }
          const isHiddenLayer = Boolean(layer && hiddenLayers?.has(layer.id))
          return (
            <Box key={`line-${band.key}`} opacity={isHiddenLayer ? 0.5 : 1}>
              <Box
                position="absolute"
                top={`${band.top + LINE_Y - 10}px`}
                left={`${pct(band.row.x)}%`}
                width={`${pct(band.row.length)}%`}
                h="20px"
                cursor={insertActions ? "copy" : undefined}
                title={
                  insertActions
                    ? layer
                      ? `Click to add a site or event to ${layer.name} here`
                      : "Click to add a site, event, or branch here"
                    : undefined
                }
                zIndex={1}
                onClick={(e) => {
                  if (!insertActions) return
                  const shared = sharedAt(e.clientX)
                  const local = Math.min(band.row.length, Math.max(0, shared - band.row.x))
                  setInsertMenu({
                    routeId: band.row.route,
                    layer: layer?.id,
                    mile: Math.round(local * 10) / 10,
                    x: e.clientX,
                    y: e.clientY,
                  })
                }}
              />
              <Box
                position="absolute"
                top={`${band.top + LINE_Y}px`}
                left={`${pct(band.row.x)}%`}
                width={`${pct(band.row.length)}%`}
                borderTopWidth={layer ? "1px" : "3px"}
                borderStyle={layer ? "dashed" : "solid"}
                borderColor={
                  isSelected(select) ? "blue.solid" : layer ? "purple.muted" : "fg.muted"
                }
                pointerEvents="none"
              />
              <HStack
                position="absolute"
                top={`${band.top + LINE_Y + 4}px`}
                left={`${pct(band.row.x)}%`}
                gap="1"
                zIndex={1}
              >
                <Text
                  fontSize="2xs"
                  color={layer ? "purple.fg" : "fg.muted"}
                  cursor={select ? "pointer" : undefined}
                  whiteSpace="nowrap"
                  onClick={() => select && onSelect(select)}
                >
                  {layer ? `${layer.icon} ${layer.name}` : routeLabel(draft, band.row.route)}
                </Text>
              </HStack>
              {!layer && resolved
                ? resolved.sites
                    .filter((s) => routeOf(s) === band.row.route && !s.layer && !isDestination(s))
                    .map((site) => (
                      <Box
                        key={`tick-${site.id}`}
                        position="absolute"
                        top={`${band.top + LINE_Y - 6}px`}
                        left={`${pct(band.row.x + revealMileAtBaseSpeed(resolved, site))}%`}
                        h="15px"
                        borderLeftWidth="1px"
                        borderColor="fg.subtle"
                        opacity={0.6}
                        pointerEvents="none"
                        title={`${site.name} reveals here`}
                      />
                    ))
                : null}
              {pinsFor(band).map((pin) => {
                const activeDrag = pinDrag?.key === pin.key ? pinDrag : null
                const displayMile = activeDrag ? activeDrag.mile : pin.mile
                const pinBox = (
                <Box
                  key={pin.key}
                  position="absolute"
                  top={pin.below ? `${band.top + LINE_Y + 4}px` : `${band.top}px`}
                  left={`${pct(band.row.x + displayMile)}%`}
                  transform="translateX(-50%)"
                  textAlign="center"
                  cursor={activeDrag?.moved ? "grabbing" : pin.draggable ? "grab" : "pointer"}
                  userSelect="none"
                  touchAction="none"
                  zIndex={activeDrag ? 4 : 3}
                  onPointerDown={(e) => {
                    if (!pin.draggable) {
                      onSelect(pin.select)
                      return
                    }
                    e.currentTarget.setPointerCapture(e.pointerId)
                    setPinDrag({
                      key: pin.key,
                      startX: e.clientX,
                      startY: e.clientY,
                      mile: pin.mile,
                      moved: false,
                    })
                  }}
                  onPointerMove={(e) => {
                    if (pinDrag?.key !== pin.key) return
                    const moved =
                      pinDrag.moved ||
                      Math.hypot(e.clientX - pinDrag.startX, e.clientY - pinDrag.startY) >= 4
                    if (!moved) return
                    const nextMile = Math.min(
                      band.row.length,
                      Math.max(0, sharedAt(e.clientX) - band.row.x),
                    )
                    setPinDrag({ ...pinDrag, moved: true, mile: nextMile })
                  }}
                  onPointerUp={(e) => {
                    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                      e.currentTarget.releasePointerCapture(e.pointerId)
                    }
                    if (pinDrag?.key === pin.key) {
                      if (pinDrag.moved) {
                        pin.onMove(pinDrag.mile)
                      } else {
                        onSelect(pin.select)
                      }
                      setPinDrag(null)
                    }
                  }}
                  onPointerCancel={(e) => {
                    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                      e.currentTarget.releasePointerCapture(e.pointerId)
                    }
                    if (pinDrag?.key === pin.key) setPinDrag(null)
                  }}
                >
                  {pin.below ? (
                    <Box
                      mx="auto"
                      h="8px"
                      w="0"
                      borderLeftWidth="2px"
                      borderStyle="dashed"
                      borderColor="orange.solid"
                    />
                  ) : null}
                  <Text
                    fontSize={pin.below ? "md" : "xl"}
                    lineHeight="1"
                    px="1"
                    borderRadius="md"
                    borderWidth={isSelected(pin.select) ? "2px" : pin.below ? "1px" : "0"}
                    borderColor={isSelected(pin.select) ? "blue.solid" : "orange.muted"}
                    bg="bg"
                  >
                    {pin.icon}
                  </Text>
                  {!pin.below ? (
                    <Box
                      mx="auto"
                      mt="2px"
                      h="10px"
                      w="2px"
                      bg={pin.marked ? "red.solid" : "fg.muted"}
                    />
                  ) : null}
                  <Text
                    fontSize="2xs"
                    color={pin.below ? "orange.fg" : "fg.muted"}
                    whiteSpace="nowrap"
                  >
                    {activeDrag?.moved ? displayMile.toFixed(1) : pin.label}
                  </Text>
                </Box>
                )
                if (!pin.name) return pinBox
                return (
                  <Tooltip.Root key={pin.key} openDelay={200} positioning={{ placement: "top" }}>
                    <Tooltip.Trigger asChild>{pinBox}</Tooltip.Trigger>
                    <Portal>
                      <Tooltip.Positioner>
                        <Tooltip.Content fontSize="xs">{pin.name}</Tooltip.Content>
                      </Tooltip.Positioner>
                    </Portal>
                  </Tooltip.Root>
                )
              })}
            </Box>
          )
        })}

        {rows.flatMap((row) => {
          const route = draft.routes?.find((r) => r.id === row.route)
          if (!route || !row.fork) return []
          const parent = bandOf(row.fork.route)
          const parentRow = rows.find((r) => r.route === row.fork!.route)
          const own = bandOf(row.route)!
          const select: TrackSelection = { kind: "route", id: route.id }
          const out: ReactNode[] = []
          if (parent && parentRow) {
            out.push(
              handle(
                `fork:${route.id}`,
                "◆",
                row.x,
                parent.top + LINE_Y,
                `${route.name} forks here (drag)`,
                select,
                (sharedX) => onMoveFork(route.id, sharedX - parentRow.x),
              ),
            )
          }
          const end = row.end
          if (end && "route" in end) {
            const target = bandOf(end.route)
            const targetRow = rows.find((r) => r.route === end.route)
            if (target && targetRow) {
              out.push(
                handle(
                  `end:${route.id}`,
                  <LuCornerRightUp style={{ display: "block" }} />,
                  targetRow.x + end.mile,
                  target.top + LINE_Y,
                  `${route.name} rejoins here (drag)`,
                  select,
                  (sharedX) => onMoveEnd(route.id, sharedX - targetRow.x),
                ),
              )
            }
          } else {
            out.push(
              handle(
                `flag:${route.id}`,
                "🏁",
                row.x + row.length,
                own.top + LINE_Y,
                `${route.name} ends at its own destination`,
                select,
              ),
            )
          }
          return out
        })}
      </Box>
      <HStack justify="space-between" fontSize="xs" color="fg.muted" px="1">
        <Text>0 mi · depart</Text>
        <Text>{scale.toFixed(1)} mi</Text>
      </HStack>
      {insertMenu && insertActions ? (
        <Popover.Root
          open
          onOpenChange={(details) => {
            if (!details.open) setInsertMenu(null)
          }}
          lazyMount
          unmountOnExit
          positioning={{ placement: "bottom-start" }}
        >
          <Popover.Anchor asChild>
            <Box
              position="fixed"
              left={`${insertMenu.x}px`}
              top={`${insertMenu.y}px`}
              w="1px"
              h="1px"
              pointerEvents="none"
            />
          </Popover.Anchor>
          <Portal>
            <Popover.Positioner>
              <Popover.Content width="300px">
                <Popover.Body>
                  <TripInsertPanel
                    key={`${insertMenu.routeId}:${insertMenu.layer ?? ""}:${insertMenu.mile}`}
                    placement={{
                      mile: insertMenu.mile,
                      route: insertMenu.routeId,
                      ...(insertMenu.layer ? { layer: insertMenu.layer } : {}),
                    }}
                    contextLabel={insertLayer ? `${insertLayer.icon} ${insertLayer.name}` : undefined}
                    canInsertSite={insertInfo?.canInsertSite ?? true}
                    siteBlockedReason={insertInfo?.siteBlockedReason}
                    // A branch can't belong to a stop layer from here; offer it on plain roads only.
                    actions={
                      insertMenu.layer ? { ...insertActions, onInsertBranch: undefined } : insertActions
                    }
                    onDone={() => setInsertMenu(null)}
                  />
                </Popover.Body>
              </Popover.Content>
            </Popover.Positioner>
          </Portal>
        </Popover.Root>
      ) : null}
    </Box>
  )
}
