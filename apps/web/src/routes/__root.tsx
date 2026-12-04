import { useLayoutEffect, useMemo } from "react"
import { Outlet, createRootRoute } from "@tanstack/react-router"
import { hasInterfaceDarkMode } from "@repo/game-logic"
import { InterfaceGrooveEffect } from "../components/InterfaceGrooveEffect"
import { Provider } from "../components/ui/provider"
import { useCurrentUser, useNow, useUserModifiers } from "../hooks/useActors"
import { dismissLaunchSplash } from "../lib/launchSplash"

export const Route = createRootRoute({
  component: RootComponent,
})

function RootComponent() {
  const user = useCurrentUser()
  const modifiers = useUserModifiers(user?.userId)
  const now = useNow()
  const forceDark = useMemo(() => hasInterfaceDarkMode(modifiers, now), [modifiers, now])

  useLayoutEffect(() => {
    dismissLaunchSplash()
  }, [])

  return (
    <Provider forcedTheme={forceDark ? "dark" : undefined}>
      <InterfaceGrooveEffect />
      <Outlet />
    </Provider>
  )
}
