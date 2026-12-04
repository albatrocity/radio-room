import {
  Box,
  Button,
  Collapsible,
  Field,
  HStack,
  Input,
  Popover,
  Portal,
  Stack,
  Text,
} from "@chakra-ui/react"
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import {
  storyKey,
  useCardDraft,
  useCollapsedStories,
  useStableById,
  useStableValue,
} from "../../tripMap/stableProps"
import {
  eventTrigger,
  GENERIC_SITE_PRESETS,
  isDestination,
  MAIN_ROUTE_ID,
  resolveSiteSettings,
  skipPollQuestion,
  siteRoute,
  type IncidentId,
  type SitePreset,
  type TripFlowOutline,
  type TripMap,
  type TripMapInput,
} from "@repo/road-trip-map"
import {
  routeLabel,
  trackLayout,
  type TripRouteDraft,
} from "../../tripMap/branchesDraft"
import {
  pendingAssetKey,
  type PendingNarrativeSounds,
  type PendingSiteAssets,
  type SiteAssetKind,
  type SiteAssetStatus,
} from "../../tripMap/siteAssets"
import {
  boardEntriesForLane,
  gapInsertInfo,
  rejoinMileForRow,
  segmentHeightPx,
} from "../../tripMap/tripBoardModel"
import {
  arrivalClock,
  estimateEvent,
  EVENT_PRESET_BUTTONS,
  siteSlugFromName,
  type FuelProjection,
  type InsertPlacement,
  type TripEventDraft,
  type TripSiteDraft,
} from "../../tripMap/tripMapDraft"
import { TripEventCard } from "./TripEventCard"
import { TripRouteInspector } from "./TripRouteInspector"
import type { TrackSelection } from "./TripRouteTrack"
import { TripSiteCard } from "./TripSiteCard"
import "./tripBoard.css"

type Props = {
  draft: TripMapInput
  resolved: TripMap | null
  outline: TripFlowOutline | null
  selection: TrackSelection
  hiddenLayers: ReadonlySet<string>
  scrollNonce: number
  arrivals: ReadonlyMap<string, number> | null
  eventArrivals: ReadonlyMap<string, number | null> | null
  fuel: FuelProjection | null
  costScale: number
  walletShare: (cost: number) => string
  assetStatus: SiteAssetStatus | null
  pendingAssets: PendingSiteAssets
  pendingSounds: PendingNarrativeSounds
  setPendingSounds: (
    update: (prev: PendingNarrativeSounds) => PendingNarrativeSounds,
  ) => void
  onUploadAsset: (siteId: string, kind: SiteAssetKind, file: File) => void
  onDiscardPendingAsset: (siteId: string, kind: SiteAssetKind) => void
  onSelect: (selection: TrackSelection) => void
  onUpdateSite: (siteId: string, patch: Partial<TripSiteDraft>) => void
  onRemoveSite: (siteId: string) => void
  onUpdateEvent: (eventId: string, patch: Partial<TripEventDraft>) => void
  onRemoveEvent: (eventId: string) => void
  onUpdateRoute: (routeId: string, patch: Partial<TripRouteDraft>) => void
  onRemoveRoute: (routeId: string) => void
  onInsertBlankSite: (
    input: { name: string; slug: string },
    placement: InsertPlacement,
  ) => string | null
  onInsertSitePreset: (preset: SitePreset, placement: InsertPlacement) => void
  onInsertBlankEvent: (placement: InsertPlacement) => void
  onInsertEventPreset: (presetId: IncidentId, placement: InsertPlacement) => void
}

const NON_DEST_SITE_PRESETS = GENERIC_SITE_PRESETS.filter((p) => !isDestination(p.site))
const MILE_EVENT_PRESETS = EVENT_PRESET_BUTTONS.filter((p) => !p.fuel)

function round1(value: number): string {
  return (Math.round(value * 10) / 10).toString()
}

