import {
  Box,
  Button,
  Checkbox,
  Collapsible,
  Field,
  HStack,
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
import { memo, useState, type ReactNode } from "react"
import {
  EVENT_FAMILIES,
  EVENT_FAMILY_LABELS,
  FUND_PURPOSE_LABELS,
  NARRATIVE_VARIANTS,
  VAN_CONSUMABLES,
  eventTrigger,
  incidentFundPurposeSchema,
  itemsResolving,
  siteRoute,
  type EventBeat,
  type EventFamily,
  type EventResolution,
  type NarrativeVariant,
  type TripMapInput,
  type TripOutcome,
} from "@repo/road-trip-map"
import { routeLabel } from "../../tripMap/branchesDraft"
import { eventSectionPresence } from "../../tripMap/tripBoardModel"
import {
  offerCatalogFor,
  type EventEstimate,
  type TripEventDraft,
} from "../../tripMap/tripMapDraft"
import { TripOutcomesEditor, TripPlacementFields } from "./TripBranchFields"
import { TripChoiceEditor } from "./TripChoiceEditor"

type Props = {
  event: TripEventDraft
  draft: TripMapInput
  selected: boolean
  estimate: EventEstimate | null
  walletShare: (cost: number) => string
  onSelect: () => void
  onChange: (patch: Partial<TripEventDraft>) => void
  onRemove: () => void
}

type ResolutionKind = EventResolution["kind"]

const RESOLUTION_LABELS: Record<ResolutionKind, string> = {
  item: "Item fixes it",
  fund: "Room pays",
  wait: "Wait",
  tow: "Tow or shoulder repair",
  refuel: "Fuel truck",
  choice: "Room choice",
}

const NEW_RESOLUTION: Record<ResolutionKind, EventResolution> = {
  item: { kind: "item" },
  fund: { kind: "fund", purpose: "roadside" },
  wait: { kind: "wait", minutes: 1 },
  tow: { kind: "tow" },
  refuel: { kind: "refuel" },
  choice: {
    kind: "choice",
    question: "What now?",
    default: "one",
    options: [
      { id: "one", label: "Option one", outcomes: [] },
      { id: "two", label: "Option two", outcomes: [] },
    ],
  },
}

type NumberField = { key: string; label: string; step?: number; placeholder?: string }
type TextField = { key: string; label: string; maxLength: number }

const RESOLUTION_FIELDS: Record<ResolutionKind, { numbers: NumberField[]; texts: TextField[] }> = {
  item: {
    numbers: [
      { key: "windowMinutes", label: "Window minutes (stop only)", step: 0.5, placeholder: "1" },
    ],
    texts: [{ key: "label", label: "Step label", maxLength: 60 }],
  },
  fund: {
    numbers: [{ key: "baseCost", label: "Base cost" }],
    texts: [{ key: "provider", label: "Provider", maxLength: 60 }],
  },
  wait: {
    numbers: [{ key: "minutes", label: "Minutes", step: 0.5 }],
    texts: [
      { key: "label", label: "Step label", maxLength: 60 },
      { key: "status", label: "Headline while waiting", maxLength: 40 },
    ],
  },
  tow: {
    numbers: [
      { key: "towCost", label: "Tow cost" },
      { key: "towWaitMinutes", label: "Tow truck wait minutes", step: 0.5 },
      { key: "repairCost", label: "Repair cost" },
      { key: "repairMinutes", label: "Repair minutes", step: 0.5 },
    ],
    texts: [],
  },
  refuel: {
    numbers: [
      { key: "fee", label: "Delivery fee" },
      { key: "pricePerGallon", label: "Coins per gallon", step: 0.5 },
      { key: "waitMinutes", label: "Delivery minutes", step: 0.5 },
    ],
    texts: [{ key: "status", label: "Headline while waiting", maxLength: 40 }],
  },
  choice: { numbers: [], texts: [] },
}

function optionalNumber(value: string): number | undefined {
  if (value.trim() === "") return undefined
  const n = Number(value)
  return Number.isFinite(n) ? n : undefined
}

function narrativeVariant(value: string): NarrativeVariant | undefined {
  return NARRATIVE_VARIANTS.find((variant) => variant === value)
}

function round1(value: number): string {
  return (Math.round(value * 10) / 10).toString()
}

function withField<T extends Record<string, unknown>>(obj: T, key: string, value: unknown): T {
  const next = { ...obj } as Record<string, unknown>
  if (value === undefined || value === "") delete next[key]
  else next[key] = value
  return next as T
}

function InlineText({
  value,
  placeholder,
  multiline,
  maxLength,
  className,
  onCommit,
}: {
  value: string
  placeholder: string
  multiline?: boolean
  maxLength?: number
  className?: string
  onCommit: (next: string) => void
}) {
  const [editing, setEditing] = useState(false)
  const [draftVal, setDraftVal] = useState(value)

  const start = (e: React.MouseEvent) => {
    e.stopPropagation()
    setDraftVal(value)
    setEditing(true)
  }

  const commit = () => {
    setEditing(false)
    if (draftVal !== value) onCommit(draftVal)
  }

  if (editing) {
    if (multiline) {
      return (
        <Textarea
          size="sm"
          rows={3}
          autoFocus
          maxLength={maxLength}
          value={draftVal}
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => setDraftVal(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setEditing(false)
              setDraftVal(value)
            }
          }}
        />
      )
    }
    return (
      <Input
        size="xs"
        autoFocus
        maxLength={maxLength}
        value={draftVal}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => setDraftVal(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit()
          if (e.key === "Escape") {
            setEditing(false)
            setDraftVal(value)
          }
        }}
      />
    )
  }

  return (
    <span className={className} onClick={start} title="Click to edit">
      {value || <span style={{ opacity: 0.6 }}>{placeholder}</span>}
    </span>
  )
}

