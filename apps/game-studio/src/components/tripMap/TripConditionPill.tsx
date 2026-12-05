import { Button, Popover, Portal, Stack, Text } from "@chakra-ui/react"
import { useState } from "react"
import { describeCondition, type TripCondition } from "@repo/road-trip-map"
import { TripConditionField, type ConditionKey } from "./TripConditionField"

/**
 * The editor's key-item condition, drawn like the trip overview export's
 * amber pill (ADR 0230, 0248). No condition: a quiet "+ 🔑 Condition" link,
 * shown only when the trip has key items. A condition: the pill, which opens
 * the full picker in a popover.
 */

/** A read-only amber pill: "🔑 if van has Ticket Stub". */
export function KeyPill({ children, title }: { children: React.ReactNode; title?: string }) {
  return (
    <span className="tb-pill tb-pill-key" title={title ?? "Checked against the van's key items"}>
      🔑 {children}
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
