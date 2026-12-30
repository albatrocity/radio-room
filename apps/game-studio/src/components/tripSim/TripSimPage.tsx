import {
  Badge,
  Box,
  Button,
  Collapsible,
  HStack,
  Heading,
  Icon,
  Image,
  Input,
  NativeSelect,
  SimpleGrid,
  Stack,
  Switch,
  Text,
} from "@chakra-ui/react"
import { CornerUpRight, MoveUp } from "lucide-react"
import { useEffect, useState } from "react"
import { scalePrice } from "@repo/game-logic"
import { mapSites,
  INCIDENT_PRESETS,
  TRIGGERABLE_INCIDENT_IDS,
  interpolateFuelGallons,
  interpolateVanMile,
  siteShopRequest,
  siteShopTitle,
  type TripMapInput,
  type TripMapIssue,
  type TripSite,
} from "@repo/road-trip-map"
import { DEFAULT_PHYSICAL_MEDIA_OFFER_COUNT } from "@repo/types"
import {
  buildTripStore,
  conditionFacts,
  siteShopScopeId,
  type TripSimRoom,
} from "@repo/plugin-road-trip/sim"
import {
  ROAD_SIGN_FONT,
  roadSignColors,
} from "../../../../web/src/components/PresentationThemes/roadSignStyle"
import { RoadTripStripView } from "../../../../web/src/components/PluginComponents/templates/roadTrip/RoadTripStripView"
import { loadDraft, offerCatalogFor, parseDraft } from "../../tripMap/tripMapDraft"
import { listSavedTripMaps, loadSavedTripMap } from "../../tripMap/tripMapFiles"
import {
  buildSimTimeline,
  describeSimEvent,
  describeVanKeys,
  describeVanParts,
  formatClock,
  formatElapsed,
  type SimTimelineRow,
} from "../../tripSim/describeTripSim"
import {
  AUTO_PACES,
  clearTripSim,
  loadTripSim,
  rewindTripSim,
  runTripSim,
  setAutoPace,
  toggleAutoPlay,
  useTripSim,
} from "../../tripSim/tripSimStore"

const DRAFT_SOURCE = "__draft__"

function wholeNumber(value: string): number {
  const n = Math.floor(Number(value))
  return Number.isFinite(n) && n > 0 ? n : 0
}

function SidebarSection({
  title,
  defaultOpen = true,
  children,
}: {
  title: string
  defaultOpen?: boolean
  children: React.ReactNode
}) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <Box borderWidth="1px" borderRadius="md" overflow="hidden">
      <Collapsible.Root lazyMount open={open} onOpenChange={(d) => setOpen(d.open)}>
        <HStack justify="space-between" px="3" py="2" bg="bg.subtle">
          <Collapsible.Trigger asChild>
            <Button
              variant="plain"
              size="xs"
              p="0"
              h="auto"
              flex="1"
              justifyContent="flex-start"
              fontSize="sm"
              fontWeight="semibold"
            >
              {open ? "▾" : "▸"} {title}
            </Button>
          </Collapsible.Trigger>
        </HStack>
        <Collapsible.Content>
          <Box p="3" borderTopWidth="1px">
            {children}
          </Box>
        </Collapsible.Content>
      </Collapsible.Root>
    </Box>
  )
}

