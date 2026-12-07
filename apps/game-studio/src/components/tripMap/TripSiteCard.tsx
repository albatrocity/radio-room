import {
  Box,
  Button,
  Checkbox,
  Collapsible,
  Field,
  HStack,
  Input,
  Menu,
  NativeSelect,
  Popover,
  Portal,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
} from "@chakra-ui/react"
import { memo, useEffect, useState, type ReactNode } from "react"
import {
  isDestination,
  siteRoute,
  STORY_BEATS_MAX,
  type TripMap,
} from "@repo/road-trip-map"
import { routeLabel } from "../../tripMap/branchesDraft"
import {
  isRedoKey,
  isUndoKey,
  useTripMapHistoryControls,
} from "../../tripMap/tripMapHistory"
import type {
  PendingNarrativeSounds,
  PendingSiteAsset,
  SiteAssetKind,
  SiteAssetStatus,
} from "../../tripMap/siteAssets"
import { siteSectionPresence } from "../../tripMap/tripBoardModel"
import {
  offerCatalogFor,
  type FuelProjectionStop,
  type TripSiteDraft,
} from "../../tripMap/tripMapDraft"
import { DraftInput } from "./DraftField"
import { NarrativeSoundsEditor } from "./NarrativeSoundsEditor"
import { StoryBeatList, StorySection } from "./StoryBeatList"
import { TripPlacementFields } from "./TripBranchFields"
import { TripOfferPicker } from "./TripOfferPicker"
import { TripSiteArt } from "./TripSiteArt"
import { TripPhysicalMediaService } from "./TripPhysicalMediaService"
import { storyKey, type TripCardDraft } from "../../tripMap/stableProps"

const DEFAULT_GAS_PRICE = 8

type Props = {
  site: TripSiteDraft
  draft: TripCardDraft
  /** Trip defaults (`resolved.tuning`), stable across settles that don't change them. */
  tuning: TripMap["tuning"] | null
  /** Skip-poll question the room would see, or null when the stop isn't optional. */
  pollPreview: string | null
  selected: boolean
  gasStop?: FuelProjectionStop
  pendingImage?: PendingSiteAsset
  pendingModel?: PendingSiteAsset
  hasPendingSounds: boolean
  assetStatus: SiteAssetStatus | null
  pendingSounds: PendingNarrativeSounds
  setPendingSounds: (
    update: (prev: PendingNarrativeSounds) => PendingNarrativeSounds,
  ) => void
  storyCollapsed: boolean
  /** Callbacks take the site id so the board can pass stable functions (cards are memoized). */
  onToggleStory: (key: string) => void
  onSelect: (selection: { kind: "site"; id: string }) => void
  onUpdate: (siteId: string, patch: Partial<TripSiteDraft>) => void
  onRemove: (siteId: string) => void
  onUploadAsset: (siteId: string, kind: SiteAssetKind, file: File) => void
  onDiscardPendingAsset: (siteId: string, kind: SiteAssetKind) => void
}

function optionalNumber(value: string): number | undefined {
  if (value.trim() === "") return undefined
  const n = Number(value)
  return Number.isFinite(n) ? n : undefined
}

function round1(value: number): string {
  return (Math.round(value * 10) / 10).toString()
}

