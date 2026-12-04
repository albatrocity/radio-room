import { useLayoutEffect, useMemo } from "react"
import { countInterfaceGrooveStacks } from "@repo/game-logic"
import { interfaceGrooveParams } from "../lib/screenEffects"
import { useAnimationsEnabled } from "../hooks/useReducedMotion"
import { useCurrentUser, useNow, useUserModifiers } from "../hooks/useActors"

const GROOVE_VARS = [
  "--groove-scale-min",
  "--groove-scale-max",
  "--groove-rotate-min",
  "--groove-rotate-max",
  "--groove-scale-duration",
  "--groove-rotate-duration",
] as const

function clearGroove(root: HTMLElement): void {
  delete root.dataset.interfaceGroove
  for (const name of GROOVE_VARS) {
    root.style.removeProperty(name)
  }
}

/**
 * Applies stack-scaled slow scale + rotate sway to `document.documentElement`
 * while the current user has `INTERFACE_GROOVE_FLAG`. Disabled under reduced motion.
 */
export function InterfaceGrooveEffect() {
  const user = useCurrentUser()
  const modifiers = useUserModifiers(user?.userId)
  const now = useNow()
  const animationsEnabled = useAnimationsEnabled()

  const grooveStacks = useMemo(() => countInterfaceGrooveStacks(modifiers, now), [modifiers, now])
  const params = useMemo(
    () => (animationsEnabled ? interfaceGrooveParams(grooveStacks) : null),
    [animationsEnabled, grooveStacks],
  )

  useLayoutEffect(() => {
    const root = document.documentElement
    if (!params) {
      clearGroove(root)
      return
    }
    root.style.setProperty("--groove-scale-min", (1 - params.scaleAmplitude).toFixed(4))
    root.style.setProperty("--groove-scale-max", (1 + params.scaleAmplitude).toFixed(4))
    root.style.setProperty("--groove-rotate-min", `${(-params.rotateDeg).toFixed(3)}deg`)
    root.style.setProperty("--groove-rotate-max", `${params.rotateDeg.toFixed(3)}deg`)
    root.style.setProperty("--groove-scale-duration", `${params.scaleDurationSec.toFixed(2)}s`)
    root.style.setProperty("--groove-rotate-duration", `${params.rotateDurationSec.toFixed(2)}s`)
    root.dataset.interfaceGroove = "true"

    return () => {
      clearGroove(root)
    }
  }, [params])

  return null
}