function MapPicker() {
  const [source, setSource] = useState(DRAFT_SOURCE)
  const [savedIds, setSavedIds] = useState<string[]>([])
  const [issues, setIssues] = useState<TripMapIssue[]>([])
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    void listSavedTripMaps().then(setSavedIds)
  }, [])

  const load = async () => {
    setLoading(true)
    try {
      let input: TripMapInput | null = null
      if (source === DRAFT_SOURCE) {
        input = loadDraft()
      } else {
        const text = await loadSavedTripMap(source)
        try {
          input = text ? (JSON.parse(text) as TripMapInput) : null
        } catch {
          input = null
        }
      }
      if (!input) {
        setIssues([{ severity: "error", code: "load", message: "Couldn't read that map." }])
        return
      }
      const parsed = parseDraft(input, Date.now())
      setIssues(parsed.issues)
      if (parsed.ok) loadTripSim(input)
    } finally {
      setLoading(false)
    }
  }

  const errors = issues.filter((i) => i.severity === "error")

  return (
    <Stack gap="1.5">
      <HStack gap="2" align="center" wrap="wrap">
        <Text fontSize="xs" fontWeight="semibold" color="fg.muted">
          Map
        </Text>
        <NativeSelect.Root size="xs" maxW="260px">
          <NativeSelect.Field
            aria-label="Trip map source"
            value={source}
            onChange={(e) => setSource(e.target.value)}
          >
            <option value={DRAFT_SOURCE}>Trip map editor draft</option>
            {savedIds.map((id) => (
              <option key={id} value={id}>
                maps/{id}.json
              </option>
            ))}
          </NativeSelect.Field>
          <NativeSelect.Indicator />
        </NativeSelect.Root>
        <Button size="xs" onClick={() => void load()} loading={loading}>
          Load
        </Button>
      </HStack>
      {errors.length > 0 ? (
        <Stack gap="1">
          {errors.map((issue, i) => (
            <Text key={i} fontSize="xs" color="fg.error">
              {issue.path ? `${issue.path}: ` : ""}
              {issue.message}
            </Text>
          ))}
        </Stack>
      ) : null}
    </Stack>
  )
}

function hasDecisionToMake(room: TripSimRoom): boolean {
  return Boolean(
    room.poll ||
      room.openPollSiteId() ||
      room.openPollCounts() ||
      room.state.fund?.mode === "voluntary" ||
      room.state.incident ||
      room.keyItems().length > 0 ||
      room.tripMaps().length > 0,
  )
}

function RoadSignPoll({ room }: { room: TripSimRoom }) {
  const poll = room.poll
  const pollSiteId = room.openPollSiteId()
  const counts = room.openPollCounts()
  if (!poll || !counts) return null

  const presentation = poll.presentation
  const colors = roadSignColors(presentation?.variant)
  const eyebrow = presentation?.eyebrow
  const headline = presentation?.headline || poll.question
  const isLanePoll = Boolean(pollSiteId || room.openPollTarget()?.kind === "junction")
  const paired = counts.labels.length === 2

  const voteOption = (index: number) => {
    runTripSim((r) => {
      if (pollSiteId) {
        r.setVotes({ stop: index === 0 ? 1 : 0, skip: index === 1 ? 1 : 0 })
      } else {
        r.setTally(counts.labels.map((_, j) => (j === index ? 1 : 0)))
      }
      return r.step()
    })
  }

  return (
    <Stack gap="2.5">
      <Box bg={colors.bg} color={colors.fg} borderRadius="md" p="3px">
        <HStack
          gap="2"
          px="2.5"
          py="1.5"
          borderRadius="sm"
          borderWidth="1.5px"
          borderColor={colors.rule}
          align="center"
        >
          {presentation?.icon ? (
            <Text as="span" fontSize="xl" lineHeight={1} flexShrink={0} aria-hidden>
              {presentation.icon}
            </Text>
          ) : null}
          <Box flex={1} minW={0} fontFamily={ROAD_SIGN_FONT} lineHeight="short">
            {eyebrow ? (
              <Text fontSize="xs" fontWeight="bold" letterSpacing="0.06em">
                {eyebrow}
              </Text>
            ) : null}
            <Text
              fontSize="md"
              fontWeight="bold"
              letterSpacing="0.04em"
              textTransform="uppercase"
              lineClamp={2}
            >
              {headline}
            </Text>
            {presentation?.body ? (
              <Text
                fontSize="xs"
                fontWeight="medium"
                letterSpacing="normal"
                textTransform="none"
                lineClamp={3}
              >
                {presentation.body}
              </Text>
            ) : null}
          </Box>
          {presentation?.imageUrl ? (
            <Image
              src={presentation.imageUrl}
              alt=""
              boxSize="40px"
              objectFit="cover"
              borderRadius="sm"
              flexShrink={0}
            />
          ) : null}
        </HStack>
      </Box>

      <SimpleGrid columns={paired ? 2 : 1} gap="2">
        {counts.labels.map((label, i) => (
          <Button
            key={label}
            size="sm"
            variant="outline"
            justifyContent="flex-start"
            onClick={() => voteOption(i)}
          >
            {isLanePoll ? (
              <Icon as={i === 0 ? CornerUpRight : MoveUp} boxSize="4" aria-hidden />
            ) : null}
            {label}
          </Button>
        ))}
      </SimpleGrid>

      <Text fontSize="xs" color="fg.muted">
        {presentation?.footnote
          ? `${presentation.footnote} · Click an option to vote and advance.`
          : "Click an option to cast 1 vote and advance. Use Next event with no vote for the default."}
      </Text>
    </Stack>
  )
}

