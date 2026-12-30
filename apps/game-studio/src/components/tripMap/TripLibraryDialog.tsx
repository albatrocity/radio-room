import {
  Badge,
  Box,
  Button,
  CloseButton,
  Dialog,
  HStack,
  Image,
  Input,
  Portal,
  Spinner,
  Stack,
  Tabs,
  Text,
} from "@chakra-ui/react"
import { useEffect, useMemo, useState } from "react"
import {
  mapSites,
  TRIP_CHARACTERS_MAX,
  type LibraryCharacter,
  type LibrarySite,
  type TripMapInput,
} from "@repo/road-trip-map"
import { isSameName } from "../../tripMap/libraryDraft"
import { loadTripLibrary, type TripLibraryResult } from "../../tripMap/tripLibrary"

export type TripLibraryTab = "sites" | "characters"

type Props = {
  draft: TripMapInput
  initialTab: TripLibraryTab
  onAddSite: (entry: LibrarySite) => void
  onAddCharacter: (entry: LibraryCharacter) => void
  onClose: () => void
}

/** Pick a site or character to copy from a saved map (ADR 0296). Mounted while open. */
export function TripLibraryDialog({
  draft,
  initialTab,
  onAddSite,
  onAddCharacter,
  onClose,
}: Props) {
  const [result, setResult] = useState<TripLibraryResult | null>(null)
  const [query, setQuery] = useState("")

  useEffect(() => {
    let current = true
    void loadTripLibrary(draft.id).then((next) => {
      if (current) setResult(next)
    })
    return () => {
      current = false
    }
  }, [draft.id])

  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase()
    const matches = (...text: string[]) =>
      text.some((value) => value.toLowerCase().includes(needle))
    return (result?.ok ? result.groups : []).map((group) => ({
      ...group,
      sites: group.sites.filter(({ site, characters }) =>
        matches(site.name, site.description, ...characters.map((c) => c.name)),
      ),
      characters: group.characters.filter((character) => matches(character.name)),
    }))
  }, [result, query])

  const siteNames = mapSites(draft).map((site) => site.name)
  const characterNames = (draft.characters ?? []).map((character) => character.name)
  const charactersFull = characterNames.length >= TRIP_CHARACTERS_MAX
  const siteGroups = groups.filter((group) => group.sites.length > 0)
  const characterGroups = groups.filter((group) => group.characters.length > 0)

  const emptyText = query.trim()
    ? "Nothing matches that search."
    : "Nothing to reuse yet. Sites and characters from your other saved maps show up here."

  return (
    <Dialog.Root
      open
      onOpenChange={(details) => {
        if (!details.open) onClose()
      }}
      size="lg"
      scrollBehavior="inside"
    >
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          <Dialog.Content>
            <Dialog.Header>
              <Dialog.Title>Add from a saved map</Dialog.Title>
              <Dialog.CloseTrigger asChild>
                <CloseButton size="sm" />
              </Dialog.CloseTrigger>
            </Dialog.Header>
            <Dialog.Body>
              <Stack gap="3">
                <Text fontSize="sm" color="fg.muted">
                  Adds a copy to this map. Story beats stay behind.
                </Text>
                <Input
                  size="sm"
                  aria-label="Search saved maps"
                  placeholder="Search by name"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
                {result === null ? (
                  <HStack>
                    <Spinner size="sm" />
                    <Text fontSize="sm">Loading saved maps…</Text>
                  </HStack>
                ) : !result.ok ? (
                  <Text fontSize="sm" color="fg.error">
                    Couldn't load your saved maps. Close this and try again.
                  </Text>
                ) : (
                  <Tabs.Root defaultValue={initialTab} size="sm">
                    <Tabs.List>
                      <Tabs.Trigger value="sites">Sites</Tabs.Trigger>
                      <Tabs.Trigger value="characters">Characters</Tabs.Trigger>
                    </Tabs.List>
                    <Tabs.Content value="sites">
                      <Stack gap="4">
                        {siteGroups.length === 0 ? <EmptyText>{emptyText}</EmptyText> : null}
                        {siteGroups.map((group) => (
                          <Group key={group.mapId} title={group.title}>
                            {group.sites.map((entry, i) => (
                              <EntryRow
                                key={i}
                                icon={entry.site.icon}
                                imageUrl={entry.site.imageUrl}
                                name={entry.site.name}
                                detail={entry.site.description}
                                meta={siteMeta(entry)}
                                inMap={siteNames.some((name) => isSameName(name, entry.site.name))}
                                onAdd={() => onAddSite(entry)}
                              />
                            ))}
                          </Group>
                        ))}
                      </Stack>
                    </Tabs.Content>
                    <Tabs.Content value="characters">
                      <Stack gap="4">
                        {charactersFull ? (
                          <Text fontSize="sm" color="orange.fg">
                            This map already has {TRIP_CHARACTERS_MAX} characters, the most it can
                            hold.
                          </Text>
                        ) : null}
                        {characterGroups.length === 0 ? <EmptyText>{emptyText}</EmptyText> : null}
                        {characterGroups.map((group) => (
                          <Group key={group.mapId} title={group.title}>
                            {group.characters.map((entry, i) => (
                              <EntryRow
                                key={i}
                                icon={entry.icon}
                                imageUrl={entry.imageUrl}
                                name={entry.name}
                                inMap={characterNames.some((name) => isSameName(name, entry.name))}
                                disabled={charactersFull}
                                onAdd={() => onAddCharacter(entry)}
                              />
                            ))}
                          </Group>
                        ))}
                      </Stack>
                    </Tabs.Content>
                  </Tabs.Root>
                )}
                {result?.ok && result.skipped.length > 0 ? (
                  <Text fontSize="xs" color="fg.muted">
                    Skipped, because they're in an older format or couldn't be read:{" "}
                    {result.skipped.join(", ")}
                  </Text>
                ) : null}
              </Stack>
            </Dialog.Body>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  )
}

