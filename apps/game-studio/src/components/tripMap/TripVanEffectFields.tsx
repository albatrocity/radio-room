import { Field, Input, NativeSelect, SimpleGrid, Stack, Text } from "@chakra-ui/react"
import {
  roadTripItemId,
  VAN_EFFECT_KINDS,
  VAN_PARTS,
  type TripOutcome,
  type VanEffectKind,
} from "@repo/road-trip-map"

const VAN_EFFECT_LABELS: Record<VanEffectKind, string> = {
  speed: "Speed",
  economy: "Fuel efficiency",
  "loan-part": "Loan a part",
  "waive-fee": "Waive fee",
}

const PART_OPTIONS = VAN_PARTS.map((part) => ({
  id: roadTripItemId(part.shortId),
  label: `${part.emoji} ${part.name}`,
}))

export function newVanEffect(effect: VanEffectKind): Extract<TripOutcome, { kind: "van-effect" }> {
  const base = { kind: "van-effect" as const, effect, minutes: 5 }
  switch (effect) {
    case "speed":
      return { ...base, effect, factor: 1.5 }
    case "economy":
      return { ...base, effect, factor: 1.25 }
    case "loan-part":
      return { ...base, effect, part: PART_OPTIONS[0]!.id }
    case "waive-fee":
      return { ...base, effect }
  }
}

export function vanEffectKindOptions(): { id: string; label: string }[] {
  return VAN_EFFECT_KINDS.map((effect) => ({
    id: effect,
    label: VAN_EFFECT_LABELS[effect],
  }))
}

type VanEffect = Extract<TripOutcome, { kind: "van-effect" }>

/** Fields for a `van-effect` outcome (ADR 0251). */
export function TripVanEffectFields({
  outcome,
  onChange,
}: {
  outcome: VanEffect
  onChange: (next: VanEffect) => void
}) {
  return (
    <Stack gap="2">
      <SimpleGrid columns={3} gap="2">
        <Field.Root>
          <Field.Label fontSize="xs">Minutes</Field.Label>
          <Input
            size="sm"
            type="number"
            min={0.1}
            max={60}
            step={0.5}
            value={outcome.minutes}
            onChange={(e) => {
              const n = Number(e.target.value)
              if (Number.isFinite(n) && n > 0) {
                onChange({ ...outcome, minutes: Math.min(60, n) })
              }
            }}
          />
        </Field.Root>
        {outcome.effect === "speed" || outcome.effect === "economy" ? (
          <Field.Root>
            <Field.Label fontSize="xs">
              Factor ({outcome.effect === "speed" ? "× mph" : "× mpg"})
            </Field.Label>
            <Input
              size="sm"
              type="number"
              min={0.01}
              max={4}
              step={0.05}
              value={outcome.factor ?? 1.5}
              onChange={(e) => {
                const n = Number(e.target.value)
                if (Number.isFinite(n) && n > 0 && n !== 1) {
                  onChange({ ...outcome, factor: Math.min(4, n) })
                }
              }}
            />
          </Field.Root>
        ) : null}
        {outcome.effect === "loan-part" ? (
          <Field.Root>
            <Field.Label fontSize="xs">Part</Field.Label>
            <NativeSelect.Root size="xs">
              <NativeSelect.Field
                value={outcome.part ?? ""}
                onChange={(e) => onChange({ ...outcome, part: e.target.value })}
              >
                {PART_OPTIONS.map((part) => (
                  <option key={part.id} value={part.id}>
                    {part.label}
                  </option>
                ))}
              </NativeSelect.Field>
              <NativeSelect.Indicator />
            </NativeSelect.Root>
          </Field.Root>
        ) : null}
        <Field.Root>
          <Field.Label fontSize="xs">Label (optional)</Field.Label>
          <Input
            size="sm"
            maxLength={40}
            value={outcome.label ?? ""}
            placeholder="Van tab copy"
            onChange={(e) => {
              const label = e.target.value.trim()
              if (!label) {
                const { label: _drop, ...rest } = outcome
                onChange(rest)
              } else {
                onChange({ ...outcome, label: label.slice(0, 40) })
              }
            }}
          />
        </Field.Root>
      </SimpleGrid>
      <Text fontSize="xs" color="fg.muted">
        {outcome.effect === "speed"
          ? "Multiplies cruising speed for the duration (above 1 boosts, below 1 slows)."
          : outcome.effect === "economy"
            ? "Multiplies fuel efficiency for the duration (above 1 burns less)."
            : outcome.effect === "loan-part"
              ? "Challenges that list this part treat it as fitted for the duration. It doesn't change speed or fuel."
              : "Waives the next roadside or tow fee without spending an AAA card."}
      </Text>
    </Stack>
  )
}
