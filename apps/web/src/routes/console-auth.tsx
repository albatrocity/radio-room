import { useEffect, useState } from "react"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { Center, Spinner, Text, VStack } from "@chakra-ui/react"
import { authClient } from "@repo/auth/client"
import { getApiBaseUrl } from "../lib/apiBaseUrl"

export const Route = createFileRoute("/console-auth")({
  validateSearch: (search: Record<string, unknown>): { challenge?: string } =>
    typeof search.challenge === "string" ? { challenge: search.challenge } : {},
  component: ConsoleAuthPage,
})

function ConsoleAuthPage() {
  const navigate = useNavigate()
  const { challenge } = Route.useSearch()
  const { data: session, isPending } = authClient.useSession()
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!challenge) {
      setError("Start sign-in from the Listening Room app")
      return
    }
    if (isPending) return
    if (!session) {
      navigate({ to: "/login", search: { next: `/console-auth?challenge=${encodeURIComponent(challenge)}` }, replace: true })
      return
    }
    if (session.user.role !== "admin") {
      setError("This account is not a platform admin")
      return
    }

    let cancelled = false
    void (async () => {
      try {
        const res = await fetch(`${getApiBaseUrl()}/api/console-auth/handoff`, {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ challenge }),
        })
        if (!res.ok) {
          throw new Error("Could not start the console session")
        }
        const body = (await res.json()) as { code?: string }
        if (!body.code) {
          throw new Error("Could not start the console session")
        }
        if (!cancelled) {
          window.location.href = `club.listeningroom.console://signed-in?code=${encodeURIComponent(body.code)}`
        }
      } catch (e) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : "Could not start the console session")
        }
      }
    })()

    return () => {
      cancelled = true
    }
  }, [challenge, isPending, session, navigate])

  return (
    <Center minH="80vh">
      <VStack gap={3}>
        {error ? <Text color="red.500">{error}</Text> : <Spinner size="xl" />}
        {!error && <Text>Returning to Listening Room…</Text>}
      </VStack>
    </Center>
  )
}
