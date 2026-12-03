import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react"
import { Box, HStack, Icon, Text, useBreakpointValue } from "@chakra-ui/react"
import ParsedEmojiMessage from "../../ParsedEmojiMessage"
import { getIcon } from "../../PluginComponents/icons"
import { ROAD_SIGN_FONT, roadSignColors } from "../roadSignStyle"
import type { ChatThemeMessageProps } from "../types"

/**
 * True when a one-line clamp is hiding text. Stays at the last answer while
 * `active` is false so an expanded sign keeps its control.
 */
function useClampedOverflow(active: boolean, content: string): {
  ref: RefObject<HTMLDivElement | null>
  overflows: boolean
} {
  const ref = useRef<HTMLDivElement>(null)
  const [overflows, setOverflows] = useState(false)

  useLayoutEffect(() => {
    const el = ref.current
    if (!active || !el) return

    const measure = () => {
      const next = el.scrollHeight > el.clientHeight + 1
      setOverflows((prev) => (prev === next ? prev : next))
    }

    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    let cancelled = false
    void document.fonts?.ready?.then(() => {
      if (!cancelled) measure()
    })
    return () => {
      cancelled = true
      observer.disconnect()
    }
  }, [active, content])

  return { ref, overflows }
}

/** Compact road sign in chat: one headline, one body line (ADR 0216). */
export function RoadTripSignMessage({ title, content, status, icon, time }: ChatThemeMessageProps) {
  const colors = roadSignColors(status)
  const headline = title?.trim() || content
  const body = title?.trim() ? content : null
  // Phones have no hover, and the chat column is too narrow for a full site description.
  const narrow = useBreakpointValue({ base: true, md: false }) === true
  const [expanded, setExpanded] = useState(false)
  const { ref: bodyRef, overflows } = useClampedOverflow(
    narrow && !expanded && Boolean(body),
    body ?? "",
  )
  const expandable = narrow && Boolean(body) && (overflows || expanded)

  useEffect(() => {
    if (!narrow) setExpanded(false)
  }, [narrow])

  const toggle = () => setExpanded((open) => !open)
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Enter" && event.key !== " ") return
    event.preventDefault()
    toggle()
  }

  const LucideIcon = icon ? getIcon(icon) : undefined

  return (
    <Box px={3} py={1.5} role="group" data-road-sign={status ?? "info"}>
      <Box
        bg={colors.bg}
        color={colors.fg}
        borderRadius="md"
        p="3px"
        shadow="xs"
        textAlign="left"
        cursor={expandable ? "pointer" : undefined}
        role={expandable ? "button" : undefined}
        tabIndex={expandable ? 0 : undefined}
        aria-expanded={expandable ? expanded : undefined}
        data-sign-expandable={expandable ? "" : undefined}
        data-sign-expanded={expanded ? "" : undefined}
        onClick={expandable ? toggle : undefined}
        onKeyDown={expandable ? onKeyDown : undefined}
        _focusVisible={
          expandable
            ? { outline: "2px solid", outlineColor: colors.fg, outlineOffset: "2px" }
            : undefined
        }
      >
        <HStack
          gap={2}
          px={2.5}
          py={1.5}
          borderRadius="sm"
          borderWidth="1.5px"
          borderColor={colors.rule}
          align={expanded ? "start" : "center"}
        >
          {LucideIcon ? (
            <Icon as={LucideIcon} boxSize={5} flexShrink={0} aria-hidden />
          ) : icon ? (
            <Text as="span" fontSize="lg" lineHeight={1} flexShrink={0} aria-hidden>
              {icon}
            </Text>
          ) : null}
          <Box minW={0} flex={1}>
            <Text
              fontFamily={ROAD_SIGN_FONT}
              fontWeight="bold"
              fontSize="sm"
              letterSpacing="0.04em"
              textTransform="uppercase"
              lineHeight="short"
              truncate={!expanded}
            >
              {headline}
            </Text>
            {body ? (
              <Box
                ref={bodyRef}
                fontSize="xs"
                lineHeight="short"
                opacity={0.95}
                whiteSpace={expanded ? "normal" : undefined}
                {...(expanded ? {} : { lineClamp: 1 })}
              >
                <ParsedEmojiMessage content={body} inlineParagraphs />
              </Box>
            ) : null}
          </Box>
          <Text
            fontSize="2xs"
            opacity={0}
            _groupHover={{ opacity: 0.8 }}
            flexShrink={0}
            aria-label={`Sent ${time}`}
          >
            {time}
          </Text>
        </HStack>
      </Box>
    </Box>
  )
}