function GapInsertControl({
  draft,
  routeId,
  prevMile,
  nextMile,
  alwaysVisible,
  buttonLabel,
  onInsertBlankSite,
  onInsertSitePreset,
  onInsertBlankEvent,
  onInsertEventPreset,
}: {
  draft: TripMapInput
  routeId: string
  prevMile: number
  nextMile: number
  alwaysVisible?: boolean
  buttonLabel?: string
  onInsertBlankSite: (
    input: { name: string; slug: string },
    placement: InsertPlacement,
  ) => string | null
  onInsertSitePreset: (preset: SitePreset, placement: InsertPlacement) => void
  onInsertBlankEvent: (placement: InsertPlacement) => void
  onInsertEventPreset: (presetId: IncidentId, placement: InsertPlacement) => void
}) {
  const [open, setOpen] = useState(false)
  const [showBlankForm, setShowBlankForm] = useState(false)
  const [name, setName] = useState("")
  const [slug, setSlug] = useState("")
  const [slugTouched, setSlugTouched] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const info = gapInsertInfo(draft, routeId, prevMile, nextMile)
  const placement: InsertPlacement = { mile: info.mile, route: routeId }

  const reset = () => {
    setShowBlankForm(false)
    setName("")
    setSlug("")
    setSlugTouched(false)
    setError(null)
  }

  return (
    <div
      className={alwaysVisible ? undefined : "tb-gap-insert"}
      data-open={open ? "true" : "false"}
    >
      <Popover.Root
        open={open}
        onOpenChange={(d) => {
          setOpen(d.open)
          if (!d.open) reset()
        }}
        positioning={{ placement: "right-start" }}
      >
        <Popover.Trigger asChild>
          <Button size="2xs" variant="outline">
            {buttonLabel ?? `+ Insert at mi ${round1(info.mile)}`}
          </Button>
        </Popover.Trigger>
        <Portal>
          <Popover.Positioner>
            <Popover.Content width="300px">
              <Popover.Body>
                <Stack gap="2">
                  <Text fontSize="xs" fontWeight="semibold">
                    Insert at mile {round1(info.mile)}
                  </Text>

                  {!info.canInsertSite && info.siteBlockedReason ? (
                    <Text fontSize="xs" color="orange.fg">
                      {info.siteBlockedReason}
                    </Text>
                  ) : null}

                  {showBlankForm ? (
                    <Stack gap="2" borderWidth="1px" borderRadius="sm" p="2">
                      <Field.Root>
                        <Field.Label fontSize="xs">Site name</Field.Label>
                        <Input
                          size="xs"
                          autoFocus
                          maxLength={60}
                          value={name}
                          onChange={(e) => {
                            const val = e.target.value
                            setName(val)
                            if (!slugTouched) setSlug(siteSlugFromName(val))
                            setError(null)
                          }}
                        />
                      </Field.Root>
                      <Field.Root>
                        <Field.Label fontSize="xs">Slug</Field.Label>
                        <Input
                          size="xs"
                          maxLength={64}
                          value={slug}
                          onChange={(e) => {
                            setSlug(e.target.value)
                            setSlugTouched(true)
                            setError(null)
                          }}
                        />
                      </Field.Root>
                      {error ? (
                        <Text fontSize="xs" color="red.fg">
                          {error}
                        </Text>
                      ) : null}
                      <HStack justify="flex-end" gap="1">
                        <Button size="2xs" variant="ghost" onClick={() => setShowBlankForm(false)}>
                          Back
                        </Button>
                        <Button
                          size="2xs"
                          colorPalette="green"
                          onClick={() => {
                            const err = onInsertBlankSite({ name, slug }, placement)
                            if (err) {
                              setError(err)
                            } else {
                              setOpen(false)
                              reset()
                            }
                          }}
                        >
                          Add site
                        </Button>
                      </HStack>
                    </Stack>
                  ) : (
                    <>
                      <Text fontSize="xs" color="fg.muted">
                        Sites
                      </Text>
                      <HStack gap="1" flexWrap="wrap">
                        <Button
                          size="2xs"
                          variant="outline"
                          disabled={!info.canInsertSite}
                          onClick={() => setShowBlankForm(true)}
                        >
                          + Blank site
                        </Button>
                        {NON_DEST_SITE_PRESETS.map((preset) => (
                          <Button
                            key={preset.id}
                            size="2xs"
                            variant="subtle"
                            disabled={!info.canInsertSite}
                            onClick={() => {
                              onInsertSitePreset(preset, placement)
                              setOpen(false)
                            }}
                          >
                            {preset.site.icon} {preset.label}
                          </Button>
                        ))}
                      </HStack>

                      <Text fontSize="xs" color="fg.muted" mt="1">
                        Events
                      </Text>
                      <HStack gap="1" flexWrap="wrap">
                        <Button
                          size="2xs"
                          variant="outline"
                          onClick={() => {
                            onInsertBlankEvent(placement)
                            setOpen(false)
                          }}
                        >
                          + Blank event
                        </Button>
                        {MILE_EVENT_PRESETS.map((preset) => (
                          <Button
                            key={preset.id}
                            size="2xs"
                            variant="subtle"
                            onClick={() => {
                              onInsertEventPreset(preset.id, placement)
                              setOpen(false)
                            }}
                          >
                            {preset.icon} {preset.name}
                          </Button>
                        ))}
                      </HStack>
                    </>
                  )}
                </Stack>
              </Popover.Body>
            </Popover.Content>
          </Popover.Positioner>
        </Portal>
      </Popover.Root>
    </div>
  )
}

