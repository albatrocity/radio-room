import { Button, NativeSelect, Popover, Portal, Stack, Text } from "@chakra-ui/react"
import { useState } from "react"
import { describeCondition, type TripCondition } from "@repo/road-trip-map"
import { TripConditionField, type ConditionKey } from "./TripConditionField"

/**
 * The editor's key-item condition, drawn like the trip overview export's
 * amber pill (ADR 0230, 0248). No condition: a quiet "+ 🔑 Condition" link,
 * shown only when the trip has key items. A condition: the pill, which opens
 * the full picker in a popover.
 */

export type LayerOption = { id: string; name: string; icon?: string }

/** A read-only amber pill: "🔑 if van has Ticket Stub". */
export function KeyPill({ children, title }: { children: React.ReactNode; title?: string }) {
  return (
    <span className="tb-pill tb-pill-key" title={title ?? "Checked against the van's key items"}>
      🔑 {children}
    </span>
  )
}

/** A read-only purple pill: "only while Overlook is unlocked". */
export function LayerPill({ children, title }: { children: React.ReactNode; title?: string }) {
  return (
    <span
      className="tb-pill tb-pill-layer"
      title={title ?? "The fork exists only while this layer is unlocked"}
    >
      {children}
    </span>
  )
}

export function ConditionControl({
  when,
  keys,
  onChange,
  prefix = "only if",
  addLabel = "Condition",
  help,
}: {
  when: TripCondition | undefined
  keys: ConditionKey[]
  onChange: (when: TripCondition | undefined) => void
  /** Leads the pill text: "only if van has …". */
  prefix?: string
  addLabel?: string
  /** Shown under the picker: when the condition is checked and what happens otherwise. */
  help?: React.ReactNode
}) {
  const [open, setOpen] = useState(false)
  if (!when && keys.length === 0) return null
  const keyName = (id: string) => keys.find((k) => k.id === id)?.name ?? id

  return (
    <Popover.Root
      open={open}
      onOpenChange={(d) => setOpen(d.open)}
      lazyMount
      unmountOnExit
      positioning={{ placement: "bottom-start" }}
    >
      <Popover.Trigger asChild>
        {when ? (
          <button
            type="button"
            className="tb-pill tb-pill-key tb-pill-button"
            title="Edit the key-item condition"
            onClick={(e) => e.stopPropagation()}
          >
            🔑 {prefix} {describeCondition(when, keyName)}
          </button>
        ) : (
          <button
            type="button"
            className="tb-pill-add"
            title="Only run this when the van holds (or lacks) key items"
            onClick={(e) => {
              e.stopPropagation()
              // Start from the common case so the pill appears at once.
              if (keys[0]) onChange({ has: keys[0].id })
            }}
          >
            + 🔑 {addLabel}
          </button>
        )}
      </Popover.Trigger>
      <Portal>
        <Popover.Positioner>
          <Popover.Content width="280px" onClick={(e) => e.stopPropagation()}>
            <Popover.Body>
              <Stack gap="2">
                <Text fontSize="xs" fontWeight="semibold">
                  Key item condition
                </Text>
                <TripConditionField when={when} keys={keys} onChange={onChange} />
                {help ? (
                  <Text fontSize="xs" color="fg.muted">
                    {help}
                  </Text>
                ) : null}
                {when ? (
                  <Button
                    size="2xs"
                    variant="ghost"
                    colorPalette="red"
                    alignSelf="flex-start"
                    onClick={() => {
                      onChange(undefined)
                      setOpen(false)
                    }}
                  >
                    Remove condition
                  </Button>
                ) : null}
              </Stack>
            </Popover.Body>
          </Popover.Content>
        </Popover.Positioner>
      </Portal>
    </Popover.Root>
  )
}

/**
 * A route's layer gate, drawn like the key-item condition: a quiet add link
 * when unset, a purple pill that opens the picker when set. Shown only when
 * the trip has layers (or the route already names one).
 */
export function LayerGateControl({
  layer,
  layers,
  onChange,
  help = "The fork stays off the road while this layer is locked. An open vote is cancelled if it locks; a route the van has already taken stays drivable.",
}: {
  layer: string | undefined
  layers: LayerOption[]
  onChange: (layer: string | undefined) => void
  help?: React.ReactNode
}) {
  const [open, setOpen] = useState(false)
  if (!layer && layers.length === 0) return null

  const known = [...layers]
  if (layer && !known.some((entry) => entry.id === layer)) {
    known.push({ id: layer, name: layer })
  }
  const selected = layer ? (known.find((entry) => entry.id === layer) ?? { id: layer, name: layer }) : null
  const label = selected
    ? `only while ${selected.icon ? `${selected.icon} ` : ""}${selected.name} is unlocked`
    : null

  return (
    <Popover.Root
      open={open}
      onOpenChange={(d) => setOpen(d.open)}
      lazyMount
      unmountOnExit
      positioning={{ placement: "bottom-start" }}
    >
      <Popover.Trigger asChild>
        {label ? (
          <button
            type="button"
            className="tb-pill tb-pill-layer tb-pill-button"
            title="Edit the layer gate"
            onClick={(e) => e.stopPropagation()}
          >
            {label}
          </button>
        ) : (
          <button
            type="button"
            className="tb-pill-add tb-pill-add-layer"
            title="Show this fork only while a layer is unlocked"
            onClick={(e) => {
              e.stopPropagation()
              if (layers[0]) onChange(layers[0].id)
            }}
          >
            + Requires unlocked layer
          </button>
        )}
      </Popover.Trigger>
      <Portal>
        <Popover.Positioner>
          <Popover.Content width="280px" onClick={(e) => e.stopPropagation()}>
            <Popover.Body>
              <Stack gap="2">
                <Text fontSize="xs" fontWeight="semibold">
                  Layer gate
                </Text>
                <NativeSelect.Root size="sm">
                  <NativeSelect.Field
                    aria-label="Layer that keeps this fork on the road"
                    value={layer ?? ""}
                    onChange={(e) => onChange(e.target.value || undefined)}
                  >
                    {known.map((entry) => (
                      <option key={entry.id} value={entry.id}>
                        {entry.icon ? `${entry.icon} ` : ""}
                        {entry.name} is unlocked
                      </option>
                    ))}
                  </NativeSelect.Field>
                  <NativeSelect.Indicator />
                </NativeSelect.Root>
                {help ? (
                  <Text fontSize="xs" color="fg.muted">
                    {help}
                  </Text>
                ) : null}
                {layer ? (
                  <Button
                    size="2xs"
                    variant="ghost"
                    colorPalette="red"
                    alignSelf="flex-start"
                    onClick={() => {
                      onChange(undefined)
                      setOpen(false)
                    }}
                  >
                    Remove
                  </Button>
                ) : null}
              </Stack>
            </Popover.Body>
          </Popover.Content>
        </Popover.Positioner>
      </Portal>
    </Popover.Root>
  )
}
