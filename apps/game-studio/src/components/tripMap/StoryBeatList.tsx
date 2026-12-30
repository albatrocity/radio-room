import { Box, Button, Field, HStack, NativeSelect, Stack, Text } from "@chakra-ui/react"
import {
  beatIsStrictlyAfter,
  beatWhenAt,
  compareBeatAt,
  conditionReadsChose,
  conditionReadsSolved,
  NARRATIVE_VARIANTS,
  SITE_NARRATIVE_VARIANTS,
  STORY_BEATS_MAX,
  type BeatWhenAt,
  type NarrativeVariant,
  type SiteNarrativeVariant,
  type StoryBeatAt,
  type TripCondition,
  type TripOutcome,
} from "@repo/road-trip-map"
import { DraftInput, DraftTextarea } from "./DraftField"
import { TripOutcomesEditor } from "./TripBranchFields"
import {
  ConditionControl,
  type ConditionChallenge,
  type ConditionPoll,
} from "./TripConditionPill"
import type { TripCardDraft } from "../../tripMap/stableProps"
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react"

type AnyBeat = {
  at: StoryBeatAt
  when?: TripCondition
  whenAt?: BeatWhenAt
  narrative?: string
  narrativeVariant?: string
  speaker?: string
  outcomes?: unknown[]
}

type Props<B extends AnyBeat> = {
  mode: "site" | "event"
  draft: TripCardDraft
  beats: B[] | undefined
  allowDeparture?: boolean
  /** Arrival and elapsed beats may offer Leave now. */
  canDepart?: boolean
  onChange: (next: B[] | undefined) => void
}

function slotKind(at: StoryBeatAt): "arrival" | "elapsed" | "departure" {
  if (at === "arrival" || at === "departure") return at
  return "elapsed"
}

/** Array indexes in display order: chronological, ties in authored order. */
function displayOrder(list: readonly { at: StoryBeatAt }[]): number[] {
  return list
    .map((beat, index) => ({ beat, index }))
    .sort((a, b) => compareBeatAt(a.beat.at, b.beat.at) || a.index - b.index)
    .map(({ index }) => index)
}

/**
 * Timing for a beat inserted between two neighbors so it sorts between them:
 * the shared slot when they match, else a midpoint in minutes.
 */
export function beatAtBetween(before: StoryBeatAt, after: StoryBeatAt): StoryBeatAt {
  if (before === after) return before
  const round = (n: number) => Math.round(n * 100) / 100
  if (typeof before === "number" && typeof after === "number") return round((before + after) / 2)
  if (before === "arrival" && typeof after === "number") return round(after / 2)
  if (typeof before === "number" && after === "departure") return round(before + 1)
  // Arrival then departure: stay with arrival, right after the earlier beat.
  return before
}

/**
 * Timing for a beat appended after the chronologically last beat: empty →
 * arrival; after arrival → 1 min; after a timed beat → one minute later (capped
 * at 240); after departure → another departure when allowed.
 */
export function nextAppendedBeatAt(
  beats: readonly { at: StoryBeatAt }[],
  allowDeparture = true,
): StoryBeatAt {
  if (beats.length === 0) return "arrival"
  const lastIndex = displayOrder(beats)[beats.length - 1]!
  const last = beats[lastIndex]!.at
  if (last === "arrival") return 1
  if (typeof last === "number") {
    const later = Math.round((last + 1) * 100) / 100
    return Math.min(240, later)
  }
  return allowDeparture ? "departure" : 1
}

/** Chip colours per slot, matching the trip overview export's timeline. */
const TIMING_CHIP = {
  arrival: { bg: "green.subtle", color: "green.fg" },
  elapsed: { bg: "blue.subtle", color: "blue.fg" },
  departure: { bg: "gray.muted", color: "gray.fg" },
} as const

