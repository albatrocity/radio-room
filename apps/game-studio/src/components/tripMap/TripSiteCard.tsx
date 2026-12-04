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
import { memo, useState, type ReactNode } from "react"
import {
  isDestination,
  NARRATIVE_CASES_MAX,
  resolveSiteSettings,
  SITE_NARRATIVE_VARIANTS,
  siteRoute,
  skipPollQuestion,
  type NarrativeCase,
  type SiteNarrativeVariant,
  type TripMap,
  type TripMapInput,
  type TripOutcome,
} from "@repo/road-trip-map"
import { routeLabel } from "../../tripMap/branchesDraft"
import type { PendingNarrativeSounds, SiteAssetStatus } from "../../tripMap/siteAssets"
import { siteSectionPresence } from "../../tripMap/tripBoardModel"
import {
  offerCatalogFor,
  type FuelProjectionStop,
  type TripSiteDraft,
} from "../../tripMap/tripMapDraft"
import { NarrativeSoundsEditor } from "./NarrativeSoundsEditor"
import { TripOutcomesEditor, TripPlacementFields } from "./TripBranchFields"
import { TripConditionField } from "./TripConditionField"
import { TripOfferPicker } from "./TripOfferPicker"
import { TripPhysicalMediaService } from "./TripPhysicalMediaService"

const DEFAULT_GAS_PRICE = 8

type Props = {
  site: TripSiteDraft
  draft: TripMapInput
  resolved: TripMap | null
  selected: boolean
  gasStop?: FuelProjectionStop
  art: ReactNode
  hasPendingArt: boolean
  hasPendingSounds: boolean
  assetStatus: SiteAssetStatus | null
  pendingSounds: PendingNarrativeSounds
  setPendingSounds: (
    update: (prev: PendingNarrativeSounds) => PendingNarrativeSounds,
  ) => void
  onSelect: () => void
  onChange: (patch: Partial<TripSiteDraft>) => void
  onRemove: () => void
}

function narrativeVariant(value: string): SiteNarrativeVariant | undefined {
  return SITE_NARRATIVE_VARIANTS.find((variant) => variant === value)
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

  const start = (e: React.MouseEvent) => {
    e.stopPropagation()
    setDraftVal(value)
    setEditing(true)
  }

  const commit = () => {
    setEditing(false)
    if (draftVal !== value) onCommit(draftVal)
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
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setEditing(false)
              setDraftVal(value)
            }
          }}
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
        onKeyDown={(e) => {
          if (e.key === "Enter") commit()
          if (e.key === "Escape") {
            setEditing(false)
            setDraftVal(value)
          }
        }}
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

function NarrativeMomentBlock({
  heading,
  text,
  variant,
  cases,
  draft,
  onChangeNarrative,
  onChangeCases,
}: {
  heading: string
  text: string | undefined
  variant: SiteNarrativeVariant | undefined
  cases: readonly NarrativeCase[]
  draft: TripMapInput
  onChangeNarrative: (text: string | undefined, variant: SiteNarrativeVariant | undefined) => void
  onChangeCases: (next: NarrativeCase[] | undefined) => void
}) {
  const keyItems = draft.keyItems ?? []

  return (
    <div className="tb-sub-section">
      <HStack justify="space-between" mb="1">
        <div className="tb-sub-heading">{heading}</div>
        <HStack gap="2">
          <NativeSelect.Root size="xs" w="140px" onClick={(e) => e.stopPropagation()}>
            <NativeSelect.Field
              value={variant ?? ""}
              onChange={(e) => onChangeNarrative(text, narrativeVariant(e.target.value))}
            >
              <option value="">Plain prose</option>
              <option value="site">Road sign (site)</option>
              <option value="info">Alert: info</option>
              <option value="success">Alert: success</option>
              <option value="warning">Alert: warning</option>
              <option value="error">Alert: error</option>
            </NativeSelect.Field>
            <NativeSelect.Indicator />
          </NativeSelect.Root>
          {text ? (
            <Button
              size="2xs"
              variant="ghost"
              colorPalette="red"
              onClick={(e) => {
                e.stopPropagation()
                onChangeNarrative(undefined, undefined)
              }}
            >
              Clear
            </Button>
          ) : null}
        </HStack>
      </HStack>

      <div className="tb-prose-trigger">
        <InlineText
          value={text ?? ""}
          placeholder="Click to write narrative..."
          multiline
          maxLength={2000}
          onCommit={(next) => {
            const trimmed = next.trim()
            onChangeNarrative(
              trimmed ? next : undefined,
              trimmed ? (variant ?? (text ? undefined : "site")) : undefined,
            )
          }}
        />
      </div>

      {cases.length > 0 ? (
        <Stack gap="2" mt="2">
          {cases.map((entry, idx) => (
            <Box
              key={idx}
              borderWidth="1px"
              borderRadius="sm"
              p="2"
              onClick={(e) => e.stopPropagation()}
            >
              <Stack gap="2">
                <HStack justify="space-between">
                  <Text fontSize="xs" fontWeight="medium" color="fg.muted">
                    Case {idx + 1}
                  </Text>
                  <Button
                    size="2xs"
                    variant="ghost"
                    colorPalette="red"
                    onClick={() => {
                      const next = cases.filter((_, i) => i !== idx)
                      onChangeCases(next.length > 0 ? next : undefined)
                    }}
                  >
                    Remove
                  </Button>
                </HStack>
                <TripConditionField
                  when={entry.when}
                  keys={keyItems.map((k) => ({ id: k.id, name: k.name }))}
                  onChange={(when) => {
                    if (!when) return
                    const next = cases.map((c, i) => (i === idx ? { ...c, when } : c))
                    onChangeCases(next)
                  }}
                />
                <Textarea
                  size="sm"
                  rows={2}
                  maxLength={2000}
                  value={entry.text}
                  onChange={(e) => {
                    const next = cases.map((c, i) =>
                      i === idx ? { ...c, text: e.target.value } : c,
                    )
                    onChangeCases(next)
                  }}
                />
              </Stack>
            </Box>
          ))}
        </Stack>
      ) : null}

      {keyItems.length > 0 && cases.length < NARRATIVE_CASES_MAX ? (
        <Button
          mt="2"
          size="2xs"
          variant="ghost"
          onClick={(e) => {
            e.stopPropagation()
            const firstKey = keyItems[0]!.id
            onChangeCases([
              ...cases,
              { when: { has: firstKey }, text: "You remember what you found earlier." },
            ])
          }}
        >
          + Narrative case
        </Button>
      ) : null}
    </div>
  )
}

