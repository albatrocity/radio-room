import {
  Button,
  Field,
  HStack,
  Input,
  NativeSelect,
  SimpleGrid,
  Stack,
  Text,
} from "@chakra-ui/react"
import type { PollOption, TripOutcome, TripStop } from "@repo/road-trip-map"
import { siteSlugFromName } from "../../tripMap/tripMapDraft"
import type { TripCardDraft } from "../../tripMap/stableProps"
import { DraftInput } from "./DraftField"
import { TripOutcomesEditor } from "./TripBranchFields"

type StoryPoll = Extract<TripOutcome, { kind: "poll" }>

/** Fields for a story-beat `poll` outcome, and what each answer does (ADR 0252, 0295). */
export function TripPollOutcomeFields({
  draft,
  stop,
  outcome,
  onChange,
}: {
  draft: TripCardDraft
  stop: TripStop["kind"]
  outcome: StoryPoll
  onChange: (next: StoryPoll) => void
}) {
  const setOption = (index: number, patch: Partial<PollOption>) =>
    onChange({
      ...outcome,
      options: outcome.options.map((entry, i) => {
        if (i !== index) return entry
        const { narrative, outcomes, ...rest } = { ...entry, ...patch }
        return {
          ...rest,
          ...(narrative ? { narrative } : {}),
          ...(outcomes?.length ? { outcomes } : {}),
        }
      }),
    })
  return (
    <Stack gap="2">
      <SimpleGrid columns={{ base: 1, md: 3 }} gap="2">
        <Field.Root>
          <Field.Label fontSize="xs">Poll id</Field.Label>
          <DraftInput
            size="sm"
            value={outcome.id}
            onCommit={(id) => {
              const next = siteSlugFromName(id) || outcome.id
              onChange({ ...outcome, id: next })
            }}
          />
        </Field.Root>
        <Field.Root gridColumn={{ md: "span 2" }}>
          <Field.Label fontSize="xs">Question</Field.Label>
          <DraftInput
            size="sm"
            maxLength={120}
            value={outcome.question}
            onCommit={(question) => onChange({ ...outcome, question })}
          />
        </Field.Root>
      </SimpleGrid>
      <SimpleGrid columns={{ base: 1, md: 2 }} gap="2">
        <Field.Root>
          <Field.Label fontSize="xs">Minutes open</Field.Label>
          <Input
            size="sm"
            type="number"
            min={0.5}
            max={10}
            step={0.5}
            value={outcome.minutes}
            onChange={(e) => {
              const minutes = Number(e.target.value)
              if (Number.isFinite(minutes) && minutes > 0) {
                onChange({ ...outcome, minutes: Math.min(10, minutes) })
              }
            }}
          />
        </Field.Root>
        <Field.Root>
          <Field.Label fontSize="xs">Timeout / tie =</Field.Label>
          <NativeSelect.Root size="xs">
            <NativeSelect.Field
              value={outcome.default}
              onChange={(e) => onChange({ ...outcome, default: e.target.value })}
            >
              {outcome.options.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </NativeSelect.Field>
            <NativeSelect.Indicator />
          </NativeSelect.Root>
        </Field.Root>
      </SimpleGrid>
      {outcome.options.map((option, optionIndex) => (
        <Stack key={option.id} gap="2" borderWidth="1px" borderRadius="md" p="2">
          <HStack gap="2" align="end">
            <Field.Root flex="1">
              <Field.Label fontSize="xs">Option {optionIndex + 1}</Field.Label>
              <DraftInput
                size="sm"
                maxLength={60}
                value={option.label}
                onCommit={(label) => setOption(optionIndex, { label })}
              />
            </Field.Root>
            <Field.Root flex="1">
              <Field.Label fontSize="xs">Id</Field.Label>
              <DraftInput
                size="sm"
                value={option.id}
                onCommit={(raw) => {
                  const id = siteSlugFromName(raw) || option.id
                  if (outcome.options.some((entry, i) => i !== optionIndex && entry.id === id)) {
                    return
                  }
                  const options = outcome.options.map((entry, i) =>
                    i === optionIndex ? { ...entry, id } : entry,
                  )
                  onChange({
                    ...outcome,
                    options,
                    default: outcome.default === option.id ? id : outcome.default,
                  })
                }}
              />
            </Field.Root>
            <Button
              size="xs"
              variant="ghost"
              colorPalette="red"
              disabled={outcome.options.length <= 2}
              onClick={() => {
                const options = outcome.options.filter((_, i) => i !== optionIndex)
                onChange({
                  ...outcome,
                  options,
                  default: outcome.default === option.id ? options[0]!.id : outcome.default,
                })
              }}
            >
              Remove
            </Button>
          </HStack>
          <DraftInput
            size="xs"
            maxLength={2000}
            aria-label={`Line when ${option.label} wins`}
            placeholder="Optional line when it wins"
            value={option.narrative ?? ""}
            onCommit={(narrative) => setOption(optionIndex, { narrative })}
          />
          <TripOutcomesEditor
            draft={draft}
            stop={stop}
            nested
            label="When it wins"
            addLabel="+ Add winning outcome"
            allowDepart
            allowSteps={stop === "event"}
            outcomes={option.outcomes ?? []}
            onChange={(outcomes) => setOption(optionIndex, { outcomes })}
          />
        </Stack>
      ))}
      <Button
        size="xs"
        variant="subtle"
        alignSelf="start"
        disabled={outcome.options.length >= 4}
        onClick={() => {
          const label = `Option ${outcome.options.length + 1}`
          const base = siteSlugFromName(label) || "option"
          const taken = new Set(outcome.options.map((entry) => entry.id))
          let id = base
          for (let n = 2; taken.has(id); n++) id = `${base}-${n}`
          onChange({
            ...outcome,
            options: [...outcome.options, { id, label }],
          })
        }}
      >
        + Option
      </Button>
      <Text fontSize="xs" color="fg.muted">
        {stop === "event" ? "The event waits for the vote. " : ""}Later beats can also require the
        winner with a “voted …” condition.
      </Text>
    </Stack>
  )
}