/** Polls opened on strictly earlier beats of the same stop or event (ADR 0252). */
function pollsBeforeBeat(list: readonly AnyBeat[], beatIndex: number): ConditionPoll[] {
  const current = list[beatIndex]
  if (!current) return []
  const polls: ConditionPoll[] = []
  const seen = new Set<string>()
  for (let i = 0; i < list.length; i++) {
    if (i === beatIndex) continue
    const beat = list[i]!
    if (!beatIsStrictlyAfter(current.at, beat.at)) continue
    for (const raw of beat.outcomes ?? []) {
      const outcome = raw as TripOutcome
      if (!outcome || typeof outcome !== "object" || outcome.kind !== "poll") continue
      if (seen.has(outcome.id)) continue
      seen.add(outcome.id)
      polls.push({
        id: outcome.id,
        question: outcome.question,
        options: outcome.options.map((option) => ({ id: option.id, label: option.label })),
      })
    }
  }
  return polls
}

/** Challenges opened on strictly earlier beats of the same stop (ADR 0274). */
function challengesBeforeBeat(list: readonly AnyBeat[], beatIndex: number): ConditionChallenge[] {
  const current = list[beatIndex]
  if (!current) return []
  const challenges: ConditionChallenge[] = []
  const seen = new Set<string>()
  for (let i = 0; i < list.length; i++) {
    if (i === beatIndex) continue
    const beat = list[i]!
    if (!beatIsStrictlyAfter(current.at, beat.at)) continue
    for (const raw of beat.outcomes ?? []) {
      const outcome = raw as TripOutcome
      if (!outcome || typeof outcome !== "object" || outcome.kind !== "challenge") continue
      if (seen.has(outcome.id)) continue
      seen.add(outcome.id)
      challenges.push({
        id: outcome.id,
        ...(outcome.prompt ? { prompt: outcome.prompt } : {}),
      })
    }
  }
  return challenges
}