function Decisions({ room }: { room: TripSimRoom }) {
  const tripMaps = room.tripMaps()
  const keys = room.keyItems()
  const fund = room.state.fund
  const items = room.incidentItems()
  const incident = room.state.incident
  const step = incident?.running ? incident.steps[incident.step] : undefined
  const [pledge, setPledge] = useState("10")

  return (
    <Stack gap="4">
      <RoadSignPoll room={room} />

      {keys.length > 0 ? (
        <Stack gap="2">
          <Text fontSize="sm" fontWeight="semibold">
            Key items
          </Text>
          <HStack gap="2" wrap="wrap">
            {keys.map((key) => (
              <Button
                key={key.id}
                size="sm"
                variant={key.held ? "solid" : "outline"}
                onClick={() => runTripSim((r) => r.toggleKeyItem(key.id))}
              >
                {key.icon} {key.name}: {key.held ? "in the van" : "not held"}
              </Button>
            ))}
          </HStack>
          <Text fontSize="xs" color="fg.muted">
            Toggle as the host. Giving a key the van already holds does nothing.
          </Text>
        </Stack>
      ) : null}

      {tripMaps.length > 0 ? (
        <Stack gap="2">
          <Text fontSize="sm" fontWeight="semibold">
            Maps
          </Text>
          <HStack gap="2" wrap="wrap">
            {tripMaps.map((item) => (
              <Button
                key={item.shortId}
                size="sm"
                variant="outline"
                disabled={!item.usable}
                onClick={() => runTripSim((r) => r.useTripMap(item.shortId))}
              >
                {item.icon} Use {item.name}
              </Button>
            ))}
          </HStack>
          <Text fontSize="xs" color="fg.muted">
            As if a traveler bought and used it: every locked layer that opts in unlocks.
          </Text>
        </Stack>
      ) : null}

      {fund?.mode === "voluntary" ? (
        <Stack gap="2">
          <Text fontSize="sm" fontWeight="semibold">
            Voluntary fund: {room.poolRaised()} / {fund.cost} coins
          </Text>
          <HStack gap="2">
            <Input
              size="sm"
              maxW="120px"
              type="number"
              min={1}
              value={pledge}
              onChange={(e) => setPledge(e.target.value)}
            />
            <Button
              size="sm"
              variant="outline"
              disabled={wholeNumber(pledge) === 0}
              onClick={() => runTripSim((r) => r.pledge(wholeNumber(pledge)))}
            >
              Chip in
            </Button>
          </HStack>
          <Text fontSize="xs" color="fg.muted">
            Meeting the goal settles the fund straight away. Otherwise it settles when its window
            ends.
          </Text>
        </Stack>
      ) : null}

      {incident ? (
        <Stack gap="2">
          <Text fontSize="sm" fontWeight="semibold">
            {incident.icon} {incident.name}
            {step
              ? ` · step ${incident.step + 1} of ${incident.steps.length} (${step.kind})`
              : room.openChallenge()
                ? " · waiting on the challenge"
                : ""}
          </Text>
          <HStack gap="2" wrap="wrap">
            {items.map((item) => (
              <Button
                key={item.shortId}
                size="sm"
                variant="outline"
                onClick={() => runTripSim((r) => r.useItem(item.shortId))}
              >
                {item.emoji} Use {item.name}
              </Button>
            ))}
            <Button
              size="sm"
              variant="ghost"
              onClick={() => runTripSim((r) => r.skipIncidentStep())}
            >
              Host skip step
            </Button>
          </HStack>
        </Stack>
      ) : null}
    </Stack>
  )
}

