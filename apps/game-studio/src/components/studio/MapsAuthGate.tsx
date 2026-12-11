"use client"

import { Box, Spinner } from "@chakra-ui/react"
import { useSession } from "@repo/auth/client"
import { MapsLoginPage } from "./MapsLoginPage"

/**
 * Hosted maps origin requires a platform admin session (ADR 0263), same gate as
 * the scheduler.
 */
export function MapsAuthGate({ children }: { children: React.ReactNode }) {
  const { data: session, isPending } = useSession()
  const isAdmin = !!session && (session.user as { role?: string }).role === "admin"

  if (isPending) {
    return (
      <Box display="flex" alignItems="center" justifyContent="center" minH="100dvh">
        <Spinner size="xl" />
      </Box>
    )
  }

  if (!isAdmin) {
    return <MapsLoginPage />
  }

  return <>{children}</>
}