export function StoryBeatList<B extends AnyBeat>({
  mode,
  draft,
  beats,
  allowDeparture = true,
  canDepart = false,
  onChange,
}: Props<B>) {
  const list = beats ?? []
  const variants = mode === "site" ? SITE_NARRATIVE_VARIANTS : NARRATIVE_VARIANTS
  const defaultVariant = mode === "site" ? "site" : "info"
  const characters = draft.characters ?? []
  const order = displayOrder(list)
  const indexed = order.map((index) => ({ beat: list[index]!, index }))

  // A beat to scroll to and flash once the list re-renders in its new order.
  const containerRef = useRef<HTMLDivElement>(null)
  const [reveal, setReveal] = useState<{ index: number; nonce: number } | null>(null)
  const revealBeat = (index: number) => setReveal((r) => ({ index, nonce: (r?.nonce ?? 0) + 1 }))
  const expectGrowth = useRef(false)
  const prevLength = useRef(list.length)

  // A beat added from outside (the card's "+ Add" menu) is appended: reveal it too.
  useEffect(() => {
    const grew = list.length === prevLength.current + 1
    prevLength.current = list.length
    if (grew && !expectGrowth.current) revealBeat(list.length - 1)
    expectGrowth.current = false
  }, [list.length])

  useEffect(() => {
    if (!reveal) return
    const el = containerRef.current?.querySelector<HTMLElement>(
      `[data-beat-index="${reveal.index}"]`,
    )
    if (!el) return
    el.scrollIntoView({ behavior: "smooth", block: "nearest" })
    el.classList.remove("tb-beat-flash")
    void el.offsetWidth // restart the animation
    el.classList.add("tb-beat-flash")
    const timer = window.setTimeout(() => el.classList.remove("tb-beat-flash"), 1600)
    return () => window.clearTimeout(timer)
  }, [reveal])

  const commit = (next: B[]) => onChange(next.length > 0 ? next : undefined)

  const patchBeat = (index: number, patch: Partial<B>) => {
    const next = list.map((b, i) => (i === index ? ({ ...b, ...patch } as B) : b))
    commit(next)
    // A new timing that moves the beat in the list: follow it there.
    if ("at" in patch && displayOrder(next).indexOf(index) !== order.indexOf(index)) {
      revealBeat(index)
    }
  }

  const removeBeat = (index: number) => {
    commit(list.filter((_, i) => i !== index))
  }

  const blankBeat = (at: StoryBeatAt) =>
    ({
      at,
      ...(mode === "site" ? { narrativeVariant: "site" as SiteNarrativeVariant } : {}),
    }) as B

  const addBeat = () => {
    if (list.length >= STORY_BEATS_MAX) return
    expectGrowth.current = true
    const at = nextAppendedBeatAt(list, allowDeparture)
    commit([...list, blankBeat(at)])
    revealBeat(list.length)
  }

  /** Insert right after array index `afterIndex`, timed to sort before `beforeIndex`. */
  const insertBetween = (afterIndex: number, beforeIndex: number) => {
    if (list.length >= STORY_BEATS_MAX) return
    const at = beatAtBetween(list[afterIndex]!.at, list[beforeIndex]!.at)
    // Splicing just after the earlier beat keeps it first among equal timings.
    const position = afterIndex + 1
    expectGrowth.current = true
    commit([...list.slice(0, position), blankBeat(at), ...list.slice(position)])
    revealBeat(position)
  }

  const keyItems = (draft.keyItems ?? []).map((k) => ({ id: k.id, name: k.name }))

  return (
    <Stack gap="2" ref={containerRef}>
      {indexed.length === 0 ? (
        <Text fontSize="xs" color="fg.muted">
          No story beats yet. Add arrival, timed, or departure beats.
        </Text>
      ) : (
        <Stack gap="2" className="tb-beat-timeline">
        {indexed.map(({ beat, index }, position) => {
          const kind = slotKind(beat.at)
          const elapsed = typeof beat.at === "number" ? beat.at : 1
          const previous = position > 0 ? indexed[position - 1] : undefined
          return (
            <Fragment key={index}>
            {previous ? (
              <div className="tb-beat-insert">
                <button
                  type="button"
                  className="tb-beat-insert-button"
                  disabled={list.length >= STORY_BEATS_MAX}
                  title={
                    list.length >= STORY_BEATS_MAX
                      ? `At most ${STORY_BEATS_MAX} beats`
                      : "Insert a beat here"
                  }
                  aria-label="Insert a beat here"
                  onClick={() => insertBetween(previous.index, index)}
                >
                  +
                </button>
              </div>
            ) : null}
            <Box
              data-beat-index={index}
              className="tb-beat tb-beat-row"
              p="2.5"
              borderWidth="1px"
              borderRadius="md"
              borderColor="border.subtle"
              bg="bg.subtle"
            >
              <Stack gap="2">
                <HStack justify="space-between" align="center" wrap="wrap" gap="2">
                  <HStack gap="2" align="center" wrap="wrap">
                    {/* The timing select doubles as the timeline's coloured time chip. */}
                    <NativeSelect.Root size="xs" w="auto">
                      <NativeSelect.Field
                        aria-label="Beat timing"
                        {...TIMING_CHIP[kind]}
                        fontSize="10.5px"
                        fontWeight="700"
                        letterSpacing="0.04em"
                        textTransform="uppercase"
                        borderColor="transparent"
                        ps="2"
                        pe="6"
                        h="6"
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
                    <ConditionControl
                      when={beat.when}
                      keys={keyItems}
                      polls={pollsBeforeBeat(list, index)}
                      challenges={challengesBeforeBeat(list, index)}
                      onChange={(when) => {
                        if (!when) {
                          const { when: _w, whenAt: _a, ...rest } = beat
                          patchBeat(index, { ...rest, when: undefined, whenAt: undefined } as Partial<B>)
                          return
                        }
                        if ((conditionReadsChose(when) || conditionReadsSolved(when)) && beat.whenAt) {
                          const { whenAt: _a, ...rest } = beat
                          patchBeat(index, { ...rest, when, whenAt: undefined } as Partial<B>)
                          return
                        }
                        patchBeat(index, { when } as Partial<B>)
                      }}
                      help={
                        beat.at === "departure"
                          ? `Checked as the ${mode === "site" ? "van leaves" : "event clears"}. If it fails, this beat is skipped.`
                          : conditionReadsChose(beat.when)
                            ? `Poll conditions wait until the vote, then arm if they still hold. If the minute has passed, the beat fires then.`
                            : conditionReadsSolved(beat.when)
                              ? `Challenge conditions are checked live at this minute, so a "not solved" hint skips once the room solves it. A beat that needs the solve waits for it, and fires then if its minute has passed.`
                            : kind === "elapsed" && beatWhenAt(beat) === "now"
                              ? "Checked when this minute arrives. If the van does not hold the key then, the beat is skipped."
                              : kind === "elapsed"
                                ? `Checked as the ${mode === "site" ? "van parks" : "event starts"}. A later beat can take the key and this one still fires.`
                                : `Checked as the ${mode === "site" ? "van parks" : "event starts"}. If it fails, this beat is skipped.`
                      }
                    />
                    {kind === "elapsed" && beat.when && !conditionReadsChose(beat.when) && !conditionReadsSolved(beat.when) ? (
                      <NativeSelect.Root size="xs" w="110px">
                        <NativeSelect.Field
                          aria-label="When the condition is checked"
                          value={beatWhenAt(beat)}
                          onChange={(e) => {
                            const value = e.target.value as BeatWhenAt
                            if (value === "arrival") {
                              const { whenAt: _drop, ...rest } = beat
                              patchBeat(index, { ...rest, whenAt: undefined } as Partial<B>)
                              return
                            }
                            patchBeat(index, { whenAt: "now" } as Partial<B>)
                          }}
                        >
                          <option value="arrival">At arrival</option>
                          <option value="now">Now</option>
                        </NativeSelect.Field>
                        <NativeSelect.Indicator />
                      </NativeSelect.Root>
                    ) : null}
                  </HStack>
                  <Button
                    size="2xs"
                    variant="ghost"
                    colorPalette="red"
                    aria-label="Remove beat"
                    title="Remove beat"
                    onClick={() => removeBeat(index)}
                  >
                    ✕
                  </Button>
                </HStack>


                <Field.Root>
                  <HStack justify="space-between" w="full" mb="1" gap="2" flexWrap="wrap">
                    <Field.Label fontSize="xs" mb="0">
                      Chat line
                    </Field.Label>
                    <HStack gap="1">
                      <NativeSelect.Root size="xs" w="130px">
                        <NativeSelect.Field
                          aria-label="Speaker"
                          value={beat.speaker ?? ""}
                          onChange={(e) => {
                            const speaker = e.target.value || undefined
                            if (speaker) {
                              patchBeat(index, {
                                speaker,
                                narrativeVariant: undefined,
                              } as Partial<B>)
                            } else {
                              patchBeat(index, { speaker: undefined } as Partial<B>)
                            }
                          }}
                        >
                          <option value="">Narrator</option>
                          {characters.map((character) => (
                            <option key={character.id} value={character.id}>
                              {character.icon} {character.name}
                            </option>
                          ))}
                        </NativeSelect.Field>
                        <NativeSelect.Indicator />
                      </NativeSelect.Root>
                      <NativeSelect.Root size="xs" w="110px" disabled={Boolean(beat.speaker)}>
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
                  stop={mode}
                  label="Outcomes"
                  allowDepart={canDepart && beat.at !== "departure"}
                  allowAdjustPrice={beat.at !== "departure"}
                  allowChallenge={beat.at !== "departure"}
                  allowSteps={mode === "event" && beat.at !== "departure"}
                  outcomes={(beat.outcomes ?? []) as TripOutcome[]}
                  onChange={(outcomes) =>
                    patchBeat(index, {
                      outcomes: outcomes && outcomes.length > 0 ? outcomes : undefined,
                    } as Partial<B>)
                  }
                />
              </Stack>
            </Box>
            </Fragment>
          )
        })}
        </Stack>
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