function LayersSidebar({ room }: { room: TripSimRoom }) {
  const layers = room.layers()
  return (
    <SidebarSection title={`Layers (${layers.length})`} defaultOpen>
      {layers.length === 0 ? (
        <Text fontSize="xs" color="fg.muted">
          This map has no layers.
        </Text>
      ) : (
        <Stack gap="2">
          {layers.map((layer) => (
            <HStack key={layer.id} justify="space-between" gap="2">
              <Text fontSize="sm" truncate>
                {layer.icon} {layer.name}
              </Text>
              <Switch.Root
                size="sm"
                checked={layer.unlocked}
                onCheckedChange={() => runTripSim((r) => r.toggleLayer(layer.id))}
              >
                <Switch.HiddenInput />
                <Switch.Control>
                  <Switch.Thumb />
                </Switch.Control>
                <Switch.Label fontSize="xs" color="fg.muted" minW="54px">
                  {layer.unlocked ? "Unlocked" : "Locked"}
                </Switch.Label>
              </Switch.Root>
            </HStack>
          ))}
          <Text fontSize="xs" color="fg.muted">
            Toggle as the host would. Stops already behind the van are missed when a layer unlocks.
          </Text>
        </Stack>
      )}
    </SidebarSection>
  )
}

function activeShopSite(room: TripSimRoom): TripSite | null {
  const scopeId = room.state.shopScopeId ?? room.openShopScopeId
  if (scopeId) {
    const byScope = mapSites(room.sim.map).find(
      (s) => siteShopScopeId(room.state.tripId, s.id) === scopeId,
    )
    if (byScope) return byScope
  }
  const parkedId = room.state.blockers.find((b) => b.kind === "parked")?.siteId
  if (!parkedId) return null
  return mapSites(room.sim.map).find((s) => s.id === parkedId) ?? null
}

function RecordPicksList({
  picks,
}: {
  picks: readonly { id: string; title: string; artist: string; format?: string }[]
}) {
  const [open, setOpen] = useState(false)
  return (
    <Collapsible.Root lazyMount open={open} onOpenChange={(d) => setOpen(d.open)}>
      <Collapsible.Trigger asChild>
        <Button
          variant="plain"
          size="xs"
          p="0"
          h="auto"
          fontSize="xs"
          color="fg.muted"
          fontWeight="medium"
        >
          {open ? "▾" : "▸"} Record picks ({picks.length})
        </Button>
      </Collapsible.Trigger>
      <Collapsible.Content>
        <Stack gap="1" pt="1.5" pl="2" borderLeftWidth="1px">
          {picks.map((pick, i) => (
            <Text key={`${pick.id}:${i}`} fontSize="xs" lineHeight="short">
              <Text as="span" fontWeight="medium">
                {pick.title}
              </Text>
              <Text as="span" color="fg.muted">
                {" "}
                — {pick.artist}
              </Text>
              {pick.format ? (
                <Text as="span" color="fg.muted">
                  {" "}
                  ({pick.format})
                </Text>
              ) : null}
            </Text>
          ))}
        </Stack>
      </Collapsible.Content>
    </Collapsible.Root>
  )
}

