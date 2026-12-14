import { useLayoutEffect, useState } from "react"
import { createPortal } from "react-dom"
import { Box } from "@chakra-ui/react"
import { PluginArea } from "./PluginArea"

/** Same cutoff as Chakra `hideFrom="sm"` (sm is 30em). */
const PHONE_MQ = "(max-width: 29.99em)"
export const STATUS_BAR_SLOT_ID = "status-bar-slot"

type Placement = { phone: false } | { phone: true; slot: HTMLElement | null }

function statusBarOnPhone(): boolean {
  return typeof window !== "undefined" && window.matchMedia(PHONE_MQ).matches
}

/**
 * Where `statusBar` paints (ADR 0268). Below `sm` it is the player slot;
 * from `sm` up it stays in the chat column. The slot is read in a layout
 * effect so the row does not paint above the chat and then jump.
 */
function useStatusBarPlacement(): Placement {
  const [placement, setPlacement] = useState<Placement>(() =>
    statusBarOnPhone() ? { phone: true, slot: null } : { phone: false },
  )

  useLayoutEffect(() => {
    const mq = window.matchMedia(PHONE_MQ)
    const apply = () => {
      if (!mq.matches) {
        setPlacement({ phone: false })
        return
      }
      setPlacement({ phone: true, slot: document.getElementById(STATUS_BAR_SLOT_ID) })
    }
    apply()
    mq.addEventListener("change", apply)
    return () => mq.removeEventListener("change", apply)
  }, [])

  return placement
}

/** Empty phone slot under the playback controls. Collapses when nothing is portaled in. */
export function StatusBarSlot() {
  return (
    <Box
      id={STATUS_BAR_SLOT_ID}
      hideFrom="sm"
      bg="actionBgLite"
      css={{ "&:empty": { display: "none" } }}
    />
  )
}

/** The single `statusBar` mount. Portals into {@link StatusBarSlot} on a phone. */
export function StatusBarArea() {
  const placement = useStatusBarPlacement()
  const area = <PluginArea area="statusBar" direction="column" spacing={0} />
  if (!placement.phone) return area
  if (!placement.slot) return null
  return createPortal(area, placement.slot)
}
