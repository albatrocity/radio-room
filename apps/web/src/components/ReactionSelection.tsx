import { useRef, memo, useMemo, RefObject, lazy, Suspense } from "react"
import {
  HStack,
  Wrap,
  Popover,
  Portal,
  IconButton,
  Icon,
  useBreakpointValue,
  Box,
  RecipeProps,
} from "@chakra-ui/react"

type AppColorPalette = "primary" | "secondary" | "action"
import { LuPlus, LuSmile } from "react-icons/lu"

import ReactionCounterItem from "./ReactionCounterItem"

const ReactionPicker = lazy(() => import("./ReactionPicker"))

import { User } from "../types/User"
import { Emoji } from "../types/Emoji"
import { Reaction } from "../types/Reaction"
import { Dictionary } from "../types/Dictionary"

type CustomVariant = "bright" | "reaction" | "reactionBright"
type ButtonVariant = RecipeProps<"button">["variant"] | CustomVariant

export type ReactionSelectionProps = {
  reactions: Dictionary<Reaction[]>
  onSelect: (emoji: Emoji) => void
  onClose: () => void
  onToggle: () => void
  buttonColorScheme?: AppColorPalette
  buttonVariant?: ButtonVariant
  reactionVariant?: ButtonVariant
  disabled?: boolean
  showAddButton?: boolean
  scrollHorizontal?: boolean
  /** Hide inline chips. They open from the smile, which shows a count. */
  embedCounts?: boolean
  user: User
  isOpen?: boolean
  darkBg?: boolean
}

const ReactionSelection = memo(function ReactionSelection({
  onSelect,
  scrollHorizontal,
  reactions,
  user,
  buttonColorScheme,
  buttonVariant,
  reactionVariant,
  darkBg,
  isOpen = false,
  onClose,
  onToggle,
  showAddButton,
  embedCounts = false,
}: ReactionSelectionProps) {
  const pickerRef: RefObject<HTMLDivElement | null> = useRef<HTMLDivElement | null>(null)
  const autoFocus = useBreakpointValue(
    {
      base: false,
      sm: false,
      md: true,
    },
    {
      fallback: "md",
    },
  )
  const responsivePickerRef = useBreakpointValue(
    {
      base: undefined,
      sm: undefined,
      md: pickerRef,
    },
    {
      fallback: "md",
    },
  )

  // Memoize filtered reaction keys
  const reactionKeys = useMemo(
    () => Object.keys(reactions).filter((x) => !!reactions[x].length),
    [reactions],
  )
  const total = useMemo(
    () => reactionKeys.reduce((sum, key) => sum + reactions[key].length, 0),
    [reactionKeys, reactions],
  )

  const chips = (onDarkBg: boolean) =>
    reactionKeys.map((x) => (
      <Box key={x} justifyContent="center" alignItems="center">
        <ReactionCounterItem
          count={reactions[x].length}
          users={reactions[x].map(({ user }: Reaction) => user)}
          currentUserId={user.userId}
          colorScheme={buttonColorScheme}
          onReactionClick={onSelect}
          variant={reactionVariant}
          buttonColorScheme={buttonColorScheme ?? "action"}
          emoji={x}
          darkBg={onDarkBg}
        />
      </Box>
    ))

  return (
    <HStack>
      <Wrap flexShrink={scrollHorizontal ? 0 : 1}>
        {embedCounts ? null : chips(!!darkBg)}
        <Box>
          <Popover.Root
            lazyMount
            open={isOpen}
            onOpenChange={(e) => !e.open && onClose()}
            autoFocus={autoFocus}
            initialFocusEl={() => responsivePickerRef?.current}
            closeOnInteractOutside
            closeOnEscape
          >
            <Popover.Trigger asChild>
              <Box
                opacity={0}
                transition="opacity 0.1s"
                data-visible={showAddButton || undefined}
                css={{
                  "&[data-visible]": {
                    opacity: 1,
                  },
                }}
              >
                <IconButton
                  aria-label={
                    embedCounts && total > 0 ? `Reactions, ${total}. Add reaction` : "Add reaction"
                  }
                  size="xs"
                  width="2.6rem"
                  variant={buttonVariant}
                  colorPalette={buttonColorScheme}
                  disabled={!showAddButton}
                  onClick={() => onToggle()}
                >
                  <Icon as={LuSmile} />
                  {embedCounts && total > 0 ? (
                    <Box as="span" fontSize="2xs" fontWeight="bold" lineHeight="1">
                      {total > 9 ? "9+" : total}
                    </Box>
                  ) : (
                    <Icon boxSize={3} as={LuPlus} />
                  )}
                </IconButton>
              </Box>
            </Popover.Trigger>
            <Portal>
              <Popover.Positioner>
                <Popover.Content css={{ "--popover-bg": "{colors.appBg}" }}>
                  <Popover.Arrow />
                  <Popover.Body
                    css={{
                      paddingRight: 3,
                      paddingLeft: 0,
                      "& em-emoji-picker": {
                        "--shadow": "0",
                        "--rgb-background": "transparent",
                        "--background": "transparent",
                        "--rgb-color": "0 0 0",
                        "--rgb-input": "255 255 255",
                        "--font-size": "17px",
                      },
                      _dark: {
                        "& em-emoji-picker": {
                          "--rgb-color": "255 255 255",
                          "--rgb-input": "0 0 0",
                        },
                      },
                    }}
                  >
                    {embedCounts && reactionKeys.length > 0 ? (
                      <Wrap px={3} pb={2} gap={1}>
                        {chips(false)}
                      </Wrap>
                    ) : null}
                    <Suspense fallback={null}>
                      <ReactionPicker onSelect={onSelect} ref={pickerRef} autoFocus={autoFocus} />
                    </Suspense>
                  </Popover.Body>
                </Popover.Content>
              </Popover.Positioner>
            </Portal>
          </Popover.Root>
        </Box>
      </Wrap>
    </HStack>
  )
})

export default ReactionSelection
