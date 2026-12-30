import {
  Box,
  Checkbox,
  Field,
  HStack,
  NativeSelect,
  SimpleGrid,
  Stack,
  Text,
} from "@chakra-ui/react"
import {
  CHALLENGE_GEAR,
  gearHelp,
  type ChallengeResult,
  type GearSpec,
  type StoryChallengeOutcome,
  type TripStop,
} from "@repo/road-trip-map"
import { DraftInput, DraftTextarea } from "./DraftField"
import { TripOutcomesEditor } from "./TripBranchFields"
import type { TripCardDraft } from "../../tripMap/stableProps"

/** `obj` without `key` when `value` is undefined. */
export function withOptional<T extends object, K extends keyof T>(
  obj: T,
  key: K,
  value: T[K] | undefined,
): T {
  if (value !== undefined) return { ...obj, [key]: value }
  const { [key]: _drop, ...rest } = obj
  return rest as T
}

/** A positive number up to `max`, or undefined for blank or nonsense. */
export function positiveNumber(raw: string, max: number): number | undefined {
  const n = Number(raw)
  return raw.trim() && Number.isFinite(n) && n > 0 ? Math.min(max, n) : undefined
}

/** Which catalog items help; what each does comes from the item (ADR 0295). */
export function GearChecklist({
  items,
  value,
  onChange,
}: {
  items: readonly GearSpec[]
  value: string[] | undefined
  onChange: (next: string[] | undefined) => void
}) {
  const picked = value ?? []
  return (
    <SimpleGrid columns={{ base: 1, md: 2 }} gap="1.5">
      {items.map((item) => (
        <Checkbox.Root
          key={item.shortId}
          size="sm"
          alignItems="flex-start"
          checked={picked.includes(item.shortId)}
          onCheckedChange={({ checked }) => {
            const next = checked
              ? [...picked, item.shortId]
              : picked.filter((id) => id !== item.shortId)
            onChange(next.length > 0 ? next : undefined)
          }}
        >
          <Checkbox.HiddenInput />
          <Checkbox.Control />
          <Checkbox.Label fontSize="xs">
            {item.emoji} {item.name}
            <Text as="span" display="block" color="fg.muted" fontWeight="normal">
              {gearHelp(item.gear)}
            </Text>
          </Checkbox.Label>
        </Checkbox.Root>
      ))}
    </SimpleGrid>
  )
}

/** What happens when the room solves it, or when time runs out. */
function ChallengeResultFields({
  draft,
  stop,
  label,
  helper,
  placeholder,
  addLabel,
  result,
  onChange,
}: {
  draft: TripCardDraft
  stop: TripStop["kind"]
  label: string
  helper: string
  placeholder: string
  addLabel: string
  result: ChallengeResult | undefined
  onChange: (next: ChallengeResult | undefined) => void
}) {
  // Speaker and variant authored in JSON survive edits to the line and outcomes.
  const patch = (change: ChallengeResult) => {
    const { narrative, outcomes, ...rest } = { ...result, ...change }
    if (!narrative && !outcomes?.length) {
      onChange(undefined)
      return
    }
    onChange({
      ...rest,
      ...(narrative ? { narrative } : {}),
      ...(outcomes?.length ? { outcomes } : {}),
    })
  }
  return (
    <Box borderLeftWidth="2px" borderColor="border" ps="2">
      <Stack gap="1.5">
        <Text fontSize="xs" fontWeight="medium">
          {label}
        </Text>
        <DraftTextarea
          size="xs"
          rows={2}
          aria-label={`${label} narrative`}
          placeholder={placeholder}
          value={result?.narrative ?? ""}
          onCommit={(narrative) => patch({ narrative: narrative.trim() || undefined })}
        />
        <TripOutcomesEditor
          draft={draft}
          stop={stop}
          nested
          label="Outcomes"
          helper={helper}
          addLabel={addLabel}
          allowDepart
          allowSteps={stop === "event"}
          outcomes={result?.outcomes ?? []}
          onChange={(outcomes) => patch({ outcomes })}
        />
      </Stack>
    </Box>
  )
}