/** Live shelf price for the trip-sim shop panel (session + stay scale, ADR 0262). */
function liveShopPrice(
  base: number | undefined,
  costScale: number,
  shopScale: number,
): string {
  if (base === undefined) return "—"
  const combined = costScale * shopScale
  if (combined === 0) return "0c"
  if (!(base > 0)) return `${base}c`
  return `${scalePrice(base, combined)}c`
}

function shopScaleBanner(shopScale: number): string | null {
  if (shopScale === 1) return null
  if (shopScale === 0) return "Everything is free"
  if (shopScale < 1) return `${Math.round((1 - shopScale) * 100)}% off`
  return `${Math.round((shopScale - 1) * 100)}% more`
}

function ShopSidebar({ room }: { room: TripSimRoom }) {
  const site = activeShopSite(room)
  const facts = conditionFacts(room.state)
  const catalog = offerCatalogFor(room.sim.map)
  const byId = new Map(catalog.map((o) => [o.definitionId, o]))

  if (!site) {
    return (
      <SidebarSection title="Shop" defaultOpen>
        <Text fontSize="xs" color="fg.muted">
          No site shop open. Park at a stop to inspect its offerings.
        </Text>
      </SidebarSection>
    )
  }

  const request = siteShopRequest(site, facts)
  const authoredOffers = site.shop?.offers ?? []
  const availableIds = new Set((request?.offers ?? []).map((o) => o.definitionId))
  const physicalMedia = site.services?.physicalMedia
  const hasAny = authoredOffers.length > 0 || !!request?.physicalMedia
  const shopScale = room.state.sites[site.id]?.shopPriceScale ?? 1
  const costScale = room.sim.costScale
  const scaleLabel = shopScaleBanner(shopScale)

  return (
    <SidebarSection title={`Shop · ${siteShopTitle(site)}`} defaultOpen>
      {!hasAny ? (
        <Text fontSize="xs" color="fg.muted">
          {site.name} has no shop offerings.
        </Text>
      ) : (
        <Stack gap="2">
          {scaleLabel ? (
            <Text fontSize="xs" fontWeight="medium" color={shopScale < 1 ? "green.fg" : "fg.muted"}>
              {scaleLabel}
            </Text>
          ) : null}
          {authoredOffers.length > 0 ? (
            <Stack gap="1.5">
              {authoredOffers.map((offer, i) => {
                const info = byId.get(offer.definitionId)
                const available = availableIds.has(offer.definitionId)
                const base = offer.basePrice ?? info?.coinValue
                return (
                  <HStack
                    key={`${offer.definitionId}:${i}`}
                    justify="space-between"
                    gap="2"
                    fontSize="xs"
                    opacity={available ? 1 : 0.55}
                  >
                    <Text truncate>
                      {info?.name ?? offer.definitionId}
                      {!available ? " (hidden)" : ""}
                    </Text>
                    <Text color="fg.muted" fontFamily="mono" flexShrink={0}>
                      {liveShopPrice(base, costScale, shopScale)}
                    </Text>
                  </HStack>
                )
              })}
            </Stack>
          ) : null}

          {request?.physicalMedia ? (() => {
            const picks =
              physicalMedia && "picks" in physicalMedia ? physicalMedia.picks : undefined
            const recordCount =
              physicalMedia && "count" in physicalMedia ? physicalMedia.count : undefined
            const sample = recordCount ?? DEFAULT_PHYSICAL_MEDIA_OFFER_COUNT
            const countLabel =
              recordCount === "all"
                ? "every record"
                : `${sample} record${sample === 1 ? "" : "s"} each`
            return (
              <Stack gap="1">
                <Text fontSize="xs" color="fg.muted">
                  Record bin:
                  {physicalMedia?.library ? " library carry" : ""}
                  {picks?.length
                    ? `${physicalMedia?.library ? " +" : ""} ${picks.length} pick${picks.length === 1 ? "" : "s"}`
                    : ""}
                  {` · ${countLabel}`}
                  {shopScale !== 1 ? " (prices follow the stay scale)" : ""}
                </Text>
                {picks && picks.length > 0 ? <RecordPicksList picks={picks} /> : null}
              </Stack>
            )
          })() : null}

          {site.shop?.sample ? (
            <Text fontSize="xs" color="fg.muted">
              Samples {site.shop.sample.count} offer{site.shop.sample.count === 1 ? "" : "s"} per
              visit
            </Text>
          ) : null}

          {site.shop?.buybackRate !== undefined ? (
            <Text fontSize="xs" color="fg.muted">
              Buyback: {Math.round(site.shop.buybackRate * 100)}%
            </Text>
          ) : null}
        </Stack>
      )}
    </SidebarSection>
  )
}