function InlineText({
  value,
  placeholder,
  multiline,
  maxLength,
  className,
  inputColor,
  onCommit,
}: {
  value: string
  placeholder: string
  multiline?: boolean
  maxLength?: number
  className?: string
  inputColor?: string
  onCommit: (next: string) => void
}) {
  const [editing, setEditing] = useState(false)
  const [draftVal, setDraftVal] = useState(value)
  const history = useTripMapHistoryControls()

  // Undo/redo (or an external draft write) updates `value` while still editing.
  useEffect(() => {
    if (editing) setDraftVal(value)
  }, [value, editing])

  const start = (e: React.MouseEvent) => {
    e.stopPropagation()
    setDraftVal(value)
    setEditing(true)
  }

  const commit = () => {
    setEditing(false)
    if (draftVal !== value) onCommit(draftVal)
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (isUndoKey(e.nativeEvent) || isRedoKey(e.nativeEvent)) {
      e.preventDefault()
      e.stopPropagation()
      if (draftVal !== value) {
        setDraftVal(value)
        return
      }
      if (isUndoKey(e.nativeEvent)) history?.undo()
      else history?.redo()
      return
    }
    if (e.key === "Escape") {
      setEditing(false)
      setDraftVal(value)
      return
    }
    if (!multiline && e.key === "Enter") commit()
  }

  if (editing) {
    if (multiline) {
      return (
        <Textarea
          size="sm"
          rows={3}
          autoFocus
          maxLength={maxLength}
          value={draftVal}
          color={inputColor}
          bg={inputColor ? "rgba(0,0,0,0.2)" : undefined}
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => setDraftVal(e.target.value)}
          onBlur={commit}
          onKeyDown={onKeyDown}
        />
      )
    }
    return (
      <Input
        size="xs"
        autoFocus
        maxLength={maxLength}
        value={draftVal}
        color={inputColor}
        bg={inputColor ? "rgba(0,0,0,0.2)" : undefined}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => setDraftVal(e.target.value)}
        onBlur={commit}
        onKeyDown={onKeyDown}
      />
    )
  }

  return (
    <span className={className} onClick={start} title="Click to edit">
      {value || <span style={{ opacity: 0.65 }}>{placeholder}</span>}
    </span>
  )
}

function PillPopover({
  label,
  className,
  children,
}: {
  label: string
  className?: string
  children: ReactNode
}) {
  return (
    <Popover.Root positioning={{ placement: "bottom-start" }}>
      <Popover.Trigger asChild>
        <button
          type="button"
          className={className ?? "tb-badge"}
          onClick={(e) => e.stopPropagation()}
        >
          {label}
        </button>
      </Popover.Trigger>
      <Portal>
        <Popover.Positioner>
          <Popover.Content width="280px" onClick={(e) => e.stopPropagation()}>
            <Popover.Body>{children}</Popover.Body>
          </Popover.Content>
        </Popover.Positioner>
      </Portal>
    </Popover.Root>
  )
}

