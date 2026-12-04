import { Box, Button, Field, HStack, NativeSelect, Stack, Text } from "@chakra-ui/react"
import {
  compareBeatAt,
  NARRATIVE_VARIANTS,
  SITE_NARRATIVE_VARIANTS,
  STORY_BEATS_MAX,
  type NarrativeVariant,
  type SiteNarrativeVariant,
  type StoryBeatAt,
  type TripCondition,
  type TripOutcome,
} from "@repo/road-trip-map"
import { DraftInput, DraftTextarea } from "./DraftField"
import { TripOutcomesEditor } from "./TripBranchFields"
import { TripConditionField } from "./TripConditionField"
import type { TripCardDraft } from "../../tripMap/stableProps"
import type { ReactNode } from "react"

type AnyBeat = {
  at: StoryBeatAt
  when?: TripCondition
  narrative?: string
  narrativeVariant?: string
  outcomes?: unknown[]
}

type Props<B extends AnyBeat> = {
  mode: "site" | "event"
  draft: TripCardDraft
  beats: B[] | undefined
  allowDeparture?: boolean
  onChange: (next: B[] | undefined) => void
}

function slotKind(at: StoryBeatAt): "arrival" | "elapsed" | "departure" {
  if (at === "arrival" || at === "departure") return at
  return "elapsed"
}

function slotLabel(at: StoryBeatAt, mode: "site" | "event"): string {
  if (at === "arrival") return mode === "site" ? "Arrival" : "Start"
  if (at === "departure") return mode === "site" ? "Departure" : "Cleared"
  return `+${at} min`
}