/**
 * Spoken narrate rows match overview + room chat (ADR 0254): portrait, name,
 * speech bubble. Narrator prose stays a plain line with the variant chip.
 */
function TimelineNarrate({
  text,
  variant,
  speaker,
}: {
  text: string
  variant?: string
  speaker?: Extract<SimTimelineRow, { kind: "narrate" }>["speaker"]
}) {
  if (speaker) {
    return (
      <HStack align="flex-start" gap="3" flex="1" minW={0} data-trip-speech="">
        <Box
          boxSize="36px"
          borderRadius="full"
          overflow="hidden"
          flexShrink={0}
          bg="bg.muted"
          display="flex"
          alignItems="center"
          justifyContent="center"
          aria-hidden
        >
          {speaker.imageUrl ? (
            <Image src={speaker.imageUrl} alt="" boxSize="36px" objectFit="cover" />
          ) : speaker.icon ? (
            <Text as="span" fontSize="lg" lineHeight={1}>
              {speaker.icon}
            </Text>
          ) : null}
        </Box>
        <Stack gap="1" flex="1" minW={0}>
          <Text fontSize="xs" fontWeight="semibold">
            {speaker.name}
          </Text>
          <Box bg="bg.muted" borderRadius="lg" px="3" py="2" fontSize="sm" maxW="full">
            {text}
          </Box>
        </Stack>
      </HStack>
    )
  }
  return (
    <Text>
      <Text as="span" color="fg.muted">
        📝{variant ? ` ${variant}` : ""} ·{" "}
      </Text>
      {text}
    </Text>
  )
}

function TimelineRow({
  row,
  departedAt,
}: {
  row: SimTimelineRow
  departedAt: number | undefined
}) {
  return (
    <HStack gap="3" align="start" fontSize="sm">
      <Text color="fg.muted" minW="72px" fontFamily="mono" fontSize="xs" pt="0.5">
        {departedAt !== undefined ? `T+${formatElapsed(row.at - departedAt)}` : ""}
      </Text>
      <Text color="fg.muted" minW="56px" fontFamily="mono" fontSize="xs" pt="0.5">
        {row.kind === "log" ? `mi ${row.mile.toFixed(1)}` : ""}
      </Text>
      {row.kind === "log" ? (
        <Text>{row.text}</Text>
      ) : row.kind === "narrate" ? (
        <TimelineNarrate text={row.text} variant={row.variant} speaker={row.speaker} />
      ) : (
        <Text>
          <Text as="span" color="fg.muted">
            🔊{" "}
          </Text>
          <Text as="span" fontFamily="mono" fontSize="xs">
            {row.label}
          </Text>
        </Text>
      )}
    </HStack>
  )
}