export const TripSiteCard = memo(function TripSiteCard({
  site,
  draft,
  tuning,
  pollPreview,
  selected,
  gasStop,
  pendingImage,
  pendingModel,
  hasPendingSounds,
  assetStatus,
  pendingSounds,
  setPendingSounds,
  storyCollapsed,
  onToggleStory,
  onSelect: selectSite,
  onUpdate,
  onRemove: removeSite,
  onUploadAsset,
  onDiscardPendingAsset,
}: Props) {
  const onSelect = () => selectSite({ kind: "site", id: site.id })
  const onChange = (patch: Partial<TripSiteDraft>) => onUpdate(site.id, patch)
  const onRemove = () => removeSite(site.id)
  const hasPendingArt = Boolean(pendingImage || pendingModel)
  const dest = isDestination(site)
  const [revealLook, setRevealLook] = useState(false)
  const [revealAudio, setRevealAudio] = useState(false)
  const [openSection, setOpenSection] = useState<string | null>(null)

  const presence = siteSectionPresence(site, { hasPendingArt, hasPendingSounds })
  const showLook = presence.look || revealLook
  const showAudio = presence.audio || revealAudio

  const defaults = tuning
  const parkMinutes = site.parkMinutes ?? defaults?.parkMinutes ?? 3

  const hasBranches = (draft.routes?.length ?? 0) > 0 || (draft.layers?.length ?? 0) > 0
  const layerName = site.layer
    ? draft.layers?.find((l) => l.id === site.layer)?.name ?? site.layer
    : null

  const updateSkipPoll = (patch: Partial<NonNullable<TripSiteDraft["skipPoll"]>>) => {
    const next = { ...(site.skipPoll ?? {}), ...patch }
    for (const k of Object.keys(next) as (keyof typeof next)[]) {
      if (next[k] === undefined) delete next[k]
    }
    onChange({ skipPoll: Object.keys(next).length > 0 ? next : undefined })
  }

  const updateServices = (patch: Partial<NonNullable<TripSiteDraft["services"]>>) => {
    const next = { ...(site.services ?? {}), ...patch }
    for (const k of Object.keys(next) as (keyof typeof next)[]) {
      if (next[k] === undefined) delete next[k]
    }
    onChange({ services: Object.keys(next).length > 0 ? next : undefined })
  }

  const addStoryBeat = () => {
    const existing = site.beats ?? []
    if (existing.length >= STORY_BEATS_MAX) return
    onChange({ beats: [...existing, { at: "arrival", narrativeVariant: "site" }] })
    if (storyCollapsed) onToggleStory(storyKey("site", site.id))
  }

  const keyItems = draft.keyItems ?? []

  const shopOfferCount = site.shop?.offers?.length ?? 0
  const hasRecords = Boolean(site.services?.physicalMedia)
  const shopSummary = [
    site.shop?.title ? `Shop: ${site.shop.title}` : "Shop",
    shopOfferCount > 0 ? `${shopOfferCount} ${shopOfferCount === 1 ? "offer" : "offers"}` : null,
    hasRecords ? "Records" : null,
  ]
    .filter(Boolean)
    .join(" · ")

  const svcTags = [
    site.services?.gas ? "Gas" : null,
    site.services?.mechanic ? "Mechanic" : null,
  ].filter(Boolean)
  const svcSummary = `Services (${svcTags.join(", ")})`

  const gatedClass = site.layer ? " tb-card-gated" : ""

  return (
    <article
      id={`site-${site.id}`}
      className={`tb-card tb-site-card${gatedClass}`}
      data-mile={site.mile}
      data-selected={selected ? "true" : "false"}
      onClick={onSelect}
    >
      {/* Green road sign */}
      <div className="tb-road-sign">
        <div className="tb-road-sign-inner">
          <div className="tb-road-sign-head">
            <HStack gap="1.5" align="center" flex="1" minW="0">
              <InlineText
                value={site.icon}
                placeholder="📍"
                maxLength={16}
                className="tb-inline-trigger tb-road-sign-title"
                inputColor="#ffffff"
                onCommit={(icon) => onChange({ icon: icon || "📍" })}
              />
              <InlineText
                value={site.name}
                placeholder="Site name"
                maxLength={60}
                className="tb-inline-trigger tb-road-sign-title"
                inputColor="#ffffff"
                onCommit={(name) => {
                  if (name.trim()) onChange({ name: name.trim() })
                }}
              />
            </HStack>
            <HStack gap="2">
              <span className="tb-road-sign-id">{site.id}</span>
              <Button
                size="2xs"
                variant="ghost"
                color="whiteAlpha.800"
                _hover={{ bg: "whiteAlpha.200", color: "white" }}
                onClick={(e) => {
                  e.stopPropagation()
                  onRemove()
                }}
              >
                Remove
              </Button>
            </HStack>
          </div>
          <div className="tb-road-sign-desc">
            <InlineText
              value={site.description}
              placeholder="Click to add road sign description..."
              maxLength={240}
              className="tb-inline-trigger"
              inputColor="#ffffff"
              onCommit={(description) => onChange({ description })}
            />
          </div>
        </div>
      </div>

      {/* Metadata pills */}
      <div className="tb-badges">
        {dest ? (
          <span className="tb-badge tb-badge-static">mile {round1(site.mile)}</span>
        ) : (
          <PillPopover label={`mile ${round1(site.mile)}`}>
            <Field.Root>
              <Field.Label fontSize="xs">Mile</Field.Label>
              <Input
                size="sm"
                type="number"
                step="0.1"
                value={site.mile}
                onChange={(e) => onChange({ mile: Number(e.target.value) })}
              />
            </Field.Root>
          </PillPopover>
        )}

        {hasBranches ? (
          <PillPopover
            label={layerName ? `${routeLabel(draft, siteRoute(site))} · ${layerName}` : routeLabel(draft, siteRoute(site))}
            className={layerName ? "tb-badge tb-badge-layer" : "tb-badge"}
          >
            <TripPlacementFields
              draft={draft}
              route={site.route}
              layer={site.layer}
              onChange={(patch) => onChange(patch)}
            />
          </PillPopover>
        ) : (
          <span className="tb-badge tb-badge-static">{routeLabel(draft, siteRoute(site))}</span>
        )}

        {dest ? (
          <span className="tb-badge tb-badge-static">Destination</span>
        ) : (
          <>
            <PillPopover label={site.mandatory ? "Mandatory" : "Optional"}>
              <Checkbox.Root
                checked={Boolean(site.mandatory)}
                onCheckedChange={(e) => onChange({ mandatory: Boolean(e.checked) || undefined })}
              >
                <Checkbox.HiddenInput />
                <Checkbox.Control />
                <Checkbox.Label fontSize="xs">Mandatory stop (no skip poll)</Checkbox.Label>
              </Checkbox.Root>
            </PillPopover>

            <PillPopover label={site.secret === false ? "Visible ahead (?)" : "Secret"}>
              <Checkbox.Root
                checked={site.secret !== false}
                onCheckedChange={(e) => onChange({ secret: e.checked ? undefined : false })}
              >
                <Checkbox.HiddenInput />
                <Checkbox.Control />
                <Checkbox.Label fontSize="xs">Secret until revealed</Checkbox.Label>
              </Checkbox.Root>
            </PillPopover>

            <PillPopover label={`Park ${round1(parkMinutes)} min`}>
              <Stack gap="2">
                <Field.Root>
                  <Field.Label fontSize="xs">Park minutes (override)</Field.Label>
                  <Input
                    size="sm"
                    type="number"
                    step="0.5"
                    placeholder={String(defaults?.parkMinutes ?? 3)}
                    value={site.parkMinutes ?? ""}
                    onChange={(e) => onChange({ parkMinutes: optionalNumber(e.target.value) })}
                  />
                </Field.Root>
                <Field.Root>
                  <Field.Label fontSize="xs">Reveal miles (override)</Field.Label>
                  <Input
                    size="sm"
                    type="number"
                    step="0.5"
                    placeholder={String(defaults?.revealMiles ?? 3)}
                    value={site.revealMiles ?? ""}
                    onChange={(e) => onChange({ revealMiles: optionalNumber(e.target.value) })}
                  />
                </Field.Root>
              </Stack>
            </PillPopover>

            {site.parkedStatus ? (
              <PillPopover label={`Status: "${site.parkedStatus}"`}>
                <Field.Root>
                  <Field.Label fontSize="xs">Parked status</Field.Label>
                  <DraftInput
                    size="sm"
                    maxLength={80}
                    value={site.parkedStatus}
                    onCommit={(parkedStatus) => onChange({ parkedStatus: parkedStatus || undefined })}
                  />
                </Field.Root>
              </PillPopover>
            ) : null}

            {!site.mandatory ? (
              <PillPopover
                label={`Skip poll · ${site.skipPoll?.default ?? defaults?.skipPoll.default ?? "stop"}`}
              >
                <Stack gap="2">
                  <Field.Root>
                    <Field.Label fontSize="xs">If nobody votes</Field.Label>
                    <NativeSelect.Root size="sm">
                      <NativeSelect.Field
                        value={site.skipPoll?.default ?? ""}
                        onChange={(e) =>
                          updateSkipPoll({
                            default: (e.target.value || undefined) as "stop" | "skip" | undefined,
                          })
                        }
                      >
                        <option value="">Trip default ({defaults?.skipPoll.default ?? "stop"})</option>
                        <option value="stop">Stop</option>
                        <option value="skip">Skip</option>
                      </NativeSelect.Field>
                      <NativeSelect.Indicator />
                    </NativeSelect.Root>
                  </Field.Root>
                  <Field.Root>
                    <Field.Label fontSize="xs">Poll lead minutes</Field.Label>
                    <Input
                      size="sm"
                      type="number"
                      step="0.5"
                      placeholder={String(defaults?.skipPoll.leadMinutes ?? 2)}
                      value={site.skipPoll?.leadMinutes ?? ""}
                      onChange={(e) =>
                        updateSkipPoll({ leadMinutes: optionalNumber(e.target.value) })
                      }
                    />
                  </Field.Root>
                  <Checkbox.Root
                    checked={Boolean(site.skipPoll?.mystery)}
                    onCheckedChange={(e) =>
                      updateSkipPoll({ mystery: Boolean(e.checked) || undefined })
                    }
                  >
                    <Checkbox.HiddenInput />
                    <Checkbox.Control />
                    <Checkbox.Label fontSize="xs">Mystery poll</Checkbox.Label>
                  </Checkbox.Root>
                  <Field.Root>
                    <Field.Label fontSize="xs">Custom question</Field.Label>
                    <DraftInput
                      size="sm"
                      maxLength={140}
                      placeholder={pollPreview ?? "Stop here?"}
                      value={site.skipPoll?.question ?? ""}
                      onCommit={(question) => updateSkipPoll({ question: question || undefined })}
                    />
                  </Field.Root>
                </Stack>
              </PillPopover>
            ) : null}
          </>
        )}

        {/* + Add menu */}
        <Menu.Root>
          <Menu.Trigger asChild>
            <Button
              size="2xs"
              variant="outline"
              onClick={(e) => e.stopPropagation()}
            >
              + Add
            </Button>
          </Menu.Trigger>
          <Portal>
            <Menu.Positioner>
              <Menu.Content onClick={(e) => e.stopPropagation()}>
                {(site.beats?.length ?? 0) < STORY_BEATS_MAX ? (
                  <Menu.Item value="story-beat" onClick={addStoryBeat}>
                    Story beat
                  </Menu.Item>
                ) : null}
                {!dest && !site.services?.gas ? (
                  <Menu.Item
                    value="svc-gas"
                    onClick={() => {
                      updateServices({ gas: { pricePerGallon: DEFAULT_GAS_PRICE } })
                      setOpenSection("services")
                    }}
                  >
                    Service: Gas
                  </Menu.Item>
                ) : null}
                {!dest && !site.services?.mechanic ? (
                  <Menu.Item
                    value="svc-mechanic"
                    onClick={() => {
                      updateServices({ mechanic: true })
                      setOpenSection("services")
                    }}
                  >
                    Service: Mechanic
                  </Menu.Item>
                ) : null}
                {!dest && !site.services?.physicalMedia ? (
                  <Menu.Item
                    value="shop-records"
                    onClick={() => {
                      updateServices({ physicalMedia: { library: {} } })
                      setOpenSection("shop")
                    }}
                  >
                    Shop: Records
                  </Menu.Item>
                ) : null}
                {!site.shop ? (
                  <Menu.Item
                    value="shop"
                    onClick={() => {
                      onChange({ shop: { offers: [] } })
                      setOpenSection("shop")
                    }}
                  >
                    Shop: Item offers
                  </Menu.Item>
                ) : null}
                {!presence.lore ? (
                  <Menu.Item
                    value="lore"
                    onClick={() => {
                      onChange({ lore: "Notes about this place." })
                      setOpenSection("lore")
                    }}
                  >
                    Lore
                  </Menu.Item>
                ) : null}
                {!showAudio ? (
                  <Menu.Item
                    value="audio"
                    onClick={() => {
                      setRevealAudio(true)
                      setOpenSection("audio")
                    }}
                  >
                    Sound
                  </Menu.Item>
                ) : null}
                {!showLook ? (
                  <Menu.Item
                    value="look"
                    onClick={() => {
                      setRevealLook(true)
                      setOpenSection("look")
                    }}
                  >
                    Look (image / 3D model)
                  </Menu.Item>
                ) : null}
                {!dest && !site.parkedStatus ? (
                  <Menu.Item
                    value="parked-status"
                    onClick={() => onChange({ parkedStatus: "Stretching legs" })}
                  >
                    Parked status
                  </Menu.Item>
                ) : null}
              </Menu.Content>
            </Menu.Positioner>
          </Portal>
        </Menu.Root>
      </div>

      {presence.beats ? (
        <StorySection
          sectionKey={storyKey("site", site.id)}
          collapsed={storyCollapsed}
          onToggle={onToggleStory}
          beats={site.beats}
        >
          <StoryBeatList
            mode="site"
            draft={draft}
            beats={site.beats}
            allowDeparture={!dest}
            canDepart={!dest}
            onChange={(beats) => onChange({ beats })}
          />
        </StorySection>
      ) : null}

      {presence.shop || (!dest && presence.services) ? (
        <div className="tb-moment" onClick={(e) => e.stopPropagation()}>
          <div className="tb-moment-heading">Shops & services</div>
          <div className="tb-moment-note">Open while the van is parked here.</div>
          {presence.shop ? (
            <Collapsible.Root
              className="tb-collapsible"
              lazyMount
              unmountOnExit
              open={openSection === "shop"}
              onOpenChange={(d) => setOpenSection(d.open ? "shop" : null)}
            >
              <Collapsible.Trigger
                className="tb-collapsible-trigger"
                onClick={(e) => e.stopPropagation()}
              >
                <span>{shopSummary}</span>
                <span>{openSection === "shop" ? "▾" : "▸"}</span>
              </Collapsible.Trigger>
              <Collapsible.Content>
                <div className="tb-collapsible-body" onClick={(e) => e.stopPropagation()}>
                  <Stack gap="3">
                    <HStack justify="space-between">
                      <Text fontSize="xs" fontWeight="medium" color="fg.muted">
                        Shop settings
                      </Text>
                      <Button
                        size="2xs"
                        variant="ghost"
                        colorPalette="red"
                        onClick={() => {
                          const nextServices = { ...(site.services ?? {}) }
                          delete nextServices.physicalMedia
                          onChange({
                            shop: undefined,
                            services:
                              Object.keys(nextServices).length > 0 ? nextServices : undefined,
                          })
                        }}
                      >
                        Remove shop
                      </Button>
                    </HStack>
                    <SimpleGrid columns={{ base: 1, md: 2 }} gap="2">
                      <Field.Root>
                        <Field.Label fontSize="xs">Stand title</Field.Label>
                        <DraftInput
                          size="sm"
                          maxLength={80}
                          value={site.shop?.title ?? ""}
                          onCommit={(title) =>
                            onChange({
                              shop: { ...(site.shop ?? {}), title: title || undefined },
                            })
                          }
                        />
                      </Field.Root>
                      <Field.Root>
                        <Field.Label fontSize="xs">Buyback rate (0–1)</Field.Label>
                        <Input
                          size="sm"
                          type="number"
                          step="0.05"
                          min="0"
                          max="1"
                          value={site.shop?.buybackRate ?? ""}
                          onChange={(e) =>
                            onChange({
                              shop: {
                                ...(site.shop ?? {}),
                                buybackRate: optionalNumber(e.target.value),
                              },
                            })
                          }
                        />
                      </Field.Root>
                    </SimpleGrid>
                    <Field.Root>
                      <Field.Label fontSize="xs">Opening message</Field.Label>
                      <DraftInput
                        size="sm"
                        maxLength={240}
                        value={site.shop?.openingMessage ?? ""}
                        onCommit={(openingMessage) =>
                          onChange({
                            shop: {
                              ...(site.shop ?? {}),
                              openingMessage: openingMessage || undefined,
                            },
                          })
                        }
                      />
                    </Field.Root>
                    <TripOfferPicker
                      offers={site.shop?.offers ?? []}
                      sample={site.shop?.sample}
                      catalog={offerCatalogFor(draft)}
                      keys={keyItems.map((k) => ({ id: k.id, name: k.name }))}
                      onChange={(offers) =>
                        onChange({
                          shop: {
                            ...(site.shop ?? {}),
                            offers: offers.length > 0 ? offers : undefined,
                          },
                        })
                      }
                      onSampleChange={(sample) =>
                        onChange({
                          shop: {
                            ...(site.shop ?? {}),
                            sample,
                          },
                        })
                      }
                    />
                    {!dest ? (
                      <Box pt="2" borderTopWidth="1px">
                        <TripPhysicalMediaService
                          stock={site.services?.physicalMedia}
                          onChange={(physicalMedia) => updateServices({ physicalMedia })}
                        />
                      </Box>
                    ) : null}
                  </Stack>
                </div>
              </Collapsible.Content>
            </Collapsible.Root>
          ) : null}
          {!dest && presence.services ? (
            <Collapsible.Root
              className="tb-collapsible"
              lazyMount
              unmountOnExit
              open={openSection === "services"}
              onOpenChange={(d) => setOpenSection(d.open ? "services" : null)}
            >
              <Collapsible.Trigger
                className="tb-collapsible-trigger"
                onClick={(e) => e.stopPropagation()}
              >
                <span>{svcSummary}</span>
                <span>{openSection === "services" ? "▾" : "▸"}</span>
              </Collapsible.Trigger>
              <Collapsible.Content>
                <div className="tb-collapsible-body" onClick={(e) => e.stopPropagation()}>
                  <Stack gap="3">
                    <HStack gap="4" flexWrap="wrap">
                      <Checkbox.Root
                        checked={Boolean(site.services?.gas)}
                        onCheckedChange={(e) =>
                          updateServices({
                            gas: e.checked ? { pricePerGallon: DEFAULT_GAS_PRICE } : undefined,
                          })
                        }
                      >
                        <Checkbox.HiddenInput />
                        <Checkbox.Control />
                        <Checkbox.Label fontSize="xs">Sells gas</Checkbox.Label>
                      </Checkbox.Root>
                      {site.services?.gas ? (
                        <HStack gap="1">
                          <Input
                            size="xs"
                            w="70px"
                            type="number"
                            step="0.5"
                            value={site.services.gas.pricePerGallon}
                            onChange={(e) =>
                              updateServices({
                                gas: { pricePerGallon: Number(e.target.value) || 0 },
                              })
                            }
                          />
                          <Text fontSize="xs" color="fg.muted">
                            coins/gal
                          </Text>
                        </HStack>
                      ) : null}
                      <Checkbox.Root
                        checked={Boolean(site.services?.mechanic)}
                        onCheckedChange={(e) =>
                          updateServices({ mechanic: e.checked ? true : undefined })
                        }
                      >
                        <Checkbox.HiddenInput />
                        <Checkbox.Control />
                        <Checkbox.Label fontSize="xs">Mechanic</Checkbox.Label>
                      </Checkbox.Root>
                    </HStack>
                    {gasStop ? (
                      <Text fontSize="xs" color="fg.muted">
                        No-vote fuel plan: arrives {Math.round(gasStop.arrivalPct * 100)}% ·{" "}
                        {gasStop.stops
                          ? `fills ${gasStop.gallons.toFixed(1)} gal for ${gasStop.cost} coins`
                          : "drives past"}
                      </Text>
                    ) : null}
                  </Stack>
                </div>
              </Collapsible.Content>
            </Collapsible.Root>
          ) : null}
        </div>
      ) : null}

      {/* Collapsible: Lore */}
      {presence.lore ? (
        <Collapsible.Root
          className="tb-collapsible"
          lazyMount
          unmountOnExit
          open={openSection === "lore"}
          onOpenChange={(d) => setOpenSection(d.open ? "lore" : null)}
        >
          <Collapsible.Trigger
            className="tb-collapsible-trigger"
            onClick={(e) => e.stopPropagation()}
          >
            <span>Lore</span>
            <span>{openSection === "lore" ? "▾" : "▸"}</span>
          </Collapsible.Trigger>
          <Collapsible.Content>
            <div className="tb-collapsible-body" onClick={(e) => e.stopPropagation()}>
              <div className="tb-prose-trigger">
                <InlineText
                  value={site.lore ?? ""}
                  placeholder="Click to write lore..."
                  multiline
                  maxLength={2000}
                  onCommit={(next) => onChange({ lore: next.trim() ? next : undefined })}
                />
              </div>
            </div>
          </Collapsible.Content>
        </Collapsible.Root>
      ) : null}

      {/* Collapsible: Look (image / model) */}
      {showLook ? (
        <Collapsible.Root
          className="tb-collapsible"
          lazyMount
          unmountOnExit
          open={openSection === "look"}
          onOpenChange={(d) => setOpenSection(d.open ? "look" : null)}
        >
          <Collapsible.Trigger
            className="tb-collapsible-trigger"
            onClick={(e) => e.stopPropagation()}
          >
            <span>
              Look{site.imageUrl ? " · Image" : ""}
              {site.model?.url ? " · 3D" : ""}
            </span>
            <span>{openSection === "look" ? "▾" : "▸"}</span>
          </Collapsible.Trigger>
          <Collapsible.Content>
            <div className="tb-collapsible-body" onClick={(e) => e.stopPropagation()}>
              <TripSiteArt
                site={site}
                assetStatus={assetStatus}
                pendingImage={pendingImage}
                pendingModel={pendingModel}
                onChange={onChange}
                onUpload={(kind, file) => onUploadAsset(site.id, kind, file)}
                onDiscardPending={(kind) => onDiscardPendingAsset(site.id, kind)}
              />
            </div>
          </Collapsible.Content>
        </Collapsible.Root>
      ) : null}

      {/* Collapsible: Audio */}
      {showAudio ? (
        <Collapsible.Root
          className="tb-collapsible"
          lazyMount
          unmountOnExit
          open={openSection === "audio"}
          onOpenChange={(d) => setOpenSection(d.open ? "audio" : null)}
        >
          <Collapsible.Trigger
            className="tb-collapsible-trigger"
            onClick={(e) => e.stopPropagation()}
          >
            <span>
              Audio ({site.narrativeSounds?.length ?? 0}{" "}
              {(site.narrativeSounds?.length ?? 0) === 1 ? "sound" : "sounds"})
            </span>
            <span>{openSection === "audio" ? "▾" : "▸"}</span>
          </Collapsible.Trigger>
          <Collapsible.Content>
            <div className="tb-collapsible-body" onClick={(e) => e.stopPropagation()}>
              <NarrativeSoundsEditor
                scope="site"
                siteId={site.id}
                sounds={site.narrativeSounds ?? []}
                destination={dest}
                assetStatus={assetStatus}
                pendingSounds={pendingSounds}
                setPendingSounds={setPendingSounds}
                hideTitle
                onChange={(narrativeSounds) => onChange({ narrativeSounds })}
              />
            </div>
          </Collapsible.Content>
        </Collapsible.Root>
      ) : null}

    </article>
  )
})
