"use client"

import { useState } from "react"
import {
  Box,
  Button,
  Center,
  Heading,
  Input,
  Text,
  VStack,
  Separator,
} from "@chakra-ui/react"
import { authClient } from "@repo/auth/client"

export function MapsLoginPage() {
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  async function handleEmailLogin(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setLoading(true)

    const { error: signInError } = await authClient.signIn.email({
      email,
      password,
    })

    setLoading(false)
    if (signInError) {
      setError(signInError.message ?? "Invalid email or password")
    }
  }

  async function handleGoogleLogin() {
    await authClient.signIn.social({
      provider: "google",
      callbackURL: window.location.origin + "/",
    })
  }

  return (
    <Center minH="100dvh">
      <Box w="full" maxW="sm" px={4}>
        <VStack gap={6}>
          <VStack gap={1}>
            <Heading size="2xl">Trip Maps</Heading>
            <Text color="fg.muted">Sign in to author road-trip maps</Text>
          </VStack>

          <Button onClick={handleGoogleLogin} variant="outline" w="full" size="lg">
            Sign in with Google
          </Button>

          <Separator />

          <form onSubmit={handleEmailLogin} style={{ width: "100%" }}>
            <VStack gap={4} w="full">
              <Input
                placeholder="Email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                size="lg"
              />
              <Input
                placeholder="Password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                size="lg"
              />
              {error ? (
                <Text color="red.500" fontSize="sm">
                  {error}
                </Text>
              ) : null}
              <Button type="submit" w="full" size="lg" loading={loading}>
                Sign in
              </Button>
            </VStack>
          </form>
        </VStack>
      </Box>
    </Center>
  )
}