function PillPopover({
  label,
  className,
  children,
}: {
  label: string
  className?: string
  children: ReactNode
}) {
  return (
    <Popover.Root positioning={{ placement: "bottom-start" }}>
      <Popover.Trigger asChild>
        <button
          type="button"
          className={className ?? "tb-badge"}
          onClick={(e) => e.stopPropagation()}
        >
          {label}
        </button>
      </Popover.Trigger>
      <Portal>
        <Popover.Positioner>
          <Popover.Content width="280px" onClick={(e) => e.stopPropagation()}>
            <Popover.Body>{children}</Popover.Body>
          </Popover.Content>
        </Popover.Positioner>
      </Portal>
    </Popover.Root>
  )
}

function ResolutionEntry({
  entry,
  family,
  draft,
  onChange,
  onRemove,
  onMoveUp,
}: {
  entry: EventResolution
  family: EventFamily
  draft: TripMapInput
  onChange: (next: EventResolution) => void
  onRemove: () => void
  onMoveUp?: () => void
}) {
  const fields = RESOLUTION_FIELDS[entry.kind]
  const raw = entry as Record<string, unknown>
  const familyItems = itemsResolving(family)

  return (
    <Box borderWidth="1px" borderRadius="sm" p="2">
      <HStack justify="space-between" mb="2">
        <Text fontSize="xs" fontWeight="semibold">
          {RESOLUTION_LABELS[entry.kind]}
        </Text>
        <HStack gap="1">
          {onMoveUp ? (
            <Button size="2xs" variant="ghost" onClick={onMoveUp}>
              ↑
            </Button>
          ) : null}
          <Button size="2xs" variant="ghost" colorPalette="red" onClick={onRemove}>
            Remove
          </Button>
        </HStack>
      </HStack>

      {entry.kind === "item" ? (
        <Stack gap="2" mb="2">
          <Text fontSize="xs" color="fg.muted">
            Consumables that fix it (leave unchecked to use family defaults):
          </Text>
          <HStack gap="3" flexWrap="wrap">
            {VAN_CONSUMABLES.map((item) => {
              const checked = entry.items
                ? entry.items.includes(item.shortId)
                : familyItems.includes(item.shortId)
              return (
                <Checkbox.Root
                  key={item.shortId}
                  checked={checked}
                  onCheckedChange={(e) => {
                    const current = entry.items ?? familyItems
                    const next = e.checked
                      ? Array.from(new Set([...current, item.shortId]))
                      : current.filter((id) => id !== item.shortId)
                    onChange(withField(entry, "items", next.length > 0 ? next : undefined))
                  }}
                >
                  <Checkbox.HiddenInput />
                  <Checkbox.Control />
                  <Checkbox.Label fontSize="xs">
                    {item.emoji} {item.name}
                  </Checkbox.Label>
                </Checkbox.Root>
              )
            })}
          </HStack>
        </Stack>
      ) : null}

      {entry.kind === "fund" ? (
        <Field.Root mb="2">
          <Field.Label fontSize="xs">Purpose</Field.Label>
          <NativeSelect.Root size="xs">
            <NativeSelect.Field
              value={entry.purpose}
              onChange={(e) => {
                const parsed = incidentFundPurposeSchema.safeParse(e.target.value)
                if (parsed.success) onChange({ ...entry, purpose: parsed.data })
              }}
            >
              {incidentFundPurposeSchema.options.map((p) => (
                <option key={p} value={p}>
                  {FUND_PURPOSE_LABELS[p]}
                </option>
              ))}
            </NativeSelect.Field>
            <NativeSelect.Indicator />
          </NativeSelect.Root>
        </Field.Root>
      ) : null}

      {entry.kind === "choice" ? (
        <TripChoiceEditor
          draft={draft}
          choice={entry}
          onChange={(next) => onChange(next)}
        />
      ) : null}

      {fields.numbers.length > 0 || fields.texts.length > 0 ? (
        <SimpleGrid columns={{ base: 1, md: 2 }} gap="2">
          {fields.numbers.map((f) => (
            <Field.Root key={f.key}>
              <Field.Label fontSize="xs">{f.label}</Field.Label>
              <Input
                size="xs"
                type="number"
                step={f.step ?? 1}
                placeholder={f.placeholder}
                value={raw[f.key] !== undefined ? String(raw[f.key]) : ""}
                onChange={(e) => onChange(withField(entry, f.key, optionalNumber(e.target.value)))}
              />
            </Field.Root>
          ))}
          {fields.texts.map((f) => (
            <Field.Root key={f.key}>
              <Field.Label fontSize="xs">{f.label}</Field.Label>
              <Input
                size="xs"
                maxLength={f.maxLength}
                value={typeof raw[f.key] === "string" ? (raw[f.key] as string) : ""}
                onChange={(e) => onChange(withField(entry, f.key, e.target.value))}
              />
            </Field.Root>
          ))}
        </SimpleGrid>
      ) : null}
    </Box>
  )
}