export function TripRoadsBoard({
  draft,
  resolved,
  outline,
  selection,
  hiddenLayers,
  scrollNonce,
  arrivals,
  eventArrivals,
  fuel,
  costScale,
  walletShare,
  assetStatus,
  pendingAssets,
  pendingSounds,
  setPendingSounds,
  onUploadAsset,
  onDiscardPendingAsset,
  onSelect,
  onUpdateSite,
  onRemoveSite,
  onUpdateEvent,
  onRemoveEvent,
  onUpdateRoute,
  onRemoveRoute,
  onInsertBlankSite,
  onInsertSitePreset,
  onInsertBlankEvent,
  onInsertEventPreset,
}: Props) {
  const [focusedRoute, setFocusedRoute] = useState<string>(MAIN_ROUTE_ID)
  const [routeSettingsOpen, setRouteSettingsOpen] = useState(false)
  const boardRef = useRef<HTMLDivElement>(null)
  const cachedMainHeightRef = useRef<number>(0)
  const cachedForkOffsetsRef = useRef<Record<string, number>>({})

  // Stable per-card props: memoized cards re-render only when their own data changes.
  const cardDraft = useCardDraft(draft)
  const tuning = useStableValue(resolved?.tuning ?? null)
  const pollPreviews = useMemo(() => {
    const out = new Map<string, string | null>()
    for (const site of resolved?.sites ?? []) {
      const settings = resolveSiteSettings(resolved!, site)
      out.set(
        site.id,
        settings.optional
          ? skipPollQuestion(
              site,
              (resolved!.route.baseMph * settings.pollLeadMs) / 3_600_000,
              settings.mystery,
            )
          : null,
      )
    }
    return out
  }, [resolved])
  const gasStops = useStableById(
    useMemo(() => new Map((fuel?.stops ?? []).map((stop) => [stop.siteId, stop])), [fuel]),
  )
  const estimates = useStableById(
    useMemo(
      () =>
        new Map(
          resolved
            ? (resolved.events ?? []).map((e) => [e.id, estimateEvent(resolved, e.id, costScale)])
            : [],
        ),
      [resolved, costScale],
    ),
  )
  const { collapsed: collapsedStories, toggle: toggleStory, setAll: setAllStories } =
    useCollapsedStories()
  const storyKeys = [
    ...draft.sites.map((site) => storyKey("site", site.id)),
    ...(draft.events ?? []).map((event) => storyKey("event", event.id)),
  ]
  const allCollapsed = storyKeys.length > 0 && storyKeys.every((k) => collapsedStories.has(k))

  const { rows } = trackLayout(draft)
  const altById = new Map((draft.routes ?? []).map((r) => [r.id, r]))
  const mainLength = Math.max(1, rows.find((r) => r.route === MAIN_ROUTE_ID)?.length ?? 1)

  // Ensure focusedRoute still exists if a route was removed
  const activeRoute = rows.some((r) => r.route === focusedRoute) ? focusedRoute : MAIN_ROUTE_ID

  // Focus the lane of the selected entity when selection changes
  useEffect(() => {
    if (!selection) return
    if (selection.kind === "route") {
      setFocusedRoute(selection.id)
      setRouteSettingsOpen(true)
    } else if (selection.kind === "site") {
      const site = draft.sites.find((s) => s.id === selection.id)
      if (site) setFocusedRoute(siteRoute(site))
    } else if (selection.kind === "event") {
      const ev = draft.events?.find((e) => e.id === selection.id)
      if (ev && eventTrigger(ev) === "mile") setFocusedRoute(siteRoute(ev))
    }
  }, [selection, draft.sites, draft.events])

  // Scroll selected card into view when requested (e.g. diagram pin click or insert)
  useEffect(() => {
    if (!selection || scrollNonce === 0) return
    const elId =
      selection.kind === "site"
        ? `site-${selection.id}`
        : selection.kind === "event"
          ? `event-${selection.id}`
          : null
    if (!elId) return
    const timer = window.setTimeout(() => {
      const el = document.getElementById(elId)
      if (el) el.scrollIntoView({ behavior: "smooth", block: "center" })
    }, 30)
    return () => window.clearTimeout(timer)
  }, [selection, scrollNonce])

  // Port of alignRails from tripOverview.ts
  useLayoutEffect(() => {
    const board = boardRef.current
    if (!board) return

    const measureSpine = (spine: HTMLElement) => {
      const spineRect = spine.getBoundingClientRect()
      const boardRect = board.getBoundingClientRect()
      const spineTop = spineRect.top - boardRect.top
      const spineHeight = spine.offsetHeight
      const anchors: { mile: number; y: number }[] = []
      spine.querySelectorAll<HTMLElement>("[data-mile]").forEach((el) => {
        const m = parseFloat(el.getAttribute("data-mile") ?? "")
        if (!Number.isFinite(m)) return
        const r = el.getBoundingClientRect()
        anchors.push({ mile: m, y: r.top - spineRect.top + r.height / 2 })
      })
      anchors.sort((a, b) => a.mile - b.mile)

      const yForMile = (mile: number): number => {
        if (anchors.length === 0) return 0
        if (mile <= anchors[0]!.mile) return anchors[0]!.y
        for (let i = 1; i < anchors.length; i++) {
          const a = anchors[i - 1]!
          const b = anchors[i]!
          if (mile <= b.mile) {
            const span = b.mile - a.mile
            const t = span > 0 ? (mile - a.mile) / span : 0
            return a.y + t * (b.y - a.y)
          }
        }
        return anchors[anchors.length - 1]!.y
      }

      return { spineTop, spineHeight, yForMile }
    }

    const alignRails = () => {
      const mainLane = board.querySelector<HTMLElement>(`[data-road-lane="${MAIN_ROUTE_ID}"]`)
      const mainSpine = board.querySelector<HTMLElement>(`[data-road-spine="${MAIN_ROUTE_ID}"]`)
      const mainRail = mainLane?.querySelector<HTMLElement>(".tb-lane-rail") ?? null
      if (!mainLane || !mainSpine) return

      const mainFocused = mainLane.getAttribute("data-focused") === "true"
      if (!mainFocused) {
        const cachedH = cachedMainHeightRef.current
        if (cachedH > 0) {
          board.style.minHeight = `${cachedH}px`
          if (mainRail) {
            mainRail.style.height = `${cachedH}px`
            mainRail.style.marginTop = "0px"
          }
        }
        board.querySelectorAll<HTMLElement>("[data-road-lane]").forEach((lane) => {
          const id = lane.getAttribute("data-road-lane")
          const expanded = lane.querySelector<HTMLElement>(".tb-lane-expanded")
          if (!expanded || !id || id === MAIN_ROUTE_ID) return
          const offset = cachedForkOffsetsRef.current[id]
          if (lane.getAttribute("data-focused") === "true" && typeof offset === "number") {
            expanded.style.marginTop = `${Math.max(0, offset - 48)}px`
          } else {
            expanded.style.marginTop = ""
          }
        })

        // Align any child routes that fork off the currently focused alternate route
        const activeSpine = board.querySelector<HTMLElement>(`[data-road-spine="${activeRoute}"]`)
        if (activeSpine && activeSpine.offsetHeight > 0) {
          const { spineTop, spineHeight, yForMile } = measureSpine(activeSpine)
          board.querySelectorAll<HTMLElement>(".tb-lane-rail[data-focus-route]").forEach((rail) => {
            const routeId = rail.getAttribute("data-focus-route")
            if (!routeId) return
            const childAlt = altById.get(routeId)
            if (!childAlt || (childAlt.from.route ?? MAIN_ROUTE_ID) !== activeRoute) return
            const topY = Math.max(0, Math.round(spineTop + yForMile(childAlt.from.mile)))
            const rejoinsActive =
              childAlt.end.kind === "rejoin" &&
              (childAlt.end.route ?? childAlt.from.route ?? MAIN_ROUTE_ID) === activeRoute
            const endY = rejoinsActive && childAlt.end.kind === "rejoin"
              ? spineTop + yForMile(childAlt.end.mile)
              : spineTop + spineHeight
            const h = Math.max(110, Math.round(endY - topY))
            cachedForkOffsetsRef.current[routeId] = topY
            rail.style.top = `${topY}px`
            rail.style.height = `${h}px`
          })
        }
        return
      }

      board.style.minHeight = ""
      board.querySelectorAll<HTMLElement>(".tb-lane-expanded").forEach((el) => {
        el.style.marginTop = ""
      })
      if (mainRail) mainRail.style.height = ""

      if (mainSpine.offsetHeight <= 0) return
      cachedMainHeightRef.current = Math.round(mainLane.getBoundingClientRect().height)
      const { spineTop, spineHeight, yForMile } = measureSpine(mainSpine)

      board.querySelectorAll<HTMLElement>(".tb-lane-rail[data-fork-mile]").forEach((rail) => {
        const routeId = rail.getAttribute("data-focus-route")
        const forkMile = parseFloat(rail.getAttribute("data-fork-mile") ?? "")
        const rejoinAttr = rail.getAttribute("data-rejoin-mile")
        if (!Number.isFinite(forkMile)) return
        const topY = Math.max(0, Math.round(spineTop + yForMile(forkMile)))
        const endY =
          rejoinAttr !== null && Number.isFinite(parseFloat(rejoinAttr))
            ? spineTop + yForMile(parseFloat(rejoinAttr))
            : spineTop + spineHeight
        const h = Math.max(110, Math.round(endY - topY))
        if (routeId) cachedForkOffsetsRef.current[routeId] = topY
        rail.style.top = `${topY}px`
        rail.style.height = `${h}px`
      })
    }

    alignRails()
    const observedSpine = board.querySelector<HTMLElement>(`[data-road-spine="${activeRoute}"]`)
    const ro = observedSpine ? new ResizeObserver(alignRails) : null
    if (observedSpine && ro) ro.observe(observedSpine)
    window.addEventListener("resize", alignRails)
    return () => {
      ro?.disconnect()
      window.removeEventListener("resize", alignRails)
    }
  }, [activeRoute, rows.length, draft.sites.length, draft.events?.length])

  const fuelEvents = (draft.events ?? []).filter((e) => eventTrigger(e) === "fuel")

  return (
    <Stack gap="4">
      <HStack justify="flex-end" mb="-2">
        <Button
          size="2xs"
          variant="ghost"
          disabled={storyKeys.length === 0}
          onClick={() => setAllStories(storyKeys, !allCollapsed)}
        >
          {allCollapsed ? "▾ Expand all stories" : "▸ Collapse all stories"}
        </Button>
      </HStack>
      <div className="tb-board" ref={boardRef}>
        {rows.map((row) => {
          const isMain = row.route === MAIN_ROUTE_ID
          const isFocused = row.route === activeRoute
          const alt = altById.get(row.route)
          const forkKind = isMain ? "main" : alt?.entry.kind === "outcome" ? "outcome" : "vote"
          const isLayerGated = Boolean(alt?.layer)
          const rName = routeLabel(draft, row.route)
          const entries = boardEntriesForLane(draft, row.route)
          const railEntries = entries.filter((e) => e.kind !== "fork")
          const rejoinMile = rejoinMileForRow(rows, row)

          let forkSummary = `${round1(row.length)} mi`
          if (alt) {
            const parentName = routeLabel(draft, alt.from.route ?? MAIN_ROUTE_ID)
            const endText =
              alt.end.kind === "rejoin"
                ? `rejoins ${routeLabel(draft, alt.end.route ?? alt.from.route ?? MAIN_ROUTE_ID)} at mi ${round1(alt.end.mile)}`
                : "own destination"
            forkSummary = `Forks off ${parentName} at mi ${round1(alt.from.mile)} · ${round1(row.length)} mi · ${endText}`
          }

          // Precompute index of previous content card (site or event) for each entry
          // so the gap control only appears between two consecutive site/event cards.
          let lastContentMile: number | null = null

          return (
            <div
              key={row.route}
              className={`tb-lane tb-lane-${forkKind}${isLayerGated ? " tb-lane-gated" : ""}`}
              data-road-lane={row.route}
              data-focused={isFocused ? "true" : "false"}
            >
              {/* Unfocused narrow rail */}
              <button
                type="button"
                className="tb-lane-rail"
                data-focus-route={row.route}
                data-fork-mile={!isMain ? String(row.x) : undefined}
                data-rejoin-mile={rejoinMile !== null ? String(rejoinMile) : undefined}
                title={`Click to focus ${rName} (${forkSummary})`}
                onClick={() => {
                  setFocusedRoute(row.route)
                  if (!isMain) onSelect({ kind: "route", id: row.route })
                }}
              >
                <span className="tb-rail-header">{rName}</span>
                <span className="tb-rail-meta">
                  {isMain ? `${round1(row.length)} mi` : `mi ${round1(row.x)}`}
                </span>
                <span className="tb-rail-line">
                  {railEntries.map((entry, idx) => {
                    const pct =
                      row.length > 0
                        ? Math.max(4, Math.min(96, (entry.mile / row.length) * 100))
                        : 50
                    const dotClass =
                      entry.kind === "event" ? "tb-rail-dot tb-rail-dot-event" : "tb-rail-dot"
                    const entryLayerId =
                      entry.kind === "site" ? entry.site.layer : entry.event.layer
                    const dotHidden = Boolean(entryLayerId && hiddenLayers.has(entryLayerId))
                    const tip =
                      entry.kind === "site"
                        ? `${entry.site.icon} ${entry.site.name} (mi ${round1(entry.mile)})`
                        : `${entry.event.icon} ${entry.event.name} (mi ${round1(entry.mile)})`
                    return (
                      <span
                        key={idx}
                        className={dotClass}
                        style={{ top: `${pct.toFixed(1)}%`, opacity: dotHidden ? 0.35 : undefined }}
                        title={tip}
                      />
                    )
                  })}
                </span>
                <span className="tb-rail-count">
                  {railEntries.length} {railEntries.length === 1 ? "stop" : "stops"}
                </span>
              </button>

              {/* Focused expanded lane */}
              <div className="tb-lane-expanded">
                <div className="tb-lane-head">
                  <Box>
                    <Text fontWeight="semibold" fontSize="md">
                      {rName}
                    </Text>
                    <Text fontSize="xs" color="fg.muted">
                      {forkSummary}
                    </Text>
                  </Box>
                  <HStack gap="2">
                    {!isMain ? (
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => setFocusedRoute(MAIN_ROUTE_ID)}
                      >
                        Back to Main road
                      </Button>
                    ) : null}
                  </HStack>
                </div>

                {/* Collapsible route settings header for alternate routes */}
                {alt ? (
                  <Collapsible.Root
                    className="tb-collapsible"
                    lazyMount
                    unmountOnExit
                    open={routeSettingsOpen}
                    onOpenChange={(d) => setRouteSettingsOpen(d.open)}
                    style={{ marginBottom: 12 }}
                  >
                    <Collapsible.Trigger className="tb-collapsible-trigger">
                      <span>Route settings ({alt.entry.kind === "vote" ? "Vote fork" : "Outcome divert"})</span>
                      <span>{routeSettingsOpen ? "▾" : "▸"}</span>
                    </Collapsible.Trigger>
                    <Collapsible.Content>
                      <div className="tb-collapsible-body">
                        <TripRouteInspector
                          draft={draft}
                          route={alt}
                          onChange={(patch) => onUpdateRoute(alt.id, patch)}
                          onRemove={() => {
                            onRemoveRoute(alt.id)
                            setFocusedRoute(MAIN_ROUTE_ID)
                          }}
                        />
                      </div>
                    </Collapsible.Content>
                  </Collapsible.Root>
                ) : null}

                {/* Vertical spine */}
                <div className="tb-spine" data-road-spine={row.route}>
                  <div className="tb-start-cap" data-mile="0">
                    Start · mi 0
                  </div>

                  {entries.length === 0 ? (
                    <HStack gap="3" my="4" ml="100px" flexWrap="wrap">
                      <Text fontSize="sm" color="fg.muted">
                        No sites or events on this road yet.
                      </Text>
                      <GapInsertControl
                        draft={draft}
                        routeId={row.route}
                        prevMile={0}
                        nextMile={row.length}
                        alwaysVisible
                        buttonLabel="+ Add site or event"
                        onInsertBlankSite={onInsertBlankSite}
                        onInsertSitePreset={onInsertSitePreset}
                        onInsertBlankEvent={onInsertBlankEvent}
                        onInsertEventPreset={onInsertEventPreset}
                      />
                    </HStack>
                  ) : (
                    (() => {
                      let prevMile = 0
                      return entries.map((entry, idx) => {
                        const delta = Math.max(0, entry.mile - prevMile)
                        const h = segmentHeightPx(delta, mainLength)
                        const deltaLabel = delta > 0.05 ? `+${round1(delta)} mi` : ""
                        const isContent = entry.kind === "site" || entry.kind === "event"
                        const gapPrevMile = isContent ? lastContentMile : null
                        if (isContent) lastContentMile = entry.mile
                        prevMile = entry.mile

                        let etaText: string | null = null
                        let entryLayer: string | undefined
                        if (entry.kind === "site") {
                          const ms = arrivals?.get(entry.site.id)
                          if (ms !== undefined) etaText = arrivalClock(ms)
                          entryLayer = entry.site.layer
                        } else if (entry.kind === "event") {
                          const ms = eventArrivals?.get(entry.event.id)
                          if (ms !== null && ms !== undefined) etaText = arrivalClock(ms)
                          entryLayer = entry.event.layer
                        } else {
                          entryLayer = entry.route.layer
                        }

                        const layerName = entryLayer
                          ? draft.layers?.find((l) => l.id === entryLayer)?.name ?? entryLayer
                          : null

                        const key =
                          entry.kind === "site"
                            ? `site-${entry.site.id}`
                            : entry.kind === "event"
                              ? `event-${entry.event.id}`
                              : `fork-${entry.route.id}-${idx}`

                        const isHiddenEntry = Boolean(entryLayer && hiddenLayers.has(entryLayer))

                        return (
                          <div key={key}>
                            <div className="tb-segment" style={{ height: `${h}px` }}>
                              {deltaLabel ? (
                                <span className="tb-road-delta">{deltaLabel}</span>
                              ) : null}
                              {gapPrevMile !== null ? (
                                <GapInsertControl
                                  draft={draft}
                                  routeId={row.route}
                                  prevMile={gapPrevMile}
                                  nextMile={entry.mile}
                                  onInsertBlankSite={onInsertBlankSite}
                                  onInsertSitePreset={onInsertSitePreset}
                                  onInsertBlankEvent={onInsertBlankEvent}
                                  onInsertEventPreset={onInsertEventPreset}
                                />
                              ) : null}
                            </div>

                            <div
                              className={`tb-timeline-row${isHiddenEntry ? " tb-timeline-row-hidden" : ""}`}
                            >
                              <div className="tb-gutter">
                                {etaText ? (
                                  <>
                                    <span className="tb-eta-pill">{etaText}</span>
                                    <span className="tb-eta-mile">mi {round1(entry.mile)}</span>
                                  </>
                                ) : (
                                  <span className="tb-eta-pill tb-eta-pill-muted">
                                    mi {round1(entry.mile)}
                                  </span>
                                )}
                                {layerName ? (
                                  <span className="tb-badge tb-badge-layer tb-badge-static">
                                    {layerName}
                                  </span>
                                ) : null}
                              </div>

                              <div className="tb-content">
                                {entry.kind === "site" ? (
                                  entry.site.layer && hiddenLayers.has(entry.site.layer) ? (
                                    <article
                                      id={`site-${entry.site.id}`}
                                      className="tb-card tb-site-card tb-card-gated tb-card-hidden-layer"
                                      data-mile={entry.site.mile}
                                      data-selected={
                                        selection?.kind === "site" && selection.id === entry.site.id
                                          ? "true"
                                          : "false"
                                      }
                                      onClick={() => onSelect({ kind: "site", id: entry.site.id })}
                                    >
                                      <HStack gap="2" minW="0">
                                        <Text fontSize="sm" fontWeight="semibold" truncate>
                                          {entry.site.icon} {entry.site.name}
                                        </Text>
                                        <Text fontSize="xs" color="fg.muted">
                                          mi {round1(entry.site.mile)}
                                        </Text>
                                      </HStack>
                                      <span className="tb-badge tb-badge-layer tb-badge-static">
                                        {layerName} (hidden)
                                      </span>
                                    </article>
                                  ) : (
                                  <TripSiteCard
                                    site={entry.site}
                                    draft={cardDraft}
                                    tuning={tuning}
                                    pollPreview={pollPreviews.get(entry.site.id) ?? null}
                                    selected={
                                      selection?.kind === "site" && selection.id === entry.site.id
                                    }
                                    gasStop={gasStops.get(entry.site.id)}
                                    pendingImage={
                                      pendingAssets[pendingAssetKey(entry.site.id, "image")]
                                    }
                                    pendingModel={
                                      pendingAssets[pendingAssetKey(entry.site.id, "model")]
                                    }
                                    hasPendingSounds={Object.keys(pendingSounds).some((k) =>
                                      k.startsWith(`${entry.site.id}:`),
                                    )}
                                    assetStatus={assetStatus}
                                    pendingSounds={pendingSounds}
                                    setPendingSounds={setPendingSounds}
                                    storyCollapsed={collapsedStories.has(
                                      storyKey("site", entry.site.id),
                                    )}
                                    onToggleStory={toggleStory}
                                    onSelect={onSelect}
                                    onUpdate={onUpdateSite}
                                    onRemove={onRemoveSite}
                                    onUploadAsset={onUploadAsset}
                                    onDiscardPendingAsset={onDiscardPendingAsset}
                                  />
                                  )
                                ) : entry.kind === "event" ? (
                                  entry.event.layer && hiddenLayers.has(entry.event.layer) ? (
                                    <article
                                      id={`event-${entry.event.id}`}
                                      className="tb-card tb-event-card tb-card-gated tb-card-hidden-layer"
                                      data-mile={entry.event.mile ?? 0}
                                      data-selected={
                                        selection?.kind === "event" &&
                                        selection.id === entry.event.id
                                          ? "true"
                                          : "false"
                                      }
                                      onClick={() =>
                                        onSelect({ kind: "event", id: entry.event.id })
                                      }
                                    >
                                      <HStack gap="2" minW="0">
                                        <Text fontSize="sm" fontWeight="semibold" truncate>
                                          {entry.event.icon} {entry.event.name}
                                        </Text>
                                        <Text fontSize="xs" color="fg.muted">
                                          mi {round1(entry.event.mile ?? 0)}
                                        </Text>
                                      </HStack>
                                      <span className="tb-badge tb-badge-layer tb-badge-static">
                                        {layerName} (hidden)
                                      </span>
                                    </article>
                                  ) : (
                                  <TripEventCard
                                    event={entry.event}
                                    draft={cardDraft}
                                    selected={
                                      selection?.kind === "event" &&
                                      selection.id === entry.event.id
                                    }
                                    estimate={estimates.get(entry.event.id) ?? null}
                                    walletShare={walletShare}
                                    storyCollapsed={collapsedStories.has(
                                      storyKey("event", entry.event.id),
                                    )}
                                    onToggleStory={toggleStory}
                                    onSelect={onSelect}
                                    onUpdate={onUpdateEvent}
                                    onRemove={onRemoveEvent}
                                  />
                                  )
                                ) : (
                                  <article
                                    id={`fork-${entry.route.id}`}
                                    className={`tb-card ${
                                      entry.route.entry.kind === "outcome"
                                        ? "tb-fork-card-outcome"
                                        : "tb-fork-card-vote"
                                    }${entry.route.layer ? " tb-card-gated" : ""}`}
                                    data-mile={entry.route.from.mile}
                                  >
                                    <HStack justify="space-between" mb="1">
                                      <Text fontWeight="semibold" fontSize="sm">
                                        {entry.route.icon ?? "🛣️"} Fork: {entry.route.name}
                                      </Text>
                                      <Button
                                        size="2xs"
                                        variant="outline"
                                        onClick={() => {
                                          setFocusedRoute(entry.route.id)
                                          onSelect({ kind: "route", id: entry.route.id })
                                        }}
                                      >
                                        Focus route →
                                      </Button>
                                    </HStack>
                                    <Text fontSize="xs" color="fg.muted">
                                      {entry.route.entry.kind === "vote"
                                        ? `Vote fork · default: ${entry.route.entry.default}`
                                        : outline?.routes.find((r) => r.id === entry.route.id)
                                              ?.divertedBy.length
                                          ? `Diverted by ${outline.routes
                                              .find((r) => r.id === entry.route.id)!
                                              .divertedBy.join(", ")}`
                                          : "Outcome divert (nothing diverts to it yet)"}
                                    </Text>
                                  </article>
                                )}
                              </div>
                            </div>
                          </div>
                        )
                      })
                    })()
                  )}

                  {/* Tail road segment to route end */}
                  {(() => {
                    const lastMile = entries.length > 0 ? entries[entries.length - 1]!.mile : 0
                    const tailDelta = Math.max(0, row.length - lastMile)
                    if (entries.length === 0 || tailDelta <= 0.05) return null
                    return (
                      <div
                        className="tb-segment"
                        style={{ height: `${segmentHeightPx(tailDelta, mainLength)}px` }}
                      >
                        <span className="tb-road-delta">+{round1(tailDelta)} mi</span>
                      </div>
                    )
                  })()}

                  {/* End cap */}
                  {alt ? (
                    alt.end.kind === "rejoin" ? (
                      <button
                        type="button"
                        className="tb-rejoin-cap"
                        data-mile={row.length}
                        onClick={() =>
                          setFocusedRoute(alt.end.kind === "rejoin" ? (alt.end.route ?? alt.from.route ?? MAIN_ROUTE_ID) : MAIN_ROUTE_ID)
                        }
                      >
                        ← Rejoins{" "}
                        {routeLabel(draft, alt.end.route ?? alt.from.route ?? MAIN_ROUTE_ID)} at mi{" "}
                        {round1(alt.end.mile)}
                      </button>
                    ) : (
                      <div className="tb-start-cap" data-mile={row.length}>
                        Ends at own destination
                      </div>
                    )
                  ) : (
                    <div className="tb-end-cap" data-mile={row.length} />
                  )}
                </div>
              </div>
            </div>
          )
        })}
      </div>

      {/* Fuel-trigger events band */}
      {fuelEvents.length > 0 ? (
        <Stack gap="2" mt="2">
          <Text fontSize="sm" fontWeight="semibold">
            Fuel events
          </Text>
          {fuelEvents.map((event) => (
            <TripEventCard
              key={event.id}
              event={event}
              draft={cardDraft}
              selected={selection?.kind === "event" && selection.id === event.id}
              estimate={estimates.get(event.id) ?? null}
              walletShare={walletShare}
              storyCollapsed={collapsedStories.has(storyKey("event", event.id))}
              onToggleStory={toggleStory}
              onSelect={onSelect}
              onUpdate={onUpdateEvent}
              onRemove={onRemoveEvent}
            />
          ))}
        </Stack>
      ) : null}
    </Stack>
  )
}