function SimPanel({
  room,
  canRewind,
  autoPlaying,
  autoPace,
  autoSimNow,
}: {
  room: TripSimRoom
  canRewind: boolean
  autoPlaying: boolean
  autoPace: number
  autoSimNow: number | null
}) {
  const { state, sim } = room
  const heldKeys = describeVanKeys(room.keyItems())
  const next = room.peekNext()
  const departedAt = state.departedAt
  const driving = state.status === "driving"
  const timeline = buildSimTimeline(room.log, sim.effects)

  const displayNow = autoPlaying && autoSimNow !== null ? autoSimNow : sim.now
  const fund = sim.state.fund
  const stripStore = buildTripStore(sim.state, sim.map, sim.current, displayNow, {
    costScale: sim.costScale,
    ...(fund?.mode === "voluntary" ? { poolRaised: room.poolRaised() } : {}),
    log: sim.log,
  })
  const displayMile = interpolateVanMile(stripStore, displayNow)
  const displayGallons = interpolateFuelGallons(stripStore, displayNow)
  const vanParts = describeVanParts(stripStore.vanSheet.parts)
  const tank = stripStore.fuel.tank
  const fuelLabel =
    tank > 0 ? `${Math.round((displayGallons / tank) * 100)}% · ${displayGallons.toFixed(1)} gal` : "—"
  const factorBits = [
    ...stripStore.vanSheet.speedFactors.map((f) => `${f.label} ×${f.factor}`),
    ...stripStore.vanSheet.mpgFactors.map((f) => `${f.label} mpg ×${f.factor}`),
  ]

  return (
    <Stack gap="4">
      <Stack gap="3" borderWidth="1px" borderRadius="md" p="4">
        <HStack justify="space-between" wrap="wrap" gap="2">
          <HStack gap="2">
            <Heading size="sm">{state.map.title}</Heading>
            <Badge>{state.status}</Badge>
          </HStack>
          <HStack gap="2" wrap="wrap">
            {state.status === "loaded" ? (
              <Button size="sm" onClick={() => runTripSim((r) => r.depart())}>
                Depart
              </Button>
            ) : null}
            <Button size="sm" variant="outline" disabled={!canRewind} onClick={rewindTripSim}>
              Previous
            </Button>
            <Button
              size="sm"
              colorPalette="blue"
              disabled={!next}
              onClick={() => runTripSim((r) => r.step())}
            >
              Next event
            </Button>
            <Button
              size="sm"
              variant={autoPlaying ? "solid" : "outline"}
              colorPalette={autoPlaying ? "orange" : undefined}
              disabled={!autoPlaying && (!driving || !next)}
              onClick={toggleAutoPlay}
            >
              {autoPlaying ? "Pause" : "Play"}
            </Button>
            <NativeSelect.Root size="sm" w="84px">
              <NativeSelect.Field
                aria-label="Auto-play pace"
                value={String(autoPace)}
                onChange={(e) => setAutoPace(Number(e.target.value))}
              >
                {AUTO_PACES.map((pace) => (
                  <option key={pace} value={pace}>
                    {pace}x
                  </option>
                ))}
              </NativeSelect.Field>
              <NativeSelect.Indicator />
            </NativeSelect.Root>
            {room.openChallenge() ? (
              <>
                <Button size="sm" colorPalette="green" onClick={() => runTripSim((r) => r.solveChallenge())}>
                  Solve challenge
                </Button>
                <Button size="sm" variant="outline" onClick={() => runTripSim((r) => r.giveUpChallenge())}>
                  Give up
                </Button>
              </>
            ) : null}
            {driving ? (
              <Button size="sm" variant="outline" onClick={() => runTripSim((r) => r.endTrip())}>
                End trip
              </Button>
            ) : null}
            <Button size="sm" variant="ghost" onClick={clearTripSim}>
              Reset
            </Button>
          </HStack>
        </HStack>

        <RoadTripStripView
          trip={stripStore}
          mile={displayMile}
          gallons={displayGallons}
          now={displayNow}
          animationsEnabled={autoPlaying}
        />

        <SimpleGrid columns={{ base: 2, md: 5 }} gap="3">
          <Stat label="Sim clock" value={formatClock(displayNow)} />
          <Stat
            label="Since departure"
            value={departedAt !== undefined ? formatElapsed(displayNow - departedAt) : "—"}
          />
          <Stat
            label="Mile"
            value={`${displayMile.toFixed(1)} / ${state.routeMiles.toFixed(1)}`}
          />
          <Stat
            label="Speed"
            value={`${Math.round(stripStore.van.mph)} mph`}
          />
          <Stat label="Fuel" value={fuelLabel} />
        </SimpleGrid>

        <Text fontSize="xs" color="fg.muted">
          {next
            ? `Next: ${describeSimEvent(next, sim.map, state)} (at ${formatClock(next.at)}${
                departedAt !== undefined ? `, T+${formatElapsed(next.at - departedAt)}` : ""
              })`
            : state.status === "loaded"
              ? "Click Depart to put the van on the road."
              : room.openChallenge()
                ? "Waiting for the room to solve the challenge."
                : "No pending events."}
        </Text>

        <Stack gap="0.5">
          <Text fontSize="xs" color="fg.muted">
            Mods: {vanParts ?? "none"}
          </Text>
          {factorBits.length > 0 ? (
            <Text fontSize="xs" color="fg.muted">
              Factors: {factorBits.join(" · ")}
            </Text>
          ) : null}
          {heldKeys ? (
            <Text fontSize="xs" color="fg.muted">
              In the van: {heldKeys}
            </Text>
          ) : null}
        </Stack>

        {driving ? (
          <HStack gap="2" wrap="wrap">
            <Text fontSize="xs" color="fg.muted">
              Host incidents:
            </Text>
            {TRIGGERABLE_INCIDENT_IDS.map((id) => (
              <Button
                key={id}
                size="xs"
                variant="outline"
                onClick={() => runTripSim((r) => r.triggerIncident(id))}
              >
                {INCIDENT_PRESETS[id].icon} {INCIDENT_PRESETS[id].name}
              </Button>
            ))}
          </HStack>
        ) : null}
      </Stack>

      <SimpleGrid columns={{ base: 1, lg: 3 }} gap="4" alignItems="start">
        <Stack gap="4" gridColumn={{ lg: "span 2" }}>
          {hasDecisionToMake(room) ? (
            <Stack gap="3" borderWidth="1px" borderRadius="md" p="4">
              <Heading size="sm">Decisions</Heading>
              <Decisions room={room} />
            </Stack>
          ) : null}
          <Stack gap="2" borderWidth="1px" borderRadius="md" p="4" maxH="420px" overflowY="auto">
            <Heading size="sm">Timeline</Heading>
            {timeline.length === 0 ? (
              <Text fontSize="sm" color="fg.muted">
                Nothing logged yet.
              </Text>
            ) : (
              [...timeline].reverse().map((row, i) => (
                <TimelineRow key={`${row.kind}:${timeline.length - i}`} row={row} departedAt={departedAt} />
              ))
            )}
          </Stack>
        </Stack>

        <Stack gap="3" position={{ lg: "sticky" }} top="4">
          <LayersSidebar room={room} />
          <ShopSidebar room={room} />
        </Stack>
      </SimpleGrid>
    </Stack>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <Box>
      <Text fontSize="xs" color="fg.muted">
        {label}
      </Text>
      <Text fontSize="sm" fontWeight="medium" fontFamily="mono">
        {value}
      </Text>
    </Box>
  )
}

export function TripSimPage() {
  const { room, canRewind, autoPlaying, autoPace, autoSimNow } = useTripSim()

  return (
    <Stack gap="3">
      <MapPicker />
      {room ? (
        <SimPanel
          room={room}
          canRewind={canRewind}
          autoPlaying={autoPlaying}
          autoPace={autoPace}
          autoSimNow={autoSimNow}
        />
      ) : null}
    </Stack>
  )
}
