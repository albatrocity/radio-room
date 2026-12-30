import {
  Button,
  Field,
  HStack,
  Input,
  Popover,
  Portal,
  Stack,
  Text,
  Textarea,
} from "@chakra-ui/react"
import { memo, useEffect, useState, type ReactNode } from "react"
import {
  FUND_PURPOSE_LABELS,
  beatOutcomes,
  eventMotion,
  type EventMotion,
  eventTrigger,
  siteRoute,
} from "@repo/road-trip-map"
import { routeLabel } from "../../tripMap/branchesDraft"
import { isRedoKey, isUndoKey, useTripMapHistoryControls } from "../../tripMap/tripMapHistory"
import { type EventEstimate, type TripEventDraft } from "../../tripMap/tripMapDraft"
import { StoryBeatList, StorySection } from "./StoryBeatList"
import { TripPlacementFields } from "./TripBranchFields"
import { positiveNumber } from "./TripChallengeFields"
import { ConditionControl } from "./TripConditionPill"
import { DraftInput } from "./DraftField"
import { storyKey, type TripCardDraft } from "../../tripMap/stableProps"

type Props = {
  event: TripEventDraft
  draft: TripCardDraft
  selected: boolean
  estimate: EventEstimate | null
  walletShare: (cost: number) => string
  storyCollapsed: boolean
  /** Callbacks take the event id so the board can pass stable functions (cards are memoized). */
  onToggleStory: (key: string) => void
  onSelect: (selection: { kind: "event"; id: string }) => void
  onUpdate: (eventId: string, patch: Partial<TripEventDraft>) => void
  onRemove: (eventId: string) => void
}

function round1(value: number): string {
  return (Math.round(value * 10) / 10).toString()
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
  const history = useTripMapHistoryControls()

  // Undo/redo (or an external draft write) updates `value` while still editing.
  useEffect(() => {
    if (editing) setDraftVal(value)
  }, [value, editing])

  const start = (e: React.MouseEvent) => {
    e.stopPropagation()
    setDraftVal(value)
    setEditing(true)
  }

  const commit = () => {
    setEditing(false)
    if (draftVal !== value) onCommit(draftVal)
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (isUndoKey(e.nativeEvent) || isRedoKey(e.nativeEvent)) {
      e.preventDefault()
      e.stopPropagation()
      if (draftVal !== value) {
        setDraftVal(value)
        return
      }
      if (isUndoKey(e.nativeEvent)) history?.undo()
      else history?.redo()
      return
    }
    if (e.key === "Escape") {
      setEditing(false)
      setDraftVal(value)
      return
    }
    if (!multiline && e.key === "Enter") commit()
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
          onKeyDown={onKeyDown}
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
        onKeyDown={onKeyDown}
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

const MOTION_LABEL: Record<EventMotion, string> = {
  passes: "Drives past",
  polls: "Drives on while the room votes",
  crawls: "Slows the van",
  holds: "Holds the van",
}

export const TripEventCard = memo(function TripEventCard({
  event,
  draft,
  selected,
  estimate,
  walletShare,
  storyCollapsed,
  onToggleStory,
  onSelect: selectEvent,
  onUpdate,
  onRemove: removeEvent,
}: Props) {
  const onSelect = () => selectEvent({ kind: "event", id: event.id })
  const onChange = (patch: Partial<TripEventDraft>) => onUpdate(event.id, patch)
  const onRemove = () => removeEvent(event.id)
  const fuel = eventTrigger(event) === "fuel"
  const hasBranches = (draft.routes?.length ?? 0) > 0 || (draft.layers?.length ?? 0) > 0
  const layerName = event.layer
    ? (draft.layers?.find((l) => l.id === event.layer)?.name ?? event.layer)
    : null

  // Derived, not authored: what the van does follows from the beats (ADR 0295).
  const behavior = MOTION_LABEL[eventMotion(event)]
  const stopLabel =
    event.parkMinutes === undefined
      ? "+ Stop for a while"
      : `Stops ${round1(event.parkMinutes)} min${event.parkedStatus ? `: ${event.parkedStatus}` : ""}`

  const keyItems = (draft.keyItems ?? []).map((k) => ({ id: k.id, name: k.name }))
  // Amber accent for a key-item gate (like the export), purple for a layer.
  const gatedClass = `${event.layer ? " tb-card-gated" : ""}${event.when ? " tb-card-keyed" : ""}`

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
            label={
              layerName
                ? `${routeLabel(draft, siteRoute(event))} · ${layerName}`
                : routeLabel(draft, siteRoute(event))
            }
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

        <PillPopover label={stopLabel}>
          <Stack gap="2">
            <Field.Root>
              <Field.Label fontSize="xs">Stop for (minutes)</Field.Label>
              <DraftInput
                size="sm"
                type="number"
                min={0}
                step={0.5}
                placeholder="Don't stop"
                value={event.parkMinutes !== undefined ? String(event.parkMinutes) : ""}
                onCommit={(raw) => onChange({ parkMinutes: positiveNumber(raw, 60) })}
              />
              <Field.HelperText fontSize="xs">
                Leave empty unless the van should sit here for a set time. A challenge or a step (a
                charge, wait, tow, or refuel) holds it without this. A poll alone doesn't: the van
                drives on while the room votes.
              </Field.HelperText>
            </Field.Root>
            <Field.Root>
              <Field.Label fontSize="xs">Status while stopped</Field.Label>
              <DraftInput
                size="sm"
                maxLength={40}
                placeholder="Stopped"
                value={event.parkedStatus ?? ""}
                onCommit={(status) => onChange({ parkedStatus: status.trim() || undefined })}
              />
            </Field.Root>
          </Stack>
        </PillPopover>

        <ConditionControl
          when={event.when}
          keys={keyItems}
          prefix="only if"
          addLabel="Requires key item"
          onChange={(when) => onChange({ when })}
          help={
            fuel
              ? "Checked when the tank runs dry. If it fails, the next out-of-fuel event in the list (or the built-in Out of Gas) runs instead."
              : "Checked when the van reaches this mile. If it fails, the whole event is skipped."
          }
        />

        {estimate && estimate.lines.length > 0 ? (
          <span className="tb-badge tb-badge-static">
            Est.{" "}
            {estimate.lines.map((l) => `${FUND_PURPOSE_LABELS[l.purpose]} ${l.cost}c`).join(" + ")}{" "}
            = {estimate.total}c ({walletShare(estimate.total)})
          </span>
        ) : null}

        <span className="tb-badge tb-badge-static">{behavior}</span>
      </div>

      <StorySection
        sectionKey={storyKey("event", event.id)}
        collapsed={storyCollapsed}
        onToggle={onToggleStory}
        beats={event.beats}
      >
        <StoryBeatList
          mode="event"
          canDepart
          draft={draft}
          beats={event.beats}
          onChange={(next) => onChange({ beats: next })}
        />
      </StorySection>
    </article>
  )
})
