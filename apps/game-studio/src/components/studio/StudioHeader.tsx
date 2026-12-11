"use client"

import { Button, Heading, HStack, IconButton } from "@chakra-ui/react"
import { Map as MapIcon, Moon, Route, Sparkles, Sun, Users } from "lucide-react"
import { authClient } from "@repo/auth/client"
import { studioPageHref, type StudioPage } from "../../hooks/useStudioPage"
import { isMapsMode } from "../../studio/studioMode"
import { useColorMode } from "../ui/color-mode"
import { BrowserNavidromeControl } from "./BrowserNavidromeControl"
import { RecordLibrarySourceControl } from "./RecordLibrarySourceControl"

const ALL_PAGES: { page: StudioPage; label: string; icon: typeof Users }[] = [
  { page: "sandbox", label: "Sandbox", icon: Users },
  { page: "trip-maps", label: "Trip maps", icon: MapIcon },
  { page: "trip-sim", label: "Trip sim", icon: Route },
]

export function StudioHeader({ page }: { page: StudioPage }) {
  const { colorMode, toggleColorMode } = useColorMode()
  const mapsMode = isMapsMode()
  const pages = mapsMode
    ? ALL_PAGES.filter((p) => p.page === "trip-maps" || p.page === "trip-sim")
    : ALL_PAGES

  return (
    <HStack justify="space-between" gap="3" wrap="wrap" align="flex-start">
      <HStack gap="4" wrap="wrap">
        <HStack gap="3">
          <Sparkles size={22} />
          <Heading size="lg">{mapsMode ? "Trip Maps" : "Game Studio"}</Heading>
        </HStack>
        <HStack as="nav" gap="1" aria-label="Studio pages">
          {pages.map(({ page: target, label, icon: Icon }) => (
            <Button
              key={target}
              asChild
              size="sm"
              variant={page === target ? "subtle" : "ghost"}
              aria-current={page === target ? "page" : undefined}
            >
              <a href={studioPageHref(target)}>
                <Icon size={16} /> {label}
              </a>
            </Button>
          ))}
        </HStack>
      </HStack>
      <HStack gap="3" align="flex-start" wrap="wrap" justify="flex-end">
        {mapsMode ? <BrowserNavidromeControl /> : <RecordLibrarySourceControl />}
        {mapsMode ? (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => void authClient.signOut()}
          >
            Sign out
          </Button>
        ) : null}
        <IconButton
          variant="ghost"
          aria-label="Toggle color mode"
          onClick={toggleColorMode}
          title="Toggle theme"
        >
          {colorMode === "light" ? <Moon size={18} /> : <Sun size={18} />}
        </IconButton>
      </HStack>
    </HStack>
  )
}