/** "Beatrice · 4 offers · gas · records" */
function siteMeta({ site, characters }: LibrarySite): string {
  const offers = site.shop?.offers?.length ?? 0
  return [
    ...characters.map((character) => character.name),
    ...(offers > 0 ? [`${offers} offer${offers === 1 ? "" : "s"}`] : []),
    ...(site.services?.gas ? ["gas"] : []),
    ...(site.services?.mechanic ? ["mechanic"] : []),
    ...(site.services?.physicalMedia ? ["records"] : []),
  ].join(" · ")
}

function EmptyText({ children }: { children: React.ReactNode }) {
  return (
    <Text fontSize="sm" color="fg.muted">
      {children}
    </Text>
  )
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Stack gap="1">
      <Text fontSize="xs" fontWeight="semibold" color="fg.muted">
        {title}
      </Text>
      {children}
    </Stack>
  )
}

function EntryRow({
  icon,
  imageUrl,
  name,
  detail,
  meta,
  inMap,
  disabled,
  onAdd,
}: {
  icon: string
  imageUrl?: string
  name: string
  detail?: string
  meta?: string
  /** The draft already has one by this name; adding another is still allowed. */
  inMap: boolean
  disabled?: boolean
  onAdd: () => void
}) {
  return (
    <HStack gap="3" borderWidth="1px" borderRadius="md" p="2">
      <Box
        boxSize="40px"
        borderRadius="sm"
        overflow="hidden"
        bg="bg.muted"
        display="flex"
        alignItems="center"
        justifyContent="center"
        flexShrink={0}
      >
        {imageUrl ? (
          <Image src={imageUrl} alt="" loading="lazy" boxSize="40px" objectFit="cover" />
        ) : (
          <Text fontSize="xl" lineHeight={1}>
            {icon}
          </Text>
        )}
      </Box>
      <Box flex="1" minW="0">
        <HStack gap="2">
          <Text fontSize="sm" fontWeight="medium" truncate>
            {name}
          </Text>
          {inMap ? <Badge size="xs">In this map</Badge> : null}
        </HStack>
        {detail ? (
          <Text fontSize="xs" color="fg.muted" truncate>
            {detail}
          </Text>
        ) : null}
        {meta ? (
          <Text fontSize="xs" color="fg.muted" truncate>
            {meta}
          </Text>
        ) : null}
      </Box>
      <Button
        size="xs"
        variant="outline"
        disabled={disabled}
        aria-label={`Add ${name}`}
        onClick={onAdd}
      >
        Add
      </Button>
    </HStack>
  )
}