export const TripEventCard = memo(function TripEventCard({
  event,
  draft,
  selected,
  estimate,
  walletShare,
  onSelect,
  onChange,
  onRemove,
}: Props) {
  const [openSection, setOpenSection] = useState<string | null>(null)
  const fuel = eventTrigger(event) === "fuel"
  const family: EventFamily = event.family ?? "none"
  const presence = eventSectionPresence(event)
  const hasBranches = (draft.routes?.length ?? 0) > 0 || (draft.layers?.length ?? 0) > 0
  const layerName = event.layer
    ? draft.layers?.find((l) => l.id === event.layer)?.name ?? event.layer
    : null

  const resolution = (event.resolution ?? []) as EventResolution[]
  const setResolution = (next: EventResolution[]) =>
    onChange({ resolution: next.length > 0 ? next : undefined })

  const beats = event.beats ?? []
  const setBeats = (next: EventBeat[]) =>
    onChange({ beats: next.length > 0 ? next : undefined })

  const addDefaultOutcome = () => {
    const existing = event.outcomes ?? []
    const firstLayer = draft.layers?.[0]?.id
    const firstRoute = draft.routes?.[0]?.id
    const firstKey = draft.keyItems?.[0]?.id
    const outcome: TripOutcome = firstLayer
      ? { kind: "unlock", layer: firstLayer }
      : firstRoute
        ? { kind: "divert", route: firstRoute }
        : firstKey
          ? { kind: "give-key", key: firstKey }
          : { kind: "give-item", item: offerCatalogFor(draft)[0]?.definitionId ?? "road-trip:snack", to: "everyone", qty: 1 }
    onChange({ outcomes: [...existing, outcome] })
  }

  const effectSummary = event.effect
    ? event.effect.kind === "stop"
      ? "Effect: Stop the van"
      : `Effect: Slow ×${event.effect.factor}${event.durationMinutes ? ` (${round1(event.durationMinutes)} min)` : ""}`
    : "Effect: Narrative only"

  const gatedClass = event.layer ? " tb-card-gated" : ""

  return (
    <article
      id={`event-${event.id}`}
      className={`tb-card tb-event-card${gatedClass}`}
      data-mile={event.mile ?? 0}
      data-selected={selected ? "true" : "false"}
      onClick={onSelect}
    >
      {/* Header */}
      <HStack justify="space-between" align="center" mb="2" gap="2">
        <HStack gap="1.5" flex="1" minW="0">
          <InlineText
            value={event.icon}
            placeholder="⚠️"
            maxLength={16}
            className="tb-inline-trigger"
            onCommit={(icon) => onChange({ icon: icon || "⚠️" })}
          />
          <Text fontWeight="semibold" fontSize="md">
            <InlineText
              value={event.name}
              placeholder="Event name"
              maxLength={60}
              className="tb-inline-trigger"
              onCommit={(name) => {
                if (name.trim()) onChange({ name: name.trim() })
              }}
            />
          </Text>
        </HStack>
        <HStack gap="2">
          <Text fontSize="xs" color="fg.muted" fontFamily="mono">
            {event.id}
          </Text>
          <Button
            size="2xs"
            variant="ghost"
            colorPalette="red"
            onClick={(e) => {
              e.stopPropagation()
              onRemove()
            }}
          >
            Remove
          </Button>
        </HStack>
      </HStack>

      {/* Metadata pills */}
      <div className="tb-badges">
        {fuel ? (
          <span className="tb-badge tb-badge-static">Trigger: out of fuel</span>
        ) : (
          <PillPopover label={`mile ${round1(event.mile ?? 0)}`}>
            <Field.Root>
              <Field.Label fontSize="xs">Mile</Field.Label>
              <Input
                size="sm"
                type="number"
                step="0.1"
                value={event.mile ?? 0}
                onChange={(e) => onChange({ mile: Number(e.target.value) })}
              />
            </Field.Root>
          </PillPopover>
        )}

        {!fuel && hasBranches ? (
          <PillPopover
            label={layerName ? `${routeLabel(draft, siteRoute(event))} · ${layerName}` : routeLabel(draft, siteRoute(event))}
            className={layerName ? "tb-badge tb-badge-layer" : "tb-badge"}
          >
            <TripPlacementFields
              draft={draft}
              route={event.route}
              layer={event.layer}
              onChange={(patch) => onChange(patch)}
            />
          </PillPopover>
        ) : !fuel ? (
          <span className="tb-badge tb-badge-static">{routeLabel(draft, siteRoute(event))}</span>
        ) : null}

        <PillPopover label={`Family: ${family === "none" ? "None" : EVENT_FAMILY_LABELS[family]}`}>
          <Field.Root>
            <Field.Label fontSize="xs">Incident family</Field.Label>
            <NativeSelect.Root size="sm">
              <NativeSelect.Field
                value={family}
                onChange={(e) => {
                  const next = EVENT_FAMILIES.find((f) => f === e.target.value)
                  onChange({ family: next === "none" ? undefined : next })
                }}
              >
                {EVENT_FAMILIES.map((f) => (
                  <option key={f} value={f}>
                    {f === "none" ? "None" : EVENT_FAMILY_LABELS[f]}
                  </option>
                ))}
              </NativeSelect.Field>
              <NativeSelect.Indicator />
            </NativeSelect.Root>
          </Field.Root>
        </PillPopover>

        {estimate && estimate.lines.length > 0 ? (
          <span className="tb-badge tb-badge-static">
            Est. {estimate.lines.map((l) => `${FUND_PURPOSE_LABELS[l.purpose]} ${l.cost}c`).join(" + ")} = {estimate.total}c ({walletShare(estimate.total)})
          </span>
        ) : null}

        {/* + Add menu */}
        <Menu.Root>
          <Menu.Trigger asChild>
            <Button size="2xs" variant="outline" onClick={(e) => e.stopPropagation()}>
              + Add
            </Button>
          </Menu.Trigger>
          <Portal>
            <Menu.Positioner>
              <Menu.Content onClick={(e) => e.stopPropagation()}>
                {!presence.effect ? (
                  <>
                    <Menu.Item
                      value="effect-slow"
                      onClick={() => {
                        onChange({ effect: { kind: "slow", factor: 0.5 }, durationMinutes: 3 })
                        setOpenSection("effect")
                      }}
                    >
                      Effect: Slow down
                    </Menu.Item>
                    <Menu.Item
                      value="effect-stop"
                      onClick={() => {
                        onChange({ effect: { kind: "stop" } })
                        setOpenSection("effect")
                      }}
                    >
                      Effect: Stop the van
                    </Menu.Item>
                  </>
                ) : null}
                <Menu.Item
                  value="resolution"
                  onClick={() => {
                    const kind: ResolutionKind = event.effect ? "wait" : "choice"
                    setResolution([...resolution, NEW_RESOLUTION[kind]])
                    setOpenSection("resolution")
                  }}
                >
                  Resolution step
                </Menu.Item>
                <Menu.Item
                  value="beat"
                  onClick={() => {
                    setBeats([...beats, { atMinutes: 1, narrative: "A moment passes." }])
                    setOpenSection("beats")
                  }}
                >
                  Beat
                </Menu.Item>
                <Menu.Item value="outcome" onClick={addDefaultOutcome}>
                  Outcome (on start)
                </Menu.Item>
                {!presence.clearedNarrative ? (
                  <Menu.Item
                    value="cleared-narrative"
                    onClick={() => {
                      onChange({ clearedNarrative: "The road clears up." })
                      setOpenSection("cleared")
                    }}
                  >
                    Cleared narrative
                  </Menu.Item>
                ) : null}
              </Menu.Content>
            </Menu.Positioner>
          </Portal>
        </Menu.Root>
      </div>

      {/* Opening narrative */}
      <div className="tb-sub-section">
        <HStack justify="space-between" mb="1">
          <div className="tb-sub-heading">Narrative</div>
          <NativeSelect.Root size="xs" w="130px" onClick={(e) => e.stopPropagation()}>
            <NativeSelect.Field
              value={event.narrativeVariant ?? ""}
              onChange={(e) => onChange({ narrativeVariant: narrativeVariant(e.target.value) })}
            >
              <option value="">Plain prose</option>
              <option value="info">Alert: info</option>
              <option value="success">Alert: success</option>
              <option value="warning">Alert: warning</option>
              <option value="error">Alert: error</option>
            </NativeSelect.Field>
            <NativeSelect.Indicator />
          </NativeSelect.Root>
        </HStack>
        <div className="tb-prose-trigger">
          <InlineText
            value={event.narrative ?? ""}
            placeholder="Click to write event narrative..."
            multiline
            maxLength={2000}
            onCommit={(narrative) => {
              if (narrative.trim()) onChange({ narrative })
            }}
          />
        </div>
      </div>

      {/* Start outcomes */}
      {presence.outcomes ? (
        <div className="tb-sub-section" onClick={(e) => e.stopPropagation()}>
          <div className="tb-sub-heading">On start</div>
          <TripOutcomesEditor
            draft={draft}
            outcomes={(event.outcomes ?? []) as TripOutcome[]}
            onChange={(outcomes) => onChange({ outcomes })}
          />
        </div>
      ) : null}

      {/* Collapsible: Effect */}
      {presence.effect ? (
        <Collapsible.Root
          className="tb-collapsible"
          lazyMount
          unmountOnExit
          open={openSection === "effect"}
          onOpenChange={(d) => setOpenSection(d.open ? "effect" : null)}
        >
          <Collapsible.Trigger
            className="tb-collapsible-trigger"
            onClick={(e) => e.stopPropagation()}
          >
            <span>{effectSummary}</span>
            <span>{openSection === "effect" ? "▾" : "▸"}</span>
          </Collapsible.Trigger>
          <Collapsible.Content>
            <div className="tb-collapsible-body" onClick={(e) => e.stopPropagation()}>
              <SimpleGrid columns={{ base: 1, md: 2 }} gap="2">
                <Field.Root>
                  <Field.Label fontSize="xs">Effect</Field.Label>
                  <NativeSelect.Root size="sm">
                    <NativeSelect.Field
                      value={event.effect?.kind ?? ""}
                      onChange={(e) => {
                        const kind = e.target.value
                        onChange({
                          effect:
                            kind === "slow"
                              ? { kind: "slow", factor: 0.5 }
                              : kind === "stop"
                                ? { kind: "stop" }
                                : undefined,
                        })
                      }}
                    >
                      <option value="">Narrative only (remove)</option>
                      <option value="slow">Slow down</option>
                      <option value="stop">Stop the van</option>
                    </NativeSelect.Field>
                    <NativeSelect.Indicator />
                  </NativeSelect.Root>
                </Field.Root>
                {event.effect?.kind === "slow" ? (
                  <>
                    <Field.Root>
                      <Field.Label fontSize="xs">Duration minutes</Field.Label>
                      <Input
                        size="sm"
                        type="number"
                        step="0.5"
                        value={event.durationMinutes ?? ""}
                        onChange={(e) =>
                          onChange({ durationMinutes: optionalNumber(e.target.value) })
                        }
                      />
                    </Field.Root>
                    <Field.Root>
                      <Field.Label fontSize="xs">Speed factor (0–1)</Field.Label>
                      <Input
                        size="sm"
                        type="number"
                        step="0.05"
                        min={0.05}
                        max={0.95}
                        value={event.effect.factor}
                        onChange={(e) => {
                          if (event.effect?.kind !== "slow") return
                          onChange({
                            effect: { ...event.effect, factor: Number(e.target.value) },
                          })
                        }}
                      />
                    </Field.Root>
                    <Field.Root>
                      <Field.Label fontSize="xs">Step label</Field.Label>
                      <Input
                        size="sm"
                        maxLength={60}
                        placeholder="default"
                        value={event.effect.label ?? ""}
                        onChange={(e) => {
                          if (event.effect?.kind !== "slow") return
                          onChange({ effect: withField(event.effect, "label", e.target.value) })
                        }}
                      />
                    </Field.Root>
                  </>
                ) : null}
              </SimpleGrid>
            </div>
          </Collapsible.Content>
        </Collapsible.Root>
      ) : null}

      {/* Collapsible: Resolution */}
      {presence.resolution ? (
        <Collapsible.Root
          className="tb-collapsible"
          lazyMount
          unmountOnExit
          open={openSection === "resolution"}
          onOpenChange={(d) => setOpenSection(d.open ? "resolution" : null)}
        >
          <Collapsible.Trigger
            className="tb-collapsible-trigger"
            onClick={(e) => e.stopPropagation()}
          >
            <span>
              Resolution ({resolution.length} {resolution.length === 1 ? "step" : "steps"})
            </span>
            <span>{openSection === "resolution" ? "▾" : "▸"}</span>
          </Collapsible.Trigger>
          <Collapsible.Content>
            <div className="tb-collapsible-body" onClick={(e) => e.stopPropagation()}>
              <Stack gap="2">
                {resolution.map((entry, index) => (
                  <ResolutionEntry
                    key={`${entry.kind}-${index}`}
                    entry={entry}
                    family={family}
                    draft={draft}
                    onChange={(next) =>
                      setResolution(resolution.map((e, i) => (i === index ? next : e)))
                    }
                    onRemove={() => setResolution(resolution.filter((_, i) => i !== index))}
                    onMoveUp={
                      index > 0
                        ? () => {
                            const next = [...resolution]
                            ;[next[index - 1], next[index]] = [next[index]!, next[index - 1]!]
                            setResolution(next)
                          }
                        : undefined
                    }
                  />
                ))}
                <HStack gap="1" flexWrap="wrap">
                  {(Object.keys(RESOLUTION_LABELS) as ResolutionKind[])
                    .filter((kind) => event.effect || kind === "choice")
                    .map((kind) => (
                      <Button
                        key={kind}
                        size="2xs"
                        variant="outline"
                        onClick={() => setResolution([...resolution, NEW_RESOLUTION[kind]])}
                      >
                        + {RESOLUTION_LABELS[kind]}
                      </Button>
                    ))}
                </HStack>
              </Stack>
            </div>
          </Collapsible.Content>
        </Collapsible.Root>
      ) : null}

      {/* Collapsible: Beats */}
      {presence.beats ? (
        <Collapsible.Root
          className="tb-collapsible"
          lazyMount
          unmountOnExit
          open={openSection === "beats"}
          onOpenChange={(d) => setOpenSection(d.open ? "beats" : null)}
        >
          <Collapsible.Trigger
            className="tb-collapsible-trigger"
            onClick={(e) => e.stopPropagation()}
          >
            <span>
              Beats ({beats.length} {beats.length === 1 ? "beat" : "beats"})
            </span>
            <span>{openSection === "beats" ? "▾" : "▸"}</span>
          </Collapsible.Trigger>
          <Collapsible.Content>
            <div className="tb-collapsible-body" onClick={(e) => e.stopPropagation()}>
              <Stack gap="2">
                {beats.map((beat, idx) => (
                  <HStack key={idx} gap="2" align="start">
                    <Input
                      size="xs"
                      w="72px"
                      type="number"
                      step="0.5"
                      value={beat.atMinutes}
                      onChange={(e) =>
                        setBeats(
                          beats.map((b, i) =>
                            i === idx ? { ...b, atMinutes: Number(e.target.value) || 0 } : b,
                          ),
                        )
                      }
                    />
                    <Input
                      size="xs"
                      flex="1"
                      maxLength={500}
                      value={beat.narrative}
                      onChange={(e) =>
                        setBeats(
                          beats.map((b, i) =>
                            i === idx ? { ...b, narrative: e.target.value } : b,
                          ),
                        )
                      }
                    />
                    <Button
                      size="2xs"
                      variant="ghost"
                      colorPalette="red"
                      onClick={() => setBeats(beats.filter((_, i) => i !== idx))}
                    >
                      Remove
                    </Button>
                  </HStack>
                ))}
                <Button
                  size="2xs"
                  variant="outline"
                  alignSelf="flex-start"
                  onClick={() => setBeats([...beats, { atMinutes: 1, narrative: "Next beat." }])}
                >
                  + Beat
                </Button>
              </Stack>
            </div>
          </Collapsible.Content>
        </Collapsible.Root>
      ) : null}

      {/* Collapsible: Cleared narrative */}
      {presence.clearedNarrative ? (
        <Collapsible.Root
          className="tb-collapsible"
          lazyMount
          unmountOnExit
          open={openSection === "cleared"}
          onOpenChange={(d) => setOpenSection(d.open ? "cleared" : null)}
        >
          <Collapsible.Trigger
            className="tb-collapsible-trigger"
            onClick={(e) => e.stopPropagation()}
          >
            <span>Cleared narrative</span>
            <span>{openSection === "cleared" ? "▾" : "▸"}</span>
          </Collapsible.Trigger>
          <Collapsible.Content>
            <div className="tb-collapsible-body" onClick={(e) => e.stopPropagation()}>
              <div className="tb-prose-trigger">
                <InlineText
                  value={event.clearedNarrative ?? ""}
                  placeholder="Click to write cleared narrative..."
                  multiline
                  maxLength={2000}
                  onCommit={(next) =>
                    onChange({ clearedNarrative: next.trim() ? next : undefined })
                  }
                />
              </div>
            </div>
          </Collapsible.Content>
        </Collapsible.Root>
      ) : null}
    </article>
  )
})
