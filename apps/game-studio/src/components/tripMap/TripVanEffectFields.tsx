import { Field, Input, NativeSelect, SimpleGrid, Stack, Text } from "@chakra-ui/react"
import {
  EVENT_FAMILY_LABELS,
  VAN_EFFECT_KINDS,
  type TripOutcome,
  type VanEffectKind,
  type VanImmuneFamily,
} from "@repo/road-trip-map"

const VAN_EFFECT_LABELS: Record<VanEffectKind, string> = {
  speed: "Speed",
  economy: "Fuel efficiency",
  immune: "Immunity",
  headway: "Headway",
  "waive-fee": "Waive fee",
}

const VAN_IMMUNE_FAMILIES: VanImmuneFamily[] = ["flat", "engine", "jam"]

export function newVanEffect(effect: VanEffectKind): Extract<TripOutcome, { kind: "van-effect" }> {
  const base = { kind: "van-effect" as const, effect, minutes: 5 }
  switch (effect) {
    case "speed":
      return { ...base, effect, factor: 1.5 }
    case "economy":
      return { ...base, effect, factor: 1.25 }
    case "immune":
      return { ...base, effect, family: "flat" }
    case "headway":
      return { ...base, effect, factor: 0.55, durationScale: 0.75 }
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
      <SimpleGrid columns={outcome.effect === "headway" ? 4 : 3} gap="2">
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
        {outcome.effect === "headway" ? (
          <>
            <Field.Root>
              <Field.Label fontSize="xs">Crawl floor</Field.Label>
              <Input
                size="sm"
                type="number"
                min={0.01}
                max={1}
                step={0.05}
                value={outcome.factor ?? 0.55}
                onChange={(e) => {
                  const n = Number(e.target.value)
                  if (Number.isFinite(n) && n > 0 && n <= 1) {
                    onChange({ ...outcome, factor: n })
                  }
                }}
              />
            </Field.Root>
            <Field.Root>
              <Field.Label fontSize="xs">Duration scale</Field.Label>
              <Input
                size="sm"
                type="number"
                min={0.01}
                max={1}
                step={0.05}
                value={outcome.durationScale ?? 0.75}
                onChange={(e) => {
                  const n = Number(e.target.value)
                  if (Number.isFinite(n) && n > 0 && n <= 1) {
                    onChange({ ...outcome, durationScale: n })
                  }
                }}
              />
            </Field.Root>
          </>
        ) : null}
        {outcome.effect === "immune" ? (
          <Field.Root>
            <Field.Label fontSize="xs">Family</Field.Label>
            <NativeSelect.Root size="xs">
              <NativeSelect.Field
                value={outcome.family ?? "flat"}
                onChange={(e) =>
                  onChange({
                    ...outcome,
                    family: e.target.value as VanImmuneFamily,
                  })
                }
              >
                {VAN_IMMUNE_FAMILIES.map((family) => (
                  <option key={family} value={family}>
                    {EVENT_FAMILY_LABELS[family]}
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
            : outcome.effect === "immune"
              ? "Shrugs off matching breakdown events while the grant is live."
              : outcome.effect === "headway"
                ? "Traffic jams crawl no slower than the floor and clear on a shorter clock."
                : "Waives the next roadside or tow fee without spending an AAA card."}
      </Text>
    </Stack>
  )
}
