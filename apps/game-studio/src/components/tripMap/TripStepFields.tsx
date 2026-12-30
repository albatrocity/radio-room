import { Checkbox, Field, NativeSelect, SimpleGrid, Stack, Text } from "@chakra-ui/react"
import {
  chargeWaivable,
  FUND_PURPOSE_LABELS,
  incidentFundPurposeSchema,
  TOW_GEAR,
  type TripOutcome,
} from "@repo/road-trip-map"
import { DraftInput } from "./DraftField"
import { GearChecklist } from "./TripChallengeFields"

export type StepOutcome = Extract<TripOutcome, { kind: "charge" | "wait" | "tow" | "refuel" }>
type StepKind = StepOutcome["kind"]
type StepField = {
  key: string
  label: string
  /** Omitted: a number field. */
  text?: { maxLength: number }
  /** Zero is allowed (a free tow). */
  zero?: boolean
  placeholder?: string
  /** Can't be blank; a blank edit is ignored. */
  required?: boolean
}

export const STEP_KINDS = ["charge", "wait", "tow", "refuel"] as const

const COST = { zero: true, placeholder: "Map default" }

const STEP_FIELDS: Record<StepKind, StepField[]> = {
  charge: [
    { key: "baseCost", label: "Cost (coins)", ...COST },
    { key: "provider", label: "Paid to", text: { maxLength: 60 } },
  ],
  wait: [
    { key: "minutes", label: "Minutes", required: true },
    { key: "status", label: "Headline while waiting", text: { maxLength: 40 } },
    { key: "label", label: "Van tab label", text: { maxLength: 60 } },
  ],
  tow: [
    { key: "towCost", label: "Tow cost", ...COST },
    { key: "towWaitMinutes", label: "Minutes until the tow truck" },
    { key: "repairCost", label: "Repair cost", ...COST },
    { key: "repairMinutes", label: "Repair minutes" },
  ],
  refuel: [
    { key: "fee", label: "Delivery fee", ...COST },
    { key: "pricePerGallon", label: "Coins per gallon", zero: true },
    { key: "waitMinutes", label: "Minutes until it arrives" },
    { key: "status", label: "Headline while waiting", text: { maxLength: 40 } },
  ],
}

const STEP_HELP: Record<StepKind, string> = {
  charge: "Everyone shares the cost, the way they share gas.",
  wait: "The van stays put for this long.",
  tow: "Takes the van to the next Mechanic ahead. With none ahead, it's fixed on the shoulder.",
  refuel: "A fuel truck brings a full tank.",
}

function parseNumber(raw: string, zero: boolean | undefined): number | undefined {
  const n = Number(raw)
  return raw.trim() && Number.isFinite(n) && (zero ? n >= 0 : n > 0) ? n : undefined
}

/**
 * Fields for the outcomes that hold the van in order: a charge, a wait, a tow,
 * and a fuel delivery (ADR 0295). Events only.
 */
export function TripStepFields({
  outcome,
  onChange,
}: {
  outcome: StepOutcome
  onChange: (next: StepOutcome) => void
}) {
  const values = outcome as Record<string, unknown>
  const set = (key: string, value: unknown) => {
    const next: Record<string, unknown> = { ...outcome }
    if (value === undefined) delete next[key]
    else next[key] = value
    onChange(next as StepOutcome)
  }
  return (
    <Stack gap="2">
      <SimpleGrid columns={2} gap="2">
        {outcome.kind === "charge" ? (
          <Field.Root>
            <Field.Label fontSize="xs">What for</Field.Label>
            <NativeSelect.Root size="xs">
              <NativeSelect.Field
                value={outcome.purpose}
                onChange={(e) => {
                  const purpose = incidentFundPurposeSchema.safeParse(e.target.value)
                  if (purpose.success) onChange({ ...outcome, purpose: purpose.data })
                }}
              >
                {incidentFundPurposeSchema.options.map((purpose) => (
                  <option key={purpose} value={purpose}>
                    {FUND_PURPOSE_LABELS[purpose]}
                  </option>
                ))}
              </NativeSelect.Field>
              <NativeSelect.Indicator />
            </NativeSelect.Root>
          </Field.Root>
        ) : null}
        {STEP_FIELDS[outcome.kind].map((field) => (
          <Field.Root key={field.key}>
            <Field.Label fontSize="xs">{field.label}</Field.Label>
            <DraftInput
              size="xs"
              {...(field.text ? { maxLength: field.text.maxLength } : { type: "number", min: 0 })}
              placeholder={field.placeholder}
              value={values[field.key] !== undefined ? String(values[field.key]) : ""}
              onCommit={(raw) => {
                const value = field.text ? raw.trim() || undefined : parseNumber(raw, field.zero)
                if (value === undefined && field.required) return
                set(field.key, value)
              }}
            />
          </Field.Root>
        ))}
      </SimpleGrid>
      {outcome.kind === "charge" ? (
        <Checkbox.Root
          size="sm"
          checked={chargeWaivable(outcome)}
          onCheckedChange={({ checked }) => set("waivable", checked === true)}
        >
          <Checkbox.HiddenInput />
          <Checkbox.Control />
          <Checkbox.Label fontSize="xs">An AAA card can cover it</Checkbox.Label>
        </Checkbox.Root>
      ) : null}
      {outcome.kind === "tow" ? (
        <GearChecklist
          items={TOW_GEAR}
          value={outcome.gear}
          onChange={(gear) => set("gear", gear)}
        />
      ) : null}
      <Text fontSize="xs" color="fg.muted">
        {STEP_HELP[outcome.kind]} Steps run in order, after any challenge or poll on this event.
      </Text>
    </Stack>
  )
}