export function StoryBeatList<B extends AnyBeat>({
  mode,
  draft,
  beats,
  allowDeparture = true,
  onChange,
}: Props<B>) {
  const list = beats ?? []
  const variants = mode === "site" ? SITE_NARRATIVE_VARIANTS : NARRATIVE_VARIANTS
  const defaultVariant = mode === "site" ? "site" : "info"
  const indexed = list
    .map((beat, index) => ({ beat, index }))
    .sort((a, b) => compareBeatAt(a.beat.at, b.beat.at) || a.index - b.index)

  const commit = (next: B[]) => onChange(next.length > 0 ? next : undefined)

  const patchBeat = (index: number, patch: Partial<B>) => {
    const next = list.map((b, i) => (i === index ? ({ ...b, ...patch } as B) : b))
    commit(next)
  }

  const removeBeat = (index: number) => {
    commit(list.filter((_, i) => i !== index))
  }

  const addBeat = () => {
    if (list.length >= STORY_BEATS_MAX) return
    const nextBeat = {
      at: "arrival" as const,
      ...(mode === "site" ? { narrativeVariant: "site" as SiteNarrativeVariant } : {}),
    } as B
    commit([...list, nextBeat])
  }

  const keyItems = (draft.keyItems ?? []).map((k) => ({ id: k.id, name: k.name }))

  return (
    <Stack gap="2">
      {indexed.length === 0 ? (
        <Text fontSize="xs" color="fg.muted">
          No story beats yet. Add arrival, timed, or departure beats.
        </Text>
      ) : (
        indexed.map(({ beat, index }) => {
          const kind = slotKind(beat.at)
          const elapsed = typeof beat.at === "number" ? beat.at : 1
          return (
            <Box
              key={index}
              p="2.5"
              borderWidth="1px"
              borderRadius="md"
              borderColor="border.subtle"
              bg="bg.subtle"
            >
              <Stack gap="2">
                <HStack justify="space-between" align="center" wrap="wrap" gap="2">
                  <HStack gap="2" align="center" wrap="wrap">
                    <Text fontSize="xs" fontWeight="semibold" color="fg.muted">
                      {slotLabel(beat.at, mode)}
                    </Text>
                    <NativeSelect.Root size="xs" w="140px">
                      <NativeSelect.Field
                        aria-label="Beat timing"
                        value={kind}
                        onChange={(e) => {
                          const v = e.target.value
                          const at: StoryBeatAt =
                            v === "arrival"
                              ? "arrival"
                              : v === "departure"
                                ? "departure"
                                : typeof beat.at === "number"
                                  ? beat.at
                                  : 1
                          patchBeat(index, { at } as Partial<B>)
                        }}
                      >
                        <option value="arrival">{mode === "site" ? "Arrival" : "Start"}</option>
                        <option value="elapsed">After minutes</option>
                        {allowDeparture && (
                          <option value="departure">{mode === "site" ? "Departure" : "Cleared"}</option>
                        )}
                      </NativeSelect.Field>
                      <NativeSelect.Indicator />
                    </NativeSelect.Root>
                    {kind === "elapsed" && (
                      <HStack gap="1" align="center">
                        <DraftInput
                          size="xs"
                          type="number"
                          min={0.5}
                          step={0.5}
                          w="64px"
                          aria-label="Minutes after start"
                          value={String(elapsed)}
                          onCommit={(raw) => {
                            const n = Number(raw)
                            if (Number.isFinite(n) && n > 0) {
                              patchBeat(index, { at: n } as Partial<B>)
                            }
                          }}
                        />
                        <Text fontSize="xs" color="fg.muted">
                          min
                        </Text>
                      </HStack>
                    )}
                  </HStack>
                  <Button
                    size="2xs"
                    variant="ghost"
                    colorPalette="red"
                    onClick={() => removeBeat(index)}
                  >
                    Remove
                  </Button>
                </HStack>

                {keyItems.length > 0 ? (
                  <TripConditionField
                    when={beat.when}
                    keys={keyItems}
                    onChange={(when) => patchBeat(index, { when } as Partial<B>)}
                  />
                ) : null}

                <Field.Root>
                  <HStack justify="space-between" w="full" mb="1">
                    <Field.Label fontSize="xs" mb="0">
                      Chat line
                    </Field.Label>
                    <NativeSelect.Root size="xs" w="110px">
                      <NativeSelect.Field
                        aria-label="Narrative variant"
                        value={beat.narrativeVariant ?? defaultVariant}
                        onChange={(e) => {
                          const raw = e.target.value
                          const v =
                            mode === "site"
                              ? (SITE_NARRATIVE_VARIANTS.find((x) => x === raw) as
                                  | SiteNarrativeVariant
                                  | undefined)
                              : (NARRATIVE_VARIANTS.find((x) => x === raw) as
                                  | NarrativeVariant
                                  | undefined)
                          patchBeat(index, { narrativeVariant: v } as Partial<B>)
                        }}
                      >
                        {variants.map((v) => (
                          <option key={v} value={v}>
                            {v}
                          </option>
                        ))}
                      </NativeSelect.Field>
                      <NativeSelect.Indicator />
                    </NativeSelect.Root>
                  </HStack>
                  <DraftTextarea
                    size="xs"
                    rows={2}
                    maxLength={2000}
                    placeholder="Optional chat message..."
                    value={beat.narrative ?? ""}
                    onCommit={(text) => {
                      patchBeat(index, {
                        narrative: text.length > 0 ? text : undefined,
                      } as Partial<B>)
                    }}
                  />
                </Field.Root>

                <TripOutcomesEditor
                  draft={draft}
                  label="Outcomes"
                  helper="Applied when this beat fires."
                  outcomes={(beat.outcomes ?? []) as TripOutcome[]}
                  onChange={(outcomes) =>
                    patchBeat(index, {
                      outcomes: outcomes && outcomes.length > 0 ? outcomes : undefined,
                    } as Partial<B>)
                  }
                />
              </Stack>
            </Box>
          )
        })
      )}

      <Box>
        <Button
          size="xs"
          variant="outline"
          disabled={list.length >= STORY_BEATS_MAX}
          onClick={addBeat}
        >
          + Add beat
        </Button>
      </Box>
    </Stack>
  )
}

function beatWhenLabel(at: StoryBeatAt): string {
  if (at === "arrival") return "start"
  if (at === "departure") return "end"
  return `${at} min`
}

/**
 * A card's collapsible Story heading. Collapsed, the beat editors unmount, so
 * a big map renders far fewer fields; the heading still summarizes the beats.
 */
export function StorySection({
  sectionKey,
  collapsed,
  onToggle,
  beats,
  children,
}: {
  sectionKey: string
  collapsed: boolean
  onToggle: (key: string) => void
  beats: readonly { at: StoryBeatAt }[] | undefined
  children: ReactNode
}) {
  const count = beats?.length ?? 0
  const summary =
    count === 0
      ? "No beats"
      : `${count} ${count === 1 ? "beat" : "beats"} · ${[...(beats ?? [])]
          .sort((a, b) => compareBeatAt(a.at, b.at))
          .map((b) => beatWhenLabel(b.at))
          .join(", ")}`
  return (
    <div className="tb-moment" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        className="tb-moment-heading tb-moment-toggle"
        aria-expanded={!collapsed}
        onClick={() => onToggle(sectionKey)}
      >
        <span>{collapsed ? "▸" : "▾"} Story</span>
        {collapsed ? <span className="tb-moment-summary">{summary}</span> : null}
      </button>
      {collapsed ? null : children}
    </div>
  )
}
