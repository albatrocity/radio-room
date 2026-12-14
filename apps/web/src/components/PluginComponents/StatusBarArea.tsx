import { useLayoutEffect, useState } from "react"
import { createPortal } from "react-dom"
import { Box, HStack } from "@chakra-ui/react"
import ButtonAddToLibrary from "../ButtonAddToLibrary"
import ReactionCounter from "../ReactionCounter"
import { PluginArea } from "./PluginArea"

/** Same cutoff as Chakra `hideFrom="sm"` (sm is 30em). */
const PHONE_MQ = "(max-width: 29.99em)"
export const STATUS_BAR_SLOT_ID = "status-bar-slot"

type Placement = { phone: false } | { phone: true; slot: HTMLElement | null }

function statusBarOnPhone(): boolean {
  return typeof window !== "undefined" && window.matchMedia(PHONE_MQ).matches
}

/**
 * Where `statusBar` paints (ADR 0268). Below `sm` it is the track-reactions
 * row; from `sm` up it stays in the chat column. The slot is read in a layout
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

/**
 * Phone row in place of the track-reactions bar. Hidden until a status bar
 * portals in. Library and the reaction smile stay at the end of the route.
 */
export function StatusBarSlot({ trackId }: { trackId: string }) {
  return (
    <HStack
      hideFrom="sm"
      bg="actionBg"
      px={2}
      py={1}
      gap={1}
      align="center"
      css={{ "&:has(#status-bar-slot:empty)": { display: "none" } }}
    >
      <Box id={STATUS_BAR_SLOT_ID} flex="1" minW={0} />
      <Box flexShrink={0}>
        <ButtonAddToLibrary />
      </Box>
      {trackId ? (
        <Box flexShrink={0}>
          <ReactionCounter
            reactTo={{ type: "track", id: trackId }}
            showAddButton
            darkBg
            embedCounts
          />
        </Box>
      ) : null}
    </HStack>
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
