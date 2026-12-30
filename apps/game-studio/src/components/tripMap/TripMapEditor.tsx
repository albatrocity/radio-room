import {
  Badge,
  Box,
  Button,
  Checkbox,
  CloseButton,
  Collapsible,
  Dialog,
  Field,
  HStack,
  Heading,
  Icon,
  Input,
  Menu,
  NativeSelect,
  Popover,
  Portal,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
} from "@chakra-ui/react"
import {
  ChevronDown,
  ClipboardCopy,
  ClipboardPaste,
  FileDown,
  FolderOpen,
  GitBranch,
  MapPin,
  Redo2,
  RotateCcw,
  Save,
  Trash2,
  Undo2,
  Zap,
} from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useStableCallback } from "../../tripMap/stableProps"
import {
  isRedoKey,
  isUndoKey,
  TripMapHistoryContext,
  useTripMapHistory,
} from "../../tripMap/tripMapHistory"
import type { SiteAssetKind } from "../../tripMap/siteAssets"
import type { InsertPlacement, TripEventDraft, TripSiteDraft } from "../../tripMap/tripMapDraft"
import type { TripInsertActions } from "./TripInsertPanel"
import type { LibraryCharacter, LibrarySite, SitePreset } from "@repo/road-trip-map"
import { mapSites, mapEvents,
  GENERIC_SITE_PRESETS,
  MAIN_ROUTE_ID,
  TRIP_CHARACTERS_MAX,
  describeTripFlow,
  eventTrigger,
  type TripMapInput,
} from "@repo/road-trip-map"
import { toaster } from "../ui/toaster"
import { useDebouncedValue } from "../../hooks/useDebouncedValue"
import {
  DEFAULT_PREVIEW_WALLETS,
  EVENT_STARTER_BUTTONS,
  addEventFromStarter,
  readDraft,
  oldDraft,
  forgetOldDraft,
  addBlankSite,
  addSiteFromPreset,
  siteSlugFromName,
  draftRouteMiles,
  hasFuelEvent,
  loadDraft,
  mapJson,
  moveEvent,
  moveSite,
  offerCatalogFor,
  parseDraft,
  projectFuel,
  projectTrip,
  removeEvent,
  removeSite,
  resolvedMap,
  eventArrivalEstimates,
  siteArrivalEstimates,
  TRIP_ROOM_TYPES,
  type TripRoomType,
  saveDraft,
  updateFunds,
  updateRoute,
  updateEvent,
  updateSite,
  updateTuning,
  tripShareLabel,
  walletShareLabel,
} from "../../tripMap/tripMapDraft"
import {
  deleteTripMapFile,
  listSavedTripMaps,
  loadSavedTripMap,
  saveTripMapFile,
} from "../../tripMap/tripMapFiles"
import { isMapsMode } from "../../studio/studioMode"
import { downloadText } from "../../tripMap/downloadText"
import { downloadTripOverview, renderTripOverviewHtml } from "../../tripMap/tripOverview"
import {
  addAltRoute,
  addCharacter,
  addKeyItem,
  addLayer,
  addTripMap,
  removeCharacter,
  removeKeyItem,
  removeTripMap,
  updateCharacter,
  updateKeyItem,
  updateTripMap,
  moveRouteEnd,
  moveRouteFork,
  removeAltRoute,
  removeLayer,
  scaleTripDrive,
  updateAltRoute,
  updateLayer,
} from "../../tripMap/branchesDraft"
import {
  fetchSiteAssetStatus,
  pendingAssetIssues,
  pendingSoundIssues,
  type PendingNarrativeSounds,
  type SiteAssetStatus,
} from "../../tripMap/siteAssets"
import {
  addCharacterFromLibrary,
  addSiteFromLibrary,
  describeAddedSite,
} from "../../tripMap/libraryDraft"
import { TripLibraryDialog, type TripLibraryTab } from "./TripLibraryDialog"
import { useSiteAssetUpload } from "./useSiteAssetUpload"
import { NarrativeSoundsEditor } from "./NarrativeSoundsEditor"
import { TripFlowPanel } from "./TripFlowPanel"
import { TripLayerInspector } from "./TripLayerInspector"
import { DraftInput } from "./DraftField"
import { TripCharacterInspector } from "./TripCharacterInspector"
import { TripKeyItemInspector } from "./TripKeyItemInspector"
import { TripMapItemInspector } from "./TripMapItemInspector"
import { TripRoadsBoard } from "./TripRoadsBoard"
import { TripOutline } from "./TripOutline"
import { TripVerticalMinimap } from "./TripVerticalMinimap"
import { type TrackSelection } from "./TripRouteTrack"
import { TripVanPlayback } from "./TripVanPlayback"

function toLocalInput(ms: number): string {
  const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60_000)
  return d.toISOString().slice(0, 16)
}

function minutesLabel(minutes: number): string {
  return `${Math.round(minutes)} min`
}

function numberOr(value: string): number | undefined {
  if (value.trim() === "") return undefined
  const n = Number(value)
  return Number.isFinite(n) ? n : undefined
}

function SidebarSection({
  title,
  defaultOpen = false,
  open: openProp,
  onOpenChange,
  headerRight,
  children,
}: {
  title: string
  defaultOpen?: boolean
  open?: boolean
  onOpenChange?: (open: boolean) => void
  headerRight?: React.ReactNode
  children: React.ReactNode
}) {
  const [internalOpen, setInternalOpen] = useState(defaultOpen)
  const open = openProp ?? internalOpen
  const setOpen = onOpenChange ?? setInternalOpen
  return (
    <Box borderWidth="1px" borderRadius="md" overflow="hidden">
      <Collapsible.Root lazyMount open={open} onOpenChange={(d) => setOpen(d.open)}>
        <HStack justify="space-between" px="3" py="2" bg="bg.subtle">
          <Collapsible.Trigger asChild>
            <Button
              variant="plain"
              size="xs"
              p="0"
              h="auto"
              flex="1"
              justifyContent="flex-start"
              fontSize="sm"
              fontWeight="semibold"
            >
              {open ? "▾" : "▸"} {title}
            </Button>
          </Collapsible.Trigger>
          {headerRight}
        </HStack>
        <Collapsible.Content>
          <Box p="3" borderTopWidth="1px">
            {children}
          </Box>
        </Collapsible.Content>
      </Collapsible.Root>
    </Box>
  )
}

/**
 * Trip Map editor v1 (M8): route, site pins, inspector, site art published to the
 * CDN, shop and offers picker, projections, fuel curve and gas bill, trip
 * events (ADR 0228) with cost estimates, trip settings, lint, and the sticky
 * File menu (copy, save, export, open, import, reset). Runs no plugin code;
 * only pure `@repo/road-trip-map` modules.
 */
const LINT_DEBOUNCE_MS = 250

/** A site with no preset. Name and slug are typed here; the inspector fills in the rest. */
function BlankSitePopover({
  open,
  onOpenChange,
  onAdd,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onAdd: (name: string, slug: string) => string | null
  children: React.ReactNode
}) {
  const [name, setName] = useState("")
  const [slug, setSlug] = useState("")
  const [slugTouched, setSlugTouched] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const reset = () => {
    setName("")
    setSlug("")
    setSlugTouched(false)
    setError(null)
  }

  const submit = () => {
    const message = onAdd(name, slug)
    if (message) {
      setError(message)
      return
    }
    onOpenChange(false)
    reset()
  }

  return (
    <Popover.Root
      open={open}
      onOpenChange={(details) => {
        onOpenChange(details.open)
        if (details.open) reset()
      }}
      positioning={{ placement: "bottom-start" }}
    >
      <Popover.Anchor asChild>{children}</Popover.Anchor>
      <Popover.Positioner>
        <Popover.Content p="3" minW="240px">
          <Stack gap="2">
            <Field.Root>
              <Field.Label fontSize="xs">Name</Field.Label>
              <Input
                size="sm"
                maxLength={60}
                autoFocus
                value={name}
                placeholder="Roadside diner"
                onChange={(event) => {
                  const next = event.target.value
                  setName(next)
                  if (!slugTouched) setSlug(siteSlugFromName(next))
                  setError(null)
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") submit()
                }}
              />
            </Field.Root>
            <Field.Root invalid={error != null}>
              <Field.Label fontSize="xs">Slug</Field.Label>
              <Input
                size="sm"
                maxLength={64}
                value={slug}
                placeholder="roadside-diner"
                onChange={(event) => {
                  setSlugTouched(true)
                  setSlug(event.target.value)
                  setError(null)
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") submit()
                }}
              />
              {error ? <Field.ErrorText fontSize="xs">{error}</Field.ErrorText> : null}
            </Field.Root>
            <Button size="sm" onClick={submit}>
              Add site
            </Button>
          </Stack>
        </Popover.Content>
      </Popover.Positioner>
    </Popover.Root>
  )
}

