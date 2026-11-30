import { useEffect, useState } from "react"
import { Button, Field, Icon, Input, Stack, Text } from "@chakra-ui/react"
import { HTTPError } from "ky"

import { getNewsletterFormToken, subscribeNewsletter } from "../lib/serverApi"
import { LuMail } from "react-icons/lu"

type Props = {
  source?: string
}

/** Server tokens expire after 30 minutes; refresh well before that. */
const FORM_TOKEN_REFRESH_MS = 20 * 60 * 1000
const GENERIC_ERROR = "Something went wrong. Please try again."

const honeypotStyle: React.CSSProperties = {
  position: "absolute",
  width: 1,
  height: 1,
  overflow: "hidden",
  clip: "rect(0 0 0 0)",
  whiteSpace: "nowrap",
  pointerEvents: "none",
}

async function getSubscribeErrorMessage(error: unknown): Promise<string> {
  if (error instanceof HTTPError) {
    try {
      const body = (await error.response.json()) as { error?: string }
      if (body.error) {
        return body.error
      }
    } catch {
      // Fall through to generic message.
    }
  }

  return GENERIC_ERROR
}

export default function NewsletterSubscribeForm({ source = "web" }: Props) {
  const [email, setEmail] = useState("")
  const [honeypot, setHoneypot] = useState("")
  const [formToken, setFormToken] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [successMessage, setSuccessMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false

    async function refreshToken(isInitial: boolean) {
      try {
        const { token } = await getNewsletterFormToken()
        if (!cancelled) setFormToken(token)
      } catch {
        // A failed refresh keeps the previous token, which is still valid for a while.
        if (!cancelled && isInitial) setError(GENERIC_ERROR)
      }
    }

    refreshToken(true)
    const interval = window.setInterval(() => refreshToken(false), FORM_TOKEN_REFRESH_MS)
    return () => {
      cancelled = true
      window.clearInterval(interval)
    }
  }, [])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!formToken) return
    setError(null)
    setIsSubmitting(true)

    try {
      await subscribeNewsletter({ email: email.trim(), source, website: honeypot, formToken })
      setSuccessMessage("Check your email to confirm your subscription.")
    } catch (submitError) {
      setError(await getSubscribeErrorMessage(submitError))
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <Stack
      width="100%"
      as="section"
      direction={{ base: "column", sm: "row" }}
      align="center"
      layerStyle="themeTransition"
      aria-labelledby="newsletter-subscribe-heading"
      gap={2}
      textStyle="footer"
      justifyContent="center"
    >
      {successMessage ? (
        <Text fontSize="xs" color={{ base: "colorPalette.solid", _dark: "colorPalette.contrast" }}>
          {successMessage}
        </Text>
      ) : (
        <form onSubmit={handleSubmit}>
          <Stack gap={3} direction="row" align="center" justifyContent="flex-start">
            <Field.Root invalid={!!error}>
              <Input
                size="xs"
                fontSize="xs"
                type="email"
                name="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
                placeholder="Email newsletter"
                required
                borderColor={{ base: "colorPalette.solid", _dark: "colorPalette.subtle" }}
                color="colorPalette.contrast"
                _placeholder={{ color: "colorPalette.600" }}
              />
              {error && <Field.ErrorText>{error}</Field.ErrorText>}
            </Field.Root>
            <div aria-hidden="true" style={honeypotStyle}>
              <input
                type="text"
                name="website"
                tabIndex={-1}
                autoComplete="off"
                value={honeypot}
                onChange={(e) => setHoneypot(e.target.value)}
              />
            </div>
            <Button
              size="xs"
              type="submit"
              variant={{ base: "solid", _dark: "surface" }}
              loading={isSubmitting}
              disabled={!formToken}
              color={{ base: "actionBgDark", _dark: "colorPalette.contrast" }}
            >
              <Icon as={LuMail} />
              Subscribe
            </Button>
          </Stack>
        </form>
      )}
    </Stack>
  )
}