/** Fields for a `challenge` outcome (ADR 0274, 0295). */
export function ChallengeOutcomeFields({
  draft,
  stop,
  outcome,
  onChange,
}: {
  draft: TripCardDraft
  stop: TripStop["kind"]
  outcome: StoryChallengeOutcome
  onChange: (next: StoryChallengeOutcome) => void
}) {
  const set = <K extends keyof StoryChallengeOutcome>(
    key: K,
    value: StoryChallengeOutcome[K] | undefined,
  ) => onChange(withOptional(outcome, key, value))

  // Edits the first answer resolution and keeps the rest, so ids and extra
  // resolutions authored in JSON survive.
  const [answers, ...others] = outcome.resolutions ?? []
  const crawls = outcome.pace !== undefined
  // Gear that only eases a crawl does nothing for a van that's stopped.
  const gear = CHALLENGE_GEAR.filter(
    (item) => crawls || item.gear.kind !== "ease" || outcome.gear?.includes(item.shortId),
  )
  const timed = outcome.holdUntilMinutes !== undefined

  return (
    <Stack gap="2">
      <SimpleGrid columns={2} gap="2">
        <Field.Root>
          <Field.Label fontSize="xs">Id</Field.Label>
          <DraftInput
            size="xs"
            maxLength={64}
            aria-label="Challenge id"
            placeholder="challenge-id"
            value={outcome.id}
            onCommit={(id) => onChange({ ...outcome, id: id.trim() || outcome.id })}
          />
        </Field.Root>
        <Field.Root>
          <Field.Label fontSize="xs">Strip label (optional)</Field.Label>
          <DraftInput
            size="xs"
            maxLength={60}
            aria-label="Strip label"
            placeholder="The prompt"
            value={outcome.label ?? ""}
            onCommit={(label) => set("label", label.trim() || undefined)}
          />
        </Field.Root>
      </SimpleGrid>
      <Field.Root>
        <Field.Label fontSize="xs">Prompt (optional)</Field.Label>
        <DraftInput
          size="xs"
          maxLength={500}
          aria-label="Challenge prompt"
          placeholder="Posted as a road sign"
          value={outcome.prompt ?? ""}
          onCommit={(prompt) => set("prompt", prompt.trim() || undefined)}
        />
      </Field.Root>

      {stop === "event" ? (
        <HStack gap="2" align="end">
          <Field.Root w="auto">
            <Field.Label fontSize="xs">While it's open, the van</Field.Label>
            <NativeSelect.Root size="xs">
              <NativeSelect.Field
                aria-label="While it's open, the van"
                value={crawls ? "crawls" : "stops"}
                onChange={(e) => set("pace", e.target.value === "crawls" ? 0.4 : undefined)}
              >
                <option value="stops">Stops</option>
                <option value="crawls">Crawls</option>
              </NativeSelect.Field>
              <NativeSelect.Indicator />
            </NativeSelect.Root>
          </Field.Root>
          {crawls ? (
            <Field.Root w="110px">
              <Field.Label fontSize="xs">% of its speed</Field.Label>
              <DraftInput
                size="xs"
                type="number"
                min={5}
                max={95}
                step={5}
                aria-label="Percent of its speed"
                value={String(Math.round((outcome.pace ?? 0.4) * 100))}
                onCommit={(raw) => {
                  const percent = positiveNumber(raw, 95)
                  if (percent !== undefined) set("pace", percent / 100)
                }}
              />
            </Field.Root>
          ) : null}
        </HStack>
      ) : null}

      <Field.Root>
        <Field.Label fontSize="xs">Answers in chat</Field.Label>
        <DraftTextarea
          size="xs"
          rows={2}
          aria-label="Accepted answers"
          placeholder="One per line. Leave empty when only an item or time solves it."
          value={(answers?.acceptedAnswers ?? []).join("\n")}
          onCommit={(raw) => {
            const acceptedAnswers = raw
              .split("\n")
              .map((line) => line.trim())
              .filter(Boolean)
              .slice(0, 12)
            const next =
              acceptedAnswers.length > 0
                ? [{ ...(answers ?? { kind: "answer" as const }), acceptedAnswers }, ...others]
                : others
            set("resolutions", next.length > 0 ? next : undefined)
          }}
        />
      </Field.Root>

      <Stack gap="1">
        <Text fontSize="xs" fontWeight="medium">
          Items that help
        </Text>
        <GearChecklist items={gear} value={outcome.gear} onChange={(next) => set("gear", next)} />
      </Stack>

      <SimpleGrid columns={2} gap="2">
        <Field.Root>
          <Field.Label fontSize="xs">Time limit (minutes)</Field.Label>
          <DraftInput
            size="xs"
            type="number"
            aria-label="Time limit minutes"
            placeholder="None"
            value={timed ? String(outcome.holdUntilMinutes) : ""}
            onCommit={(raw) => set("holdUntilMinutes", positiveNumber(raw, 240))}
          />
          <Field.HelperText fontSize="xs">
            {timed
              ? "The room sees a countdown."
              : "The van waits until it's solved or the host lets it go."}
          </Field.HelperText>
        </Field.Root>
        <Field.Root>
          <Field.Label fontSize="xs">Expected minutes</Field.Label>
          <DraftInput
            size="xs"
            type="number"
            aria-label="Expected minutes"
            placeholder="For the ETA"
            value={outcome.expectedMinutes !== undefined ? String(outcome.expectedMinutes) : ""}
            onCommit={(raw) => set("expectedMinutes", positiveNumber(raw, 60))}
          />
        </Field.Root>
      </SimpleGrid>

      <ChallengeResultFields
        draft={draft}
        stop={stop}
        label="When it's solved"
        helper="Runs when the room solves it. Leave now does not run this."
        placeholder="Optional line when the room solves it"
        addLabel="+ Add solved outcome"
        result={outcome.onSolve}
        onChange={(next) => set("onSolve", next)}
      />
      {timed || outcome.onExpire ? (
        <ChallengeResultFields
          draft={draft}
          stop={stop}
          label="If time runs out"
          helper="Runs when the time limit passes unsolved."
          placeholder="Optional line when time runs out"
          addLabel="+ Add out-of-time outcome"
          result={outcome.onExpire}
          onChange={(next) => set("onExpire", next)}
        />
      ) : null}
    </Stack>
  )
}