type MapSelection = TrackSelection

function selectionStillExists(draft: TripMapInput, selection: MapSelection): boolean {
  if (!selection) return true
  switch (selection.kind) {
    case "site":
      return mapSites(draft).some((s) => s.id === selection.id)
    case "event":
      return mapEvents(draft).some((e) => e.id === selection.id)
    case "route":
      return (draft.routes ?? []).some((r) => r.id === selection.id)
    case "layer":
      return (draft.layers ?? []).some((l) => l.id === selection.id)
    case "map":
      return (draft.maps ?? []).some((m) => m.id === selection.id)
    case "key":
      return (draft.keyItems ?? []).some((k) => k.id === selection.id)
    case "character":
      return (draft.characters ?? []).some((c) => c.id === selection.id)
  }
}

const MOD_SHORTCUT = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform)
  ? "⌘"
  : "Ctrl+"

export function TripMapEditor() {
  const {
    draft,
    setDraft,
    undo,
    redo,
    canUndo,
    canRedo,
  } = useTripMapHistory(loadDraft)
  const [setAside, setSetAside] = useState<string | null>(oldDraft)
  const [selection, setSelection] = useState<MapSelection>(null)
  const [focusedRoute, setFocusedRoute] = useState<string>(MAIN_ROUTE_ID)
  const [departAt, setDepartAt] = useState(() => Date.now())
  const [roomType, setRoomType] = useState<TripRoomType>("radio")
  const [importText, setImportText] = useState("")
  const [importOpen, setImportOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deleteId, setDeleteId] = useState("")
  const [deleting, setDeleting] = useState(false)
  const [savedIds, setSavedIds] = useState<string[]>([])
  const mapsMode = isMapsMode()
  const [costScale, setCostScale] = useState(1)
  const [scaleLocations, setScaleLocations] = useState(false)
  // The map when this drive-minutes edit began. Each keystroke scales from here,
  // so typing 120 doesn't round the pins at 1 and again at 12.
  const scaleFrom = useRef<TripMapInput | null>(null)
  const [walletsTotal, setWalletsTotal] = useState(DEFAULT_PREVIEW_WALLETS)
  const [assetStatus, setAssetStatus] = useState<SiteAssetStatus | null>(null)
  const [pendingSounds, setPendingSounds] = useState<PendingNarrativeSounds>({})
  const { pendingAssets, uploadAsset, discardPending } = useSiteAssetUpload(setDraft)
  const editorRootRef = useRef<HTMLDivElement | null>(null)
  // Set by undo/redo so the next draft commit re-anchors Scale locations.
  const pendingScaleAnchor = useRef(false)

  const undoEdit = useCallback(() => {
    pendingScaleAnchor.current = true
    undo()
  }, [undo])
  const redoEdit = useCallback(() => {
    pendingScaleAnchor.current = true
    redo()
  }, [redo])
  const historyControls = useMemo(
    () => ({ undo: undoEdit, redo: redoEdit }),
    [undoEdit, redoEdit],
  )

  // Drop a selection whose entity disappeared (add → undo, delete, import).
  // After undo/redo, re-anchor Scale locations to the restored draft.
  useEffect(() => {
    setSelection((current) => (selectionStillExists(draft, current) ? current : null))
    if (pendingScaleAnchor.current) {
      pendingScaleAnchor.current = false
      if (scaleLocations) scaleFrom.current = structuredClone(draft)
    }
  }, [draft, scaleLocations])

  // Stable board callbacks: the board's site and event cards are memoized (see stableProps).
  const walletShare = useCallback(
    (cost: number) => walletShareLabel(cost, walletsTotal),
    [walletsTotal],
  )
  const onUploadAsset = useStableCallback((siteId: string, kind: SiteAssetKind, file: File) => {
    void uploadAsset(siteId, kind, file)
  })
  const onDiscardPendingAsset = useStableCallback((siteId: string, kind: SiteAssetKind) =>
    discardPending(siteId, kind),
  )
  const onUpdateSite = useCallback(
    (siteId: string, patch: Partial<TripSiteDraft>) =>
      setDraft((d) => updateSite(d, siteId, patch)),
    [],
  )
  const onRemoveSite = useCallback((siteId: string) => {
    setDraft((d) => removeSite(d, siteId))
    setSelection((s) => (s?.kind === "site" && s.id === siteId ? null : s))
  }, [])
  const onUpdateEvent = useCallback(
    (eventId: string, patch: Partial<TripEventDraft>) =>
      setDraft((d) => updateEvent(d, eventId, patch)),
    [],
  )
  const onRemoveEvent = useCallback((eventId: string) => {
    setDraft((d) => removeEvent(d, eventId))
    setSelection((s) => (s?.kind === "event" && s.id === eventId ? null : s))
  }, [])

  // Full parse (schema + lint + hash) and the localStorage write wait for typing to pause.
  const settledDraft = useDebouncedValue(draft, LINT_DEBOUNCE_MS)
  useEffect(() => saveDraft(settledDraft), [settledDraft])
  useEffect(() => {
    void listSavedTripMaps().then(setSavedIds)
    void fetchSiteAssetStatus().then(setAssetStatus)
  }, [])

  const miles = draftRouteMiles(draft)
  const resolved = useMemo(() => resolvedMap(settledDraft), [settledDraft])
  const parsed = useMemo(
    () => parseDraft(settledDraft, departAt, roomType),
    [settledDraft, departAt, roomType],
  )
  const projection = useMemo(
    () => (resolved ? projectTrip(resolved, departAt) : null),
    [resolved, departAt],
  )
  const arrivals = useMemo(
    () => (resolved ? siteArrivalEstimates(resolved, departAt) : null),
    [resolved, departAt],
  )
  const eventArrivals = useMemo(
    () => (resolved ? eventArrivalEstimates(resolved, departAt) : null),
    [resolved, departAt],
  )
  const fuel = useMemo(
    () => (resolved ? projectFuel(resolved, costScale) : null),
    [resolved, costScale],
  )
  const outline = useMemo(() => (resolved ? describeTripFlow(resolved) : null), [resolved])
  const [scrollNonce, setScrollNonce] = useState(0)
  const [hiddenLayers, setHiddenLayers] = useState<Set<string>>(() => new Set())
  const [blankSiteOpen, setBlankSiteOpen] = useState(false)
  /** The saved-map picker (ADR 0296): what it opens on, and where a site will go. */
  const [library, setLibrary] = useState<{
    tab: TripLibraryTab
    placement?: InsertPlacement
  } | null>(null)
  const [referenceOpen, setReferenceOpen] = useState(false)
  const toggleLayerVisibility = (layerId: string) => {
    setHiddenLayers((prev) => {
      const next = new Set(prev)
      if (next.has(layerId)) next.delete(layerId)
      else next.add(layerId)
      return next
    })
  }
  const selectedEventId = selection?.kind === "event" ? selection.id : null
  const fuelEvents = mapEvents(draft).filter((e) => eventTrigger(e) === "fuel")
  const selectedLayer =
    selection?.kind === "layer" ? draft.layers?.find((l) => l.id === selection.id) : undefined
  const selectedMap =
    selection?.kind === "map" ? draft.maps?.find((m) => m.id === selection.id) : undefined
  const selectedKey =
    selection?.kind === "key" ? draft.keyItems?.find((key) => key.id === selection.id) : undefined
  const selectedCharacter =
    selection?.kind === "character"
      ? draft.characters?.find((character) => character.id === selection.id)
      : undefined
  const selectAndScroll = (next: TrackSelection) => {
    setSelection(next)
    setScrollNonce((n) => n + 1)
  }
  // One set of insert actions for the timeline click panel and the board's gap "+ Insert".
  const insertBlankSite = useStableCallback(
    (input: { name: string; slug: string }, placement: InsertPlacement) => {
      const res = addBlankSite(draft, input, placement)
      if (!res.ok) return res.error
      setDraft(res.draft)
      selectAndScroll({ kind: "site", id: res.siteId })
      return null
    },
  )
  const insertSitePreset = useStableCallback((preset: SitePreset, placement: InsertPlacement) => {
    const next = addSiteFromPreset(draft, preset, placement)
    setDraft(next.draft)
    selectAndScroll({ kind: "site", id: next.siteId })
  })
  const insertSavedSite = useCallback(
    (placement: InsertPlacement) => setLibrary({ tab: "sites", placement }),
    [],
  )
  const addLibrarySite = (entry: LibrarySite) => {
    const next = addSiteFromLibrary(draft, entry, library?.placement)
    setDraft(next.draft)
    selectAndScroll({ kind: "site", id: next.siteId })
    setLibrary(null)
    toaster.create({
      ...describeAddedSite(entry, next),
      type: next.skipped.length > 0 ? "warning" : "success",
    })
  }
  const addLibraryCharacter = (entry: LibraryCharacter) => {
    const next = addCharacterFromLibrary(draft, entry)
    setDraft(next.draft)
    setSelection({ kind: "character", id: next.characterId })
    setLibrary(null)
    toaster.create({ title: `Added ${entry.name}`, type: "success" })
  }
  const insertEvent = useStableCallback((starterId: string, placement: InsertPlacement) => {
    const next = addEventFromStarter(draft, starterId, placement)
    setDraft(next.draft)
    selectAndScroll({ kind: "event", id: next.eventId })
  })
  const insertBranch = useStableCallback((placement: InsertPlacement) => {
    const next = addAltRoute(draft, placement.mile ?? 0)
    setDraft(next.draft)
    selectAndScroll({ kind: "route", id: next.routeId })
  })
  const insertActions = useMemo<TripInsertActions>(
    () => ({
      onInsertBlankSite: insertBlankSite,
      onInsertSitePreset: insertSitePreset,
      onInsertSavedSite: insertSavedSite,
      onInsertEvent: insertEvent,
      onInsertBranch: insertBranch,
    }),
    [insertBlankSite, insertSitePreset, insertSavedSite, insertEvent, insertBranch],
  )
  const selectSite = (siteId: string | null) => {
    selectAndScroll(siteId ? { kind: "site", id: siteId } : null)
  }
  const selectEvent = (eventId: string | null) => {
    selectAndScroll(eventId ? { kind: "event", id: eventId } : null)
  }
  const assetIssues = [
    ...pendingAssetIssues(draft, pendingAssets),
    ...pendingSoundIssues(pendingSounds),
  ]
  const issues = [...assetIssues, ...parsed.issues]
  const errors = issues.filter((i) => i.severity === "error")
  const warnings = issues.filter((i) => i.severity === "warning")
  const exportBlocked = assetIssues.length > 0

  const copyJson = async () => {
    await navigator.clipboard.writeText(mapJson(draft))
    toaster.create({
      title: "Copied map JSON",
      description:
        errors.length > 0 ? "The map still has lint errors; the plugin will reject it." : undefined,
      type: errors.length > 0 ? "warning" : "success",
    })
  }

  const exportOverview = () => {
    if (!resolved) return
    const offerInfo = new Map(
      offerCatalogFor(draft).map((o) => [
        o.definitionId,
        {
          name: o.name,
          icon: o.icon,
          ...(o.description ? { description: o.description } : {}),
          coinValue: o.coinValue,
          ...(o.outsideShopNote ? { note: o.outsideShopNote } : {}),
        },
      ]),
    )
    const filename = `${draft.id}-overview.html`
    const html = renderTripOverviewHtml(resolved, offerInfo, warnings)
    downloadTripOverview(filename, html)
    toaster.create({ title: `Exported ${filename}`, type: "success" })
  }

  const saveFile = async () => {
    const result = await saveTripMapFile(draft.id, mapJson(draft))
    toaster.create({
      title: result.ok ? `Saved maps/${draft.id}.json` : "Save failed",
      description: result.ok ? undefined : result.message,
      type: result.ok ? "success" : "error",
    })
    if (result.ok) setSavedIds(await listSavedTripMaps())
  }

  const openDeleteDialog = () => {
    setDeleteId(savedIds.includes(draft.id) ? draft.id : (savedIds[0] ?? ""))
    setDeleteOpen(true)
  }

  const confirmDeleteMap = async () => {
    if (!deleteId || deleting) return
    setDeleting(true)
    try {
      const result = await deleteTripMapFile(deleteId)
      if (result.ok) {
        toaster.create({ title: `Deleted ${deleteId}`, type: "success" })
        setSavedIds(await listSavedTripMaps())
        setDeleteOpen(false)
        setDeleteId("")
        return
      }
      toaster.create({
        title: "Delete failed",
        description: result.message,
        type: "error",
      })
      if (result.status === 404) setSavedIds(await listSavedTripMaps())
    } finally {
      setDeleting(false)
    }
  }

  const importJson = (text: string): boolean => {
    try {
      const read = readDraft(JSON.parse(text))
      if (!read.ok) {
        toaster.create({ title: "Can't open that map", description: read.error, type: "error" })
        return false
      }
      setDraft(read.draft)
      setSelection(null)
      setImportText("")
      return true
    } catch (error) {
      toaster.create({ title: "Not valid JSON", description: String(error), type: "error" })
      return false
    }
  }

  // Bubble phase so focused DraftInput / click-to-edit fields can stopPropagation
  // after discarding uncommitted text (or undoing themselves). preventDefault still
  // cancels the browser's number-input step.
  useEffect(() => {
    const root = editorRootRef.current
    if (!root) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (isUndoKey(event)) {
        event.preventDefault()
        undoEdit()
        return
      }
      if (isRedoKey(event)) {
        event.preventDefault()
        redoEdit()
      }
    }
    root.addEventListener("keydown", onKeyDown)
    return () => root.removeEventListener("keydown", onKeyDown)
  }, [undoEdit, redoEdit])

  return (
    <TripMapHistoryContext.Provider value={historyControls}>
    <Stack gap="4" ref={editorRootRef}>
      <HStack
        justify="space-between"
        align="center"
        flexWrap="wrap"
        gap="2"
        position="sticky"
        top="0"
        zIndex="sticky"
        bg="bg"
        py="2"
        borderBottomWidth="1px"
      >
        <HStack gap="3" flexWrap="wrap">
          <Heading size="md">Trip map editor</Heading>
          <Badge
            colorPalette={errors.length > 0 ? "red" : warnings.length > 0 ? "yellow" : "green"}
          >
            {errors.length} errors · {warnings.length} warnings
          </Badge>
        </HStack>
        <HStack gap="2" flexWrap="wrap">
          <Button
            size="sm"
            variant="subtle"
            disabled={!canUndo}
            aria-label={`Undo (${MOD_SHORTCUT}Z)`}
            title={`Undo (${MOD_SHORTCUT}Z)`}
            onClick={undoEdit}
          >
            <Icon as={Undo2} boxSize="4" />
            Undo
          </Button>
          <Button
            size="sm"
            variant="subtle"
            disabled={!canRedo}
            aria-label={`Redo (${MOD_SHORTCUT}Shift+Z)`}
            title={`Redo (${MOD_SHORTCUT}Shift+Z)`}
            onClick={redoEdit}
          >
            <Icon as={Redo2} boxSize="4" />
            Redo
          </Button>
          <Menu.Root>
            <Menu.Trigger asChild>
              <Button size="sm" variant="subtle">
                <Icon as={FolderOpen} boxSize="4" />
                File
                <Icon as={ChevronDown} boxSize="3.5" />
              </Button>
            </Menu.Trigger>
            <Portal>
              <Menu.Positioner>
                <Menu.Content minW="220px" maxH="360px" overflowY="auto">
                  <Menu.ItemGroup>
                    <Menu.ItemGroupLabel>Open</Menu.ItemGroupLabel>
                    {savedIds.length === 0 ? (
                      <Menu.Item value="open-empty" disabled>
                        No saved maps
                      </Menu.Item>
                    ) : (
                      savedIds.map((id) => (
                        <Menu.Item
                          key={id}
                          value={`open:${id}`}
                          onClick={() => {
                            void loadSavedTripMap(id).then((text) => text && importJson(text))
                          }}
                        >
                          {id}.json
                        </Menu.Item>
                      ))
                    )}
                  </Menu.ItemGroup>
                  <Menu.Separator />
                  <Menu.Item value="import" onClick={() => setImportOpen(true)}>
                    <Icon as={ClipboardPaste} boxSize="4" />
                    Import JSON…
                  </Menu.Item>
                  <Menu.Separator />
                  <Menu.Item
                    value="copy-json"
                    disabled={exportBlocked}
                    title={exportBlocked ? "Finish or discard uploads first" : undefined}
                    onClick={() => void copyJson()}
                  >
                    <Icon as={ClipboardCopy} boxSize="4" />
                    Copy JSON
                  </Menu.Item>
                  <Menu.Item
                    value="save"
                    disabled={exportBlocked}
                    title={exportBlocked ? "Finish or discard uploads first" : undefined}
                    onClick={() => void saveFile()}
                  >
                    <Icon as={Save} boxSize="4" />
                    Save maps/{draft.id}.json
                  </Menu.Item>
                  <Menu.Item
                    value="export-overview"
                    disabled={!resolved}
                    title={!resolved ? "Fix schema errors to export an overview." : undefined}
                    onClick={exportOverview}
                  >
                    <Icon as={FileDown} boxSize="4" />
                    Export overview
                  </Menu.Item>
                  <Menu.Separator />
                  {mapsMode ? (
                    <Menu.Item
                      value="delete-map"
                      color="fg.error"
                      disabled={savedIds.length === 0}
                      _hover={{ bg: "bg.error", color: "fg.error" }}
                      onClick={openDeleteDialog}
                    >
                      <Icon as={Trash2} boxSize="4" />
                      Delete map…
                    </Menu.Item>
                  ) : null}
                  <Menu.Item
                    value="reset-map"
                    color="fg.error"
                    _hover={{ bg: "bg.error", color: "fg.error" }}
                    onClick={() => {
                      if (
                        !window.confirm(
                          "Clear every site, event, route, layer, map, and key item? Trip and van settings stay.",
                        )
                      ) {
                        return
                      }
                      setDraft((current) => ({
                        ...current,
                        stops: [],
                        routes: undefined,
                        layers: undefined,
                        maps: undefined,
                        keyItems: undefined,
                      }))
                      setSelection(null)
                      setHiddenLayers(new Set())
                    }}
                  >
                    <Icon as={RotateCcw} boxSize="4" />
                    Reset map
                  </Menu.Item>
                </Menu.Content>
              </Menu.Positioner>
            </Portal>
          </Menu.Root>
        </HStack>
      </HStack>

      {setAside ? (
        <HStack
          gap="3"
          wrap="wrap"
          borderWidth="1px"
          borderColor="orange.emphasized"
          bg="orange.subtle"
          borderRadius="md"
          px="3"
          py="2"
        >
          <Text fontSize="sm" flex="1" minW="240px">
            Your last draft was in an older format that no longer opens, so this is the sample map.
          </Text>
          <Button
            size="xs"
            variant="outline"
            onClick={() => downloadText("old-trip-map-draft.json", setAside)}
          >
            Download old draft
          </Button>
          <Button
            size="xs"
            variant="ghost"
            onClick={() => {
              forgetOldDraft()
              setSetAside(null)
            }}
          >
            Discard it
          </Button>
        </HStack>
      ) : null}

      <SidebarSection
        title="Trip"
        headerRight={
          <Text fontSize="xs" color="fg.muted">
            {draft.title || draft.id} · {draft.route.driveMinutes} min
          </Text>
        }
      >
        <SimpleGrid columns={{ base: 2, md: 6 }} gap="3">
          <Field.Root>
            <Field.Label fontSize="xs">Map id</Field.Label>
            <DraftInput
              size="sm"
              value={draft.id}
              onCommit={(id) => setDraft((current) => ({ ...current, id }))}
            />
          </Field.Root>
          <Field.Root>
            <Field.Label fontSize="xs">Title</Field.Label>
            <DraftInput
              size="sm"
              value={draft.title}
              onCommit={(title) => setDraft((current) => ({ ...current, title }))}
            />
          </Field.Root>
          <Field.Root>
            <Field.Label fontSize="xs">Drive minutes</Field.Label>
            <Input
              size="sm"
              type="number"
              value={draft.route.driveMinutes}
              title={
                scaleLocations
                  ? "Sites, events, and side roads keep their place along the drive. Stop lengths stay the same."
                  : undefined
              }
              onFocus={() => {
                if (scaleLocations) scaleFrom.current = structuredClone(draft)
              }}
              onChange={(e) => {
                const next = Number(e.target.value)
                if (!scaleLocations) {
                  setDraft(updateRoute(draft, { driveMinutes: next }))
                  return
                }
                if (!Number.isFinite(next) || next <= 0) return
                const result = scaleTripDrive(scaleFrom.current ?? draft, next)
                if (!result.ok) {
                  toaster.create({
                    title: "Can't scale locations",
                    description: result.error,
                    type: "error",
                  })
                  return
                }
                setDraft(result.draft)
              }}
            />
            <Field.Root>
              <Checkbox.Root
                size="sm"
                checked={scaleLocations}
                onCheckedChange={(details) => {
                  const on = details.checked === true
                  setScaleLocations(on)
                  scaleFrom.current = on ? structuredClone(draft) : null
                }}
              >
                <Checkbox.HiddenInput />
                <Checkbox.Control>
                  <Checkbox.Indicator />
                </Checkbox.Control>
                <Checkbox.Label fontSize="xs">Scale locations</Checkbox.Label>
              </Checkbox.Root>
            </Field.Root>
          </Field.Root>
          <Field.Root>
            <Field.Label fontSize="xs">Deadline (optional)</Field.Label>
            <Input
              size="sm"
              type="datetime-local"
              value={draft.route.deadlineAt ? toLocalInput(Date.parse(draft.route.deadlineAt)) : ""}
              onChange={(e) =>
                setDraft(
                  updateRoute(draft, {
                    deadlineAt: e.target.value ? new Date(e.target.value).toISOString() : undefined,
                  }),
                )
              }
            />
          </Field.Root>
          <Field.Root>
            <Field.Label fontSize="xs">Planned departure</Field.Label>
            <Input
              size="sm"
              type="datetime-local"
              value={toLocalInput(departAt)}
              onChange={(e) => e.target.value && setDepartAt(new Date(e.target.value).getTime())}
            />
          </Field.Root>
          <Field.Root>
            <Field.Label fontSize="xs">Room type</Field.Label>
            <NativeSelect.Root size="sm">
              <NativeSelect.Field
                value={roomType}
                onChange={(e) => setRoomType(e.target.value as TripRoomType)}
              >
                {TRIP_ROOM_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {type[0]!.toUpperCase() + type.slice(1)}
                  </option>
                ))}
              </NativeSelect.Field>
              <NativeSelect.Indicator />
            </NativeSelect.Root>
          </Field.Root>
          <Field.Root>
            <Field.Label fontSize="xs">Funds</Field.Label>
            <NativeSelect.Root size="sm">
              <NativeSelect.Field
                value={draft.tuning?.funds?.mode ?? "automatic"}
                onChange={(e) =>
                  setDraft(
                    updateFunds(draft, { mode: e.target.value as "automatic" | "voluntary" }),
                  )
                }
              >
                <option value="automatic">Automatic (split by wealth)</option>
                <option value="voluntary">Voluntary (chip-in pool)</option>
              </NativeSelect.Field>
              <NativeSelect.Indicator />
            </NativeSelect.Root>
          </Field.Root>
          <Field.Root>
            <Field.Label fontSize="xs">Pool window minutes</Field.Label>
            <Input
              size="sm"
              type="number"
              placeholder="3"
              disabled={(draft.tuning?.funds?.mode ?? "automatic") !== "voluntary"}
              value={draft.tuning?.funds?.windowMinutes ?? ""}
              onChange={(e) =>
                setDraft(updateFunds(draft, { windowMinutes: numberOr(e.target.value) }))
              }
            />
          </Field.Root>
          <Field.Root>
            <Field.Label fontSize="xs">Preview cost scale</Field.Label>
            <Input
              size="sm"
              type="number"
              step="0.1"
              min="0"
              value={costScale}
              onChange={(e) => setCostScale(Math.max(0, numberOr(e.target.value) ?? 1))}
            />
          </Field.Root>
          <Field.Root>
            <Field.Label fontSize="xs">Room wallets (estimate)</Field.Label>
            <Input
              size="sm"
              type="number"
              step="100"
              min="0"
              value={walletsTotal}
              onChange={(e) =>
                setWalletsTotal(Math.max(0, numberOr(e.target.value) ?? DEFAULT_PREVIEW_WALLETS))
              }
            />
            <Field.HelperText fontSize="xs">
              Total coins across travelers when costs hit. Default: 12 × 500.
            </Field.HelperText>
          </Field.Root>
        </SimpleGrid>
        <Box mt="4">
          <NarrativeSoundsEditor
            scope="trip"
            sounds={draft.narrativeSounds ?? []}
            assetStatus={assetStatus}
            pendingSounds={pendingSounds}
            setPendingSounds={setPendingSounds}
            onChange={(narrativeSounds) => setDraft((d) => ({ ...d, narrativeSounds }))}
          />
        </Box>
      </SidebarSection>

      <SidebarSection
        title="Van"
        headerRight={
          <Text fontSize="xs" color="fg.muted">
            {draft.route.baseMph ?? 55} mph · {draft.route.tanksPerTrip ?? 1.8} tanks
          </Text>
        }
      >
        <Stack gap="3">
          <SimpleGrid columns={{ base: 2, md: 6 }} gap="3">
            <Field.Root>
              <Field.Label fontSize="xs">Base mph</Field.Label>
              <Input
                size="sm"
                type="number"
                value={draft.route.baseMph ?? 55}
                onChange={(e) => setDraft(updateRoute(draft, { baseMph: Number(e.target.value) }))}
              />
            </Field.Root>
            <Field.Root>
              <Field.Label fontSize="xs">Tanks per trip</Field.Label>
              <Input
                size="sm"
                type="number"
                step="0.1"
                placeholder="1.6"
                value={draft.route.tanksPerTrip ?? ""}
                onChange={(e) =>
                  setDraft(updateRoute(draft, { tanksPerTrip: numberOr(e.target.value) }))
                }
              />
            </Field.Root>
            <Field.Root>
              <Field.Label fontSize="xs">Tank gallons</Field.Label>
              <Input
                size="sm"
                type="number"
                placeholder="15"
                value={draft.tuning?.tankGallons ?? ""}
                onChange={(e) =>
                  setDraft(updateTuning(draft, { tankGallons: numberOr(e.target.value) }))
                }
              />
            </Field.Root>
            <Field.Root>
              <Field.Label fontSize="xs">Low fuel %</Field.Label>
              <Input
                size="sm"
                type="number"
                placeholder="15"
                value={
                  draft.tuning?.lowFuelPct !== undefined
                    ? Math.round(draft.tuning.lowFuelPct * 100)
                    : ""
                }
                onChange={(e) => {
                  const pct = numberOr(e.target.value)
                  setDraft(
                    updateTuning(draft, { lowFuelPct: pct === undefined ? undefined : pct / 100 }),
                  )
                }}
              />
            </Field.Root>
          </SimpleGrid>
          <TripVanPlayback draft={draft} onChange={setDraft} />
        </Stack>
      </SidebarSection>

      <HStack gap="2" flexWrap="wrap">
        <BlankSitePopover
          open={blankSiteOpen}
          onOpenChange={setBlankSiteOpen}
          onAdd={(name, slug) => {
            const result = addBlankSite(draft, { name, slug })
            if (!result.ok) return result.error
            setDraft(result.draft)
            selectSite(result.siteId)
            return null
          }}
        >
          <Box display="inline-block">
            <Menu.Root>
              <Menu.Trigger asChild>
                <Button size="sm" variant="subtle" colorPalette="blue">
                  <Icon as={MapPin} boxSize="4" />
                  Add site
                  <Icon as={ChevronDown} boxSize="3.5" />
                </Button>
              </Menu.Trigger>
              <Portal>
                <Menu.Positioner>
                  <Menu.Content minW="200px">
                    <Menu.Item value="blank-site" onClick={() => setBlankSiteOpen(true)}>
                      📍 Blank site…
                    </Menu.Item>
                    <Menu.Item value="saved-site" onClick={() => setLibrary({ tab: "sites" })}>
                      📚 From a saved map…
                    </Menu.Item>
                    <Menu.Separator />
                    <Menu.ItemGroup>
                      <Menu.ItemGroupLabel>Presets</Menu.ItemGroupLabel>
                      {GENERIC_SITE_PRESETS.map((preset) => (
                        <Menu.Item
                          key={preset.id}
                          value={`preset:${preset.id}`}
                          onClick={() => {
                            const next = addSiteFromPreset(draft, preset)
                            setDraft(next.draft)
                            selectSite(next.siteId)
                          }}
                        >
                          {preset.site.icon} {preset.label}
                        </Menu.Item>
                      ))}
                    </Menu.ItemGroup>
                  </Menu.Content>
                </Menu.Positioner>
              </Portal>
            </Menu.Root>
          </Box>
        </BlankSitePopover>

        <Menu.Root>
          <Menu.Trigger asChild>
            <Button size="sm" variant="subtle">
              <Icon as={GitBranch} boxSize="4" />
              Add branch
              <Icon as={ChevronDown} boxSize="3.5" />
            </Button>
          </Menu.Trigger>
          <Portal>
            <Menu.Positioner>
              <Menu.Content minW="170px">
                <Menu.Item
                  value="route"
                  onClick={() => {
                    const next = addAltRoute(draft)
                    setDraft(next.draft)
                    setSelection({ kind: "route", id: next.routeId })
                  }}
                >
                  🛣️ Route
                </Menu.Item>
                <Menu.Item
                  value="layer"
                  onClick={() => {
                    const next = addLayer(draft)
                    setDraft(next.draft)
                    setSelection({ kind: "layer", id: next.layerId })
                  }}
                >
                  🗺️ Layer
                </Menu.Item>
                <Menu.Item
                  value="map"
                  onClick={() => {
                    const next = addTripMap(draft)
                    setDraft(next.draft)
                    setSelection({ kind: "map", id: next.mapId })
                  }}
                >
                  🧭 Map
                </Menu.Item>
                <Menu.Item
                  value="key"
                  disabled={(draft.keyItems?.length ?? 0) >= 16}
                  onClick={() => {
                    const next = addKeyItem(draft)
                    setDraft(next.draft)
                    setSelection({ kind: "key", id: next.keyId })
                  }}
                >
                  🔑 Key
                </Menu.Item>
                <Menu.Item
                  value="character"
                  disabled={(draft.characters?.length ?? 0) >= TRIP_CHARACTERS_MAX}
                  onClick={() => {
                    const next = addCharacter(draft)
                    setDraft(next.draft)
                    setSelection({ kind: "character", id: next.characterId })
                  }}
                >
                  🗣️ Character
                </Menu.Item>
                <Menu.Item
                  value="saved-character"
                  disabled={(draft.characters?.length ?? 0) >= TRIP_CHARACTERS_MAX}
                  onClick={() => setLibrary({ tab: "characters" })}
                >
                  📚 Character from a saved map…
                </Menu.Item>
              </Menu.Content>
            </Menu.Positioner>
          </Portal>
        </Menu.Root>

        <Menu.Root>
          <Menu.Trigger asChild>
            <Button size="sm" variant="subtle">
              <Icon as={Zap} boxSize="4" />
              Add event
              <Icon as={ChevronDown} boxSize="3.5" />
            </Button>
          </Menu.Trigger>
          <Portal>
            <Menu.Positioner>
              <Menu.Content minW="200px">
                {EVENT_STARTER_BUTTONS.map((starter) => (
                  <Menu.Item
                    key={starter.id}
                    value={`event:${starter.id}`}
                    disabled={starter.fuel && hasFuelEvent(draft)}
                    onClick={() => {
                      const next = addEventFromStarter(draft, starter.id)
                      setDraft(next.draft)
                      selectEvent(next.eventId)
                    }}
                  >
                    <Stack gap="0">
                      <Text fontSize="sm">
                        {starter.icon} {starter.label}
                      </Text>
                      <Text fontSize="xs" color="fg.muted">
                        {starter.help}
                      </Text>
                    </Stack>
                  </Menu.Item>
                ))}
              </Menu.Content>
            </Menu.Positioner>
          </Portal>
        </Menu.Root>

        {fuelEvents.map((event) => (
          <Button
            key={event.id}
            size="xs"
            variant={event.id === selectedEventId ? "solid" : "ghost"}
            title="Fires when the tank runs dry, so it isn't on the track"
            onClick={() => selectEvent(event.id)}
          >
            ⛽ Edit {event.icon} {event.name}
          </Button>
        ))}
      </HStack>

      <TripOutline
        draft={draft}
        resolved={resolved}
        selection={selection}
        hiddenLayers={hiddenLayers}
        rootRef={editorRootRef}
        fuel={fuel}
        routeMiles={miles}
        onSelect={selectAndScroll}
        onMoveSite={(siteId, mile) => setDraft((d) => moveSite(d, siteId, mile))}
        onMoveEvent={(eventId, mile) => setDraft((d) => moveEvent(d, eventId, mile))}
        onMoveFork={(routeId, mile) => setDraft((d) => moveRouteFork(d, routeId, mile))}
        onMoveEnd={(routeId, mile) => setDraft((d) => moveRouteEnd(d, routeId, mile))}
        insertActions={insertActions}
        focusedRoute={focusedRoute}
      />

      <Box display="flex" alignItems="flex-start" gap="4">
      <SimpleGrid flex="1" minW="0" columns={{ base: 1, lg: 3 }} gap="4" alignItems="start">
        <Box gridColumn={{ lg: "span 2" }}>
          <TripRoadsBoard
            draft={draft}
            resolved={resolved}
            outline={outline}
            selection={selection}
            hiddenLayers={hiddenLayers}
            scrollNonce={scrollNonce}
            arrivals={arrivals}
            eventArrivals={eventArrivals}
            fuel={fuel}
            costScale={costScale}
            walletShare={walletShare}
            assetStatus={assetStatus}
            pendingAssets={pendingAssets}
            pendingSounds={pendingSounds}
            setPendingSounds={setPendingSounds}
            onUploadAsset={onUploadAsset}
            onDiscardPendingAsset={onDiscardPendingAsset}
            onSelect={setSelection}
            onUpdateSite={onUpdateSite}
            onRemoveSite={onRemoveSite}
            onUpdateEvent={onUpdateEvent}
            onRemoveEvent={onRemoveEvent}
            onUpdateRoute={(routeId, patch) => setDraft((d) => updateAltRoute(d, routeId, patch))}
            onRemoveRoute={(routeId) => {
              setDraft((d) => removeAltRoute(d, routeId))
              if (selection?.kind === "route" && selection.id === routeId) setSelection(null)
            }}
            onInsertBlankSite={insertActions.onInsertBlankSite}
            onInsertSitePreset={insertActions.onInsertSitePreset}
            onInsertSavedSite={insertActions.onInsertSavedSite}
            onInsertEvent={insertActions.onInsertEvent}
            onFocusedRouteChange={setFocusedRoute}
          />
        </Box>

        <Box
          position={{ lg: "sticky" }}
          top={{ lg: "calc(60px + var(--trip-mini-h, 0px) + var(--trip-mini-gap, 0px))" }}
          maxH={{ lg: "calc(100vh - 76px - var(--trip-mini-h, 0px) - var(--trip-mini-gap, 0px))" }}
          overflowY={{ lg: "auto" }}
          pr={{ lg: "1" }}
          minH="0"
        >
          <Stack gap="3">
          <SidebarSection
            title={`Layers (${draft.layers?.length ?? 0})`}
            defaultOpen={(draft.layers?.length ?? 0) > 0}
            headerRight={
                <HStack gap="1">
                  {(draft.layers?.length ?? 0) > 1 ? (
                    <Button
                      size="2xs"
                      variant="ghost"
                      onClick={() => {
                        const allLayers = draft.layers ?? []
                        const allHidden = allLayers.every((l) => hiddenLayers.has(l.id))
                        setHiddenLayers(allHidden ? new Set() : new Set(allLayers.map((l) => l.id)))
                      }}
                    >
                      {(draft.layers ?? []).every((l) => hiddenLayers.has(l.id))
                        ? "Show all"
                        : "Hide all"}
                    </Button>
                  ) : null}
                  <Button
                    size="2xs"
                    variant="ghost"
                    onClick={() => {
                      const next = addLayer(draft)
                      setDraft(next.draft)
                      setSelection({ kind: "layer", id: next.layerId })
                    }}
                  >
                    + Add
                  </Button>
                </HStack>
              }
            >
              {(draft.layers?.length ?? 0) === 0 ? (
                <Text fontSize="xs" color="fg.muted">
                  A layer hides a group of stops and events until something unlocks it. Stops the van
                  has already passed when it unlocks are missed.
                </Text>
              ) : (
                <Stack gap="1">
                  {(draft.layers ?? []).map((layer) => {
                  const isHidden = hiddenLayers.has(layer.id)
                  const isSelected =
                    selection?.kind === "layer" && selection.id === layer.id
                  const count =
                    mapSites(draft).filter((s) => s.layer === layer.id).length +
                    mapEvents(draft).filter((e) => e.layer === layer.id).length
                  return (
                    <HStack
                      key={layer.id}
                      gap="2"
                      px="1.5"
                      py="1"
                      borderRadius="sm"
                      bg={isSelected ? "purple.subtle" : undefined}
                      opacity={isHidden ? 0.55 : 1}
                    >
                      <Button
                        size="2xs"
                        variant={isHidden ? "ghost" : "subtle"}
                        w="26px"
                        minW="26px"
                        px="0"
                        title={isHidden ? `Show ${layer.name}` : `Hide ${layer.name}`}
                        aria-label={isHidden ? `Show ${layer.name}` : `Hide ${layer.name}`}
                        onClick={() => toggleLayerVisibility(layer.id)}
                      >
                        {isHidden ? "◌" : "👁"}
                      </Button>
                      <Text
                        fontSize="xs"
                        fontWeight={isSelected ? "semibold" : "medium"}
                        flex="1"
                        truncate
                        cursor="pointer"
                        color="purple.fg"
                        onClick={() => setSelection({ kind: "layer", id: layer.id })}
                      >
                        {layer.icon} {layer.name}
                      </Text>
                      <Text fontSize="2xs" color="fg.muted">
                        {count}
                      </Text>
                    </HStack>
                  )
                })}
                </Stack>
              )}
            </SidebarSection>

          <SidebarSection
            title={`Maps (${draft.maps?.length ?? 0})`}
            defaultOpen={(draft.maps?.length ?? 0) > 0}
            headerRight={
              <Button
                size="2xs"
                variant="ghost"
                onClick={() => {
                  const next = addTripMap(draft)
                  setDraft(next.draft)
                  setSelection({ kind: "map", id: next.mapId })
                }}
              >
                + Add
              </Button>
            }
          >
            {(draft.maps?.length ?? 0) === 0 ? (
              <Text fontSize="xs" color="fg.muted">
                A map is an item a shop can sell. Using one unlocks every layer that opts into it.
              </Text>
            ) : (
              <Stack gap="1">
                {(draft.maps ?? []).map((item) => (
                  <Button
                    key={item.id}
                    size="xs"
                    variant="ghost"
                    justifyContent="flex-start"
                    px="1.5"
                    onClick={() => setSelection({ kind: "map", id: item.id })}
                  >
                    <Text truncate>
                      {item.icon} {item.name}
                    </Text>
                  </Button>
                ))}
              </Stack>
            )}
          </SidebarSection>

          <SidebarSection
            title={`Key items (${draft.keyItems?.length ?? 0})`}
            defaultOpen={(draft.keyItems?.length ?? 0) > 0}
            headerRight={
              <Button
                size="2xs"
                variant="ghost"
                disabled={(draft.keyItems?.length ?? 0) >= 16}
                onClick={() => {
                  const next = addKeyItem(draft)
                  setDraft(next.draft)
                  setSelection({ kind: "key", id: next.keyId })
                }}
              >
                + Add
              </Button>
            }
          >
            {(draft.keyItems?.length ?? 0) === 0 ? (
              <Text fontSize="xs" color="fg.muted">
                A key item rides in the van and is checked by conditions on stops, shops, and
                outcomes. The van holds each one once.
              </Text>
            ) : (
              <Stack gap="1">
                {(draft.keyItems ?? []).map((item) => (
                  <Button
                    key={item.id}
                    size="xs"
                    variant="ghost"
                    justifyContent="flex-start"
                    px="1.5"
                    onClick={() => setSelection({ kind: "key", id: item.id })}
                  >
                    <Text truncate>
                      {item.icon} {item.name}
                    </Text>
                  </Button>
                ))}
              </Stack>
            )}
          </SidebarSection>

          <SidebarSection
            title={`Characters (${draft.characters?.length ?? 0})`}
            defaultOpen={(draft.characters?.length ?? 0) > 0}
            headerRight={
              <HStack gap="0">
                <Button
                  size="2xs"
                  variant="ghost"
                  disabled={(draft.characters?.length ?? 0) >= TRIP_CHARACTERS_MAX}
                  aria-label="Add a character from a saved map"
                  title="Copy a character from a saved map"
                  onClick={() => setLibrary({ tab: "characters" })}
                >
                  + From map
                </Button>
                <Button
                  size="2xs"
                  variant="ghost"
                  disabled={(draft.characters?.length ?? 0) >= TRIP_CHARACTERS_MAX}
                  onClick={() => {
                    const next = addCharacter(draft)
                    setDraft(next.draft)
                    setSelection({ kind: "character", id: next.characterId })
                  }}
                >
                  + Add
                </Button>
              </HStack>
            }
          >
            {(draft.characters?.length ?? 0) === 0 ? (
              <Text fontSize="xs" color="fg.muted">
                Characters speak story-beat dialogue as speech bubbles in chat. Pick one as the
                Speaker on a beat.
              </Text>
            ) : (
              <Stack gap="1">
                {(draft.characters ?? []).map((character) => (
                  <Button
                    key={character.id}
                    size="xs"
                    variant="ghost"
                    justifyContent="flex-start"
                    px="1.5"
                    onClick={() => setSelection({ kind: "character", id: character.id })}
                  >
                    <Text truncate>
                      {character.icon} {character.name}
                    </Text>
                  </Button>
                ))}
              </Stack>
            )}
          </SidebarSection>

          <SidebarSection
            title="Reference"
            open={referenceOpen}
            onOpenChange={setReferenceOpen}
            headerRight={
              issues.length > 0 ? (
                <Badge size="sm" colorPalette="orange">
                  {issues.length} lint
                </Badge>
              ) : null
            }
          >
            <Stack gap="3">
              <SidebarSection title="Flow" defaultOpen>
                <TripFlowPanel
                  outline={outline}
                  onSelectRoute={(id) => setSelection({ kind: "route", id })}
                  onSelectLayer={(id) => setSelection({ kind: "layer", id })}
                  onSelectMap={(id) => setSelection({ kind: "map", id })}
                  onSelectKey={(id) => setSelection({ kind: "key", id })}
                />
              </SidebarSection>

              <SidebarSection title="Projections (main road)">
            {projection ? (
              <Stack gap="1" fontSize="sm">
                <Text>
                  {projection.routeMiles.toFixed(1)} mi · {minutesLabel(projection.driveMinutes)}{" "}
                  driving
                </Text>
                <Text>Skip every optional stop: {minutesLabel(projection.fastestMinutes)}</Text>
                <Text>Poll defaults: {minutesLabel(projection.defaultMinutes)}</Text>
                <Text>Stop everywhere: {minutesLabel(projection.slowestMinutes)}</Text>
                {projection.deadlineMinutes !== null ? (
                  <Text
                    color={
                      projection.defaultMinutes > projection.deadlineMinutes ? "red.fg" : "green.fg"
                    }
                  >
                    Deadline in {minutesLabel(projection.deadlineMinutes)} from departure
                  </Text>
                ) : null}
              </Stack>
            ) : (
              <Text fontSize="sm" color="fg.muted">
                Fix schema errors to see projections.
              </Text>
            )}
          </SidebarSection>

          {fuel ? (
            <SidebarSection title="Gas if nobody votes">
              {fuel.stops.length === 0 ? (
                <Text fontSize="sm" color="fg.muted">
                  No gas sites on the route.
                </Text>
              ) : (
                <Stack gap="1">
                  {fuel.stops.map((stop) => (
                    <Text
                      key={stop.siteId}
                      fontSize="xs"
                      cursor="pointer"
                      color={stop.stops ? undefined : "fg.muted"}
                      onClick={() => selectSite(stop.siteId)}
                    >
                      {stop.icon} {stop.name} · mile {stop.mile.toFixed(1)} · arrives{" "}
                      {Math.round(stop.arrivalPct * 100)}% ·{" "}
                      {stop.stops
                        ? `fills ${stop.gallons.toFixed(1)} gal for ${stop.cost} coins (${walletShareLabel(stop.cost, walletsTotal)})`
                        : "drives past"}
                    </Text>
                  ))}
                  <Text fontSize="xs" fontWeight="medium" mt="1">
                    Total: {fuel.totalCost} coins at cost scale {costScale} (
                    {tripShareLabel(fuel.totalCost, walletsTotal)})
                  </Text>
                </Stack>
              )}
            </SidebarSection>
          ) : null}

          <SidebarSection
            title={issues.length > 0 ? `Lint (${issues.length})` : "Lint"}
            defaultOpen={issues.length > 0}
          >
            {issues.length === 0 ? (
              <Text fontSize="sm" color="green.fg">
                No issues. Ready to load.
              </Text>
            ) : (
              <Stack gap="1">
                {issues.map((issue, i) => (
                  <Text
                    key={`${issue.code}-${i}`}
                    fontSize="xs"
                    color={issue.severity === "error" ? "red.fg" : "yellow.fg"}
                    cursor={issue.siteId ? "pointer" : undefined}
                    onClick={() => issue.siteId && selectSite(issue.siteId)}
                  >
                    {issue.severity === "error" ? "✖" : "⚠"} {issue.message}
                  </Text>
                ))}
              </Stack>
            )}
          </SidebarSection>

            </Stack>
          </SidebarSection>
        </Stack>
        </Box>
      </SimpleGrid>
      <TripVerticalMinimap
        draft={draft}
        rootRef={editorRootRef}
        focusedRoute={focusedRoute}
        hiddenLayers={hiddenLayers}
        selection={selection}
      />
      </Box>

      <Dialog.Root
        open={selectedLayer != null}
        onOpenChange={(details) => {
          if (!details.open) setSelection(null)
        }}
        size="md"
      >
        <Portal>
          <Dialog.Backdrop />
          <Dialog.Positioner>
            <Dialog.Content>
              <Dialog.Header>
                <Dialog.Title>
                  {selectedLayer ? `${selectedLayer.icon} ${selectedLayer.name}` : "Layer"}
                </Dialog.Title>
                <Dialog.CloseTrigger asChild>
                  <CloseButton size="sm" />
                </Dialog.CloseTrigger>
              </Dialog.Header>
              <Dialog.Body pb="5">
                {selectedLayer ? (
                  <TripLayerInspector
                    layer={selectedLayer}
                    maps={draft.maps ?? []}
                    outline={outline?.layers.find((l) => l.id === selectedLayer.id) ?? null}
                    onChange={(patch) => setDraft((d) => updateLayer(d, selectedLayer.id, patch))}
                    onRemove={() => {
                      setDraft((d) => removeLayer(d, selectedLayer.id))
                      setSelection(null)
                    }}
                  />
                ) : null}
              </Dialog.Body>
            </Dialog.Content>
          </Dialog.Positioner>
        </Portal>
      </Dialog.Root>

      <Dialog.Root
        open={selectedMap != null}
        onOpenChange={(details) => {
          if (!details.open) setSelection(null)
        }}
        size="md"
      >
        <Portal>
          <Dialog.Backdrop />
          <Dialog.Positioner>
            <Dialog.Content>
              <Dialog.Header>
                <Dialog.Title>
                  {selectedMap ? `${selectedMap.icon} ${selectedMap.name}` : "Map"}
                </Dialog.Title>
                <Dialog.CloseTrigger asChild>
                  <CloseButton size="sm" />
                </Dialog.CloseTrigger>
              </Dialog.Header>
              <Dialog.Body pb="5">
                {selectedMap ? (
                  <TripMapItemInspector
                    item={selectedMap}
                    draft={draft}
                    onChange={(patch) => setDraft((d) => updateTripMap(d, selectedMap.id, patch))}
                    onRemove={() => {
                      setDraft((d) => removeTripMap(d, selectedMap.id))
                      setSelection(null)
                    }}
                  />
                ) : null}
              </Dialog.Body>
            </Dialog.Content>
          </Dialog.Positioner>
        </Portal>
      </Dialog.Root>

      <Dialog.Root
        open={selectedKey != null}
        onOpenChange={(details) => {
          if (!details.open) setSelection(null)
        }}
        size="md"
      >
        <Portal>
          <Dialog.Backdrop />
          <Dialog.Positioner>
            <Dialog.Content>
              <Dialog.Header>
                <Dialog.Title>
                  {selectedKey ? `${selectedKey.icon} ${selectedKey.name}` : "Key item"}
                </Dialog.Title>
                <Dialog.CloseTrigger asChild>
                  <CloseButton size="sm" />
                </Dialog.CloseTrigger>
              </Dialog.Header>
              <Dialog.Body pb="5">
                {selectedKey ? (
                  <TripKeyItemInspector
                    item={selectedKey}
                    outline={outline?.keyItems.find((key) => key.id === selectedKey.id) ?? null}
                    onChange={(patch) => setDraft((d) => updateKeyItem(d, selectedKey.id, patch))}
                    onRemove={() => {
                      setDraft((d) => removeKeyItem(d, selectedKey.id))
                      setSelection(null)
                    }}
                  />
                ) : null}
              </Dialog.Body>
            </Dialog.Content>
          </Dialog.Positioner>
        </Portal>
      </Dialog.Root>

      <Dialog.Root
        open={selectedCharacter != null}
        onOpenChange={(details) => {
          if (!details.open) setSelection(null)
        }}
        size="md"
      >
        <Portal>
          <Dialog.Backdrop />
          <Dialog.Positioner>
            <Dialog.Content>
              <Dialog.Header>
                <Dialog.Title>
                  {selectedCharacter
                    ? `${selectedCharacter.icon} ${selectedCharacter.name}`
                    : "Character"}
                </Dialog.Title>
                <Dialog.CloseTrigger asChild>
                  <CloseButton size="sm" />
                </Dialog.CloseTrigger>
              </Dialog.Header>
              <Dialog.Body pb="5">
                {selectedCharacter ? (
                  <TripCharacterInspector
                    character={selectedCharacter}
                    draft={draft}
                    onChange={(patch) =>
                      setDraft((d) => updateCharacter(d, selectedCharacter.id, patch))
                    }
                    onRemove={() => {
                      setDraft((d) => removeCharacter(d, selectedCharacter.id))
                      setSelection(null)
                    }}
                  />
                ) : null}
              </Dialog.Body>
            </Dialog.Content>
          </Dialog.Positioner>
        </Portal>
      </Dialog.Root>

      <Dialog.Root
        open={importOpen}
        onOpenChange={(details) => {
          setImportOpen(details.open)
          if (!details.open) setImportText("")
        }}
        size="md"
      >
        <Portal>
          <Dialog.Backdrop />
          <Dialog.Positioner>
            <Dialog.Content>
              <Dialog.Header>
                <Dialog.Title>Import map JSON</Dialog.Title>
                <Dialog.CloseTrigger asChild>
                  <CloseButton size="sm" />
                </Dialog.CloseTrigger>
              </Dialog.Header>
              <Dialog.Body>
                <Stack gap="3">
                  <Textarea
                    size="sm"
                    rows={8}
                    placeholder="Paste map JSON…"
                    value={importText}
                    onChange={(e) => setImportText(e.target.value)}
                  />
                  <Button
                    size="sm"
                    alignSelf="flex-start"
                    disabled={!importText.trim()}
                    onClick={() => {
                      if (importJson(importText)) setImportOpen(false)
                    }}
                  >
                    Import
                  </Button>
                </Stack>
              </Dialog.Body>
            </Dialog.Content>
          </Dialog.Positioner>
        </Portal>
      </Dialog.Root>

      <Dialog.Root
        open={deleteOpen}
        onOpenChange={(details) => {
          setDeleteOpen(details.open)
          if (!details.open) {
            setDeleteId("")
            setDeleting(false)
          }
        }}
        size="md"
      >
        <Portal>
          <Dialog.Backdrop />
          <Dialog.Positioner>
            <Dialog.Content>
              <Dialog.Header>
                <Dialog.Title>Delete map</Dialog.Title>
                <Dialog.CloseTrigger asChild>
                  <CloseButton size="sm" />
                </Dialog.CloseTrigger>
              </Dialog.Header>
              <Dialog.Body>
                <Stack gap="3">
                  <Text fontSize="sm">
                    Removes the selected map from the database. Your current editor draft stays
                    open so you can Save again if this was a mistake. Detach the map from any show
                    segment in the scheduler first.
                  </Text>
                  <Field.Root>
                    <Field.Label fontSize="xs">Saved map</Field.Label>
                    <NativeSelect.Root size="sm">
                      <NativeSelect.Field
                        value={deleteId}
                        onChange={(e) => setDeleteId(e.target.value)}
                      >
                        {savedIds.map((id) => (
                          <option key={id} value={id}>
                            {id}
                          </option>
                        ))}
                      </NativeSelect.Field>
                      <NativeSelect.Indicator />
                    </NativeSelect.Root>
                  </Field.Root>
                  <HStack gap="2" justify="flex-end">
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={deleting}
                      onClick={() => setDeleteOpen(false)}
                    >
                      Cancel
                    </Button>
                    <Button
                      size="sm"
                      colorPalette="red"
                      disabled={!deleteId || deleting}
                      loading={deleting}
                      onClick={() => void confirmDeleteMap()}
                    >
                      Delete {deleteId || "map"}
                    </Button>
                  </HStack>
                </Stack>
              </Dialog.Body>
            </Dialog.Content>
          </Dialog.Positioner>
        </Portal>
      </Dialog.Root>

      {library ? (
        <TripLibraryDialog
          draft={draft}
          initialTab={library.tab}
          onAddSite={addLibrarySite}
          onAddCharacter={addLibraryCharacter}
          onClose={() => setLibrary(null)}
        />
      ) : null}
    </Stack>
    </TripMapHistoryContext.Provider>
  )
}