export const TripSiteCard = memo(function TripSiteCard({
  site,
  draft,
  resolved,
  selected,
  gasStop,
  art,
  hasPendingArt,
  hasPendingSounds,
  assetStatus,
  pendingSounds,
  setPendingSounds,
  onSelect,
  onChange,
  onRemove,
}: Props) {
  const dest = isDestination(site)
  const [revealLook, setRevealLook] = useState(false)
  const [revealAudio, setRevealAudio] = useState(false)
  const [openSection, setOpenSection] = useState<string | null>(null)

  const presence = siteSectionPresence(site, { hasPendingArt, hasPendingSounds })
  const showLook = presence.look || revealLook
  const showAudio = presence.audio || revealAudio

  const resolvedSite = resolved?.sites.find((s) => s.id === site.id)
  const defaults = resolved?.tuning
  const parkMinutes = site.parkMinutes ?? defaults?.parkMinutes ?? 3
  const settings = resolved && resolvedSite ? resolveSiteSettings(resolved, resolvedSite) : null
  const pollPreview =
    resolved && resolvedSite && settings?.optional
      ? skipPollQuestion(
          resolvedSite,
          (resolved.route.baseMph * settings.pollLeadMs) / 3_600_000,
          settings.mystery,
        )
      : null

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

  const addDefaultOutcome = (field: "onVisit" | "onDepart") => {
    const existing = site[field] ?? []
    const firstLayer = draft.layers?.[0]?.id
    const firstRoute = draft.routes?.[0]?.id
    const firstKey = draft.keyItems?.[0]?.id
    const outcome: TripOutcome = firstLayer
      ? { kind: "unlock", layer: firstLayer }
      : firstRoute
        ? { kind: "divert", route: firstRoute }
        : firstKey
          ? { kind: "give-key", key: firstKey }
          : { kind: "give-item", item: offerCatalogFor(draft)[0]?.definitionId ?? "road-trip:snack", to: "everyone", qty: 1 }
    onChange({ [field]: [...existing, outcome] })
  }

  const keyItems = draft.keyItems ?? []
  const canAddArrivalCase = keyItems.length > 0 && (site.narrativeCases?.length ?? 0) < NARRATIVE_CASES_MAX
  const canAddDepartCase =
    !dest && keyItems.length > 0 && (site.departNarrativeCases?.length ?? 0) < NARRATIVE_CASES_MAX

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
                  <Input
                    size="sm"
                    maxLength={80}
                    value={site.parkedStatus}
                    onChange={(e) => onChange({ parkedStatus: e.target.value || undefined })}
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
                    <Input
                      size="sm"
                      maxLength={140}
                      placeholder={pollPreview ?? "Stop here?"}
                      value={site.skipPoll?.question ?? ""}
                      onChange={(e) =>
                        updateSkipPoll({ question: e.target.value || undefined })
                      }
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
                {!presence.arrivalNarrative ? (
                  <Menu.Item
                    value="arrival-narrative"
                    onClick={() =>
                      onChange({ narrative: "You pull up to the stop.", narrativeVariant: "site" })
                    }
                  >
                    Arrival narrative
                  </Menu.Item>
                ) : null}
                {!dest && !presence.departureNarrative ? (
                  <Menu.Item
                    value="departure-narrative"
                    onClick={() =>
                      onChange({
                        departNarrative: "Back on the highway.",
                        departNarrativeVariant: "site",
                      })
                    }
                  >
                    Departure narrative
                  </Menu.Item>
                ) : null}
                {canAddArrivalCase ? (
                  <Menu.Item
                    value="arrival-case"
                    onClick={() =>
                      onChange({
                        narrativeCases: [
                          ...(site.narrativeCases ?? []),
                          { when: { has: keyItems[0]!.id }, text: "You notice something familiar." },
                        ],
                      })
                    }
                  >
                    Narrative case (arrival)
                  </Menu.Item>
                ) : null}
                {canAddDepartCase ? (
                  <Menu.Item
                    value="depart-case"
                    onClick={() =>
                      onChange({
                        departNarrativeCases: [
                          ...(site.departNarrativeCases ?? []),
                          { when: { has: keyItems[0]!.id }, text: "You leave with a new lead." },
                        ],
                      })
                    }
                  >
                    Narrative case (departure)
                  </Menu.Item>
                ) : null}
                <Menu.Item value="outcome-visit" onClick={() => addDefaultOutcome("onVisit")}>
                  Outcome (on visit)
                </Menu.Item>
                <Menu.Item value="outcome-depart" onClick={() => addDefaultOutcome("onDepart")}>
                  Outcome (on departure)
                </Menu.Item>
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

      {/* Arrival narrative */}
      {presence.arrivalNarrative ? (
        <NarrativeMomentBlock
          heading="Arrival narrative"
          text={site.narrative}
          variant={site.narrativeVariant}
          cases={site.narrativeCases ?? []}
          draft={draft}
          onChangeNarrative={(narrative, narrativeVariant) =>
            onChange({ narrative, narrativeVariant })
          }
          onChangeCases={(narrativeCases) => onChange({ narrativeCases })}
        />
      ) : null}

      {/* Departure narrative */}
      {!dest && presence.departureNarrative ? (
        <NarrativeMomentBlock
          heading="Departure narrative"
          text={site.departNarrative}
          variant={site.departNarrativeVariant}
          cases={site.departNarrativeCases ?? []}
          draft={draft}
          onChangeNarrative={(departNarrative, departNarrativeVariant) =>
            onChange({ departNarrative, departNarrativeVariant })
          }
          onChangeCases={(departNarrativeCases) => onChange({ departNarrativeCases })}
        />
      ) : null}

      {/* Outcomes on visit */}
      {presence.onVisit ? (
        <div className="tb-sub-section" onClick={(e) => e.stopPropagation()}>
          <div className="tb-sub-heading">On visit</div>
          <TripOutcomesEditor
            draft={draft}
            outcomes={(site.onVisit ?? []) as TripOutcome[]}
            onChange={(onVisit) => onChange({ onVisit })}
          />
        </div>
      ) : null}

      {/* Outcomes on departure */}
      {presence.onDepart ? (
        <div className="tb-sub-section" onClick={(e) => e.stopPropagation()}>
          <div className="tb-sub-heading">On departure</div>
          <TripOutcomesEditor
            draft={draft}
            outcomes={(site.onDepart ?? []) as TripOutcome[]}
            onChange={(onDepart) => onChange({ onDepart })}
          />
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
              {art}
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

      {/* Collapsible: Shop */}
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
                        services: Object.keys(nextServices).length > 0 ? nextServices : undefined,
                      })
                    }}
                  >
                    Remove shop
                  </Button>
                </HStack>
                <SimpleGrid columns={{ base: 1, md: 2 }} gap="2">
                  <Field.Root>
                    <Field.Label fontSize="xs">Stand title</Field.Label>
                    <Input
                      size="sm"
                      maxLength={80}
                      value={site.shop?.title ?? ""}
                      onChange={(e) =>
                        onChange({
                          shop: { ...(site.shop ?? {}), title: e.target.value || undefined },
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
                  <Input
                    size="sm"
                    maxLength={240}
                    value={site.shop?.openingMessage ?? ""}
                    onChange={(e) =>
                      onChange({
                        shop: {
                          ...(site.shop ?? {}),
                          openingMessage: e.target.value || undefined,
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

      {/* Collapsible: Services */}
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
    </article>
  )
})
