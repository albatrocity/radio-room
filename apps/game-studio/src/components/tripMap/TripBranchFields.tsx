import {
  Box,
  Button,
  Checkbox,
  Field,
  HStack,
  Input,
  Menu,
  NativeSelect,
  Portal,
  SimpleGrid,
  Stack,
  Text,
} from "@chakra-ui/react"
import {
  GIVE_ITEM_MAX_QTY,
  MAIN_ROUTE_ID,
  roadTripItemId,
  tripKeyIdForDefinition,
  USER_EFFECT_CATALOG,
  USER_EFFECT_KINDS,
  userEffectStacks,
  VAN_ITEM_IDS,
  VAN_PARTS,
  type GiveMediaCondition,
  type PhysicalMediaGive,
  type TripCondition,
  type StoryChallengeOutcome,
  type TripOutcome,
  type TripTrackPick,
  type UserEffectKind,
  type VanEffectKind,
} from "@repo/road-trip-map"
import { PHYSICAL_MEDIA_FORMATS, type PhysicalMediaFormat } from "@repo/types"
import { routeOptions } from "../../tripMap/branchesDraft"
import { offerCatalogFor, siteSlugFromName } from "../../tripMap/tripMapDraft"
import { DraftInput, DraftTextarea } from "./DraftField"
import { TripTrackPicker } from "./TripTrackPicker"
import { ConditionControl } from "./TripConditionPill"
import { PickedAlbums } from "./TripPhysicalMediaService"
import { TripPollOutcomeFields } from "./TripPollOutcomeFields"
import { newVanEffect, TripVanEffectFields, vanEffectKindOptions } from "./TripVanEffectFields"
import type { TripCardDraft } from "../../tripMap/stableProps"

/**
 * Shared trip-branch fields (ADR 0222, 0230): which route and layer a site or
 * event is on, and an outcomes list.
 */

const OUTCOME_LABELS: Record<TripOutcome["kind"], string> = {
  unlock: "Unlock layer",
  lock: "Lock layer",
  divert: "Divert to route",
  "give-key": "Give key item",
  "take-key": "Take key item",
  "give-item": "Give item",
  "give-coin": "Give coins",
  "adjust-price": "Adjust prices",
  "apply-effect": "Apply effect",
  "van-effect": "Van effect",
  "install-part": "Install van part",
  "remove-part": "Remove van part",
  reveal: "Reveal stop",
  poll: "Open poll",
  depart: "Leave now",
  challenge: "Challenge",
  enqueue: "Queue track",
}

const UNPICKED_TRACK: TripTrackPick = {
  source: "spotify",
  id: "unpicked",
  title: "Pick a track",
  artist: "Unknown artist",
}

const VAN_PART_OPTIONS = VAN_PARTS.map((part) => ({
  id: roadTripItemId(part.shortId),
  label: `${part.emoji} ${part.name}`,
}))

const USER_EFFECT_GROUPS = [
  { group: "interface", label: "Interface" },
  { group: "text", label: "Chat text (needs Item Shops)" },
] as const

/** Every item interface and text effect, grouped (ADR 0249). */
function EffectSelect({
  value,
  onChange,
}: {
  value: UserEffectKind
  onChange: (value: UserEffectKind) => void
}) {
  return (
    <NativeSelect.Root size="sm">
      <NativeSelect.Field
        aria-label="Effect"
        value={value}
        onChange={(e) => onChange(e.target.value as UserEffectKind)}
      >
        {USER_EFFECT_GROUPS.map(({ group, label }) => (
          <optgroup key={group} label={label}>
            {USER_EFFECT_KINDS.filter((kind) => USER_EFFECT_CATALOG[kind].group === group).map(
              (kind) => {
                const info = USER_EFFECT_CATALOG[kind]
                return (
                  <option key={kind} value={kind}>
                    {info.icon} {info.label}
                  </option>
                )
              },
            )}
          </optgroup>
        ))}
      </NativeSelect.Field>
      <NativeSelect.Indicator />
    </NativeSelect.Root>
  )
}

function Select({
  value,
  options,
  onChange,
}: {
  value: string
  options: { id: string; label: string }[]
  onChange: (value: string) => void
}) {
  return (
    <NativeSelect.Root size="xs">
      <NativeSelect.Field value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </NativeSelect.Field>
      <NativeSelect.Indicator />
    </NativeSelect.Root>
  )
}

function layerOptions(draft: TripCardDraft): { id: string; label: string }[] {
  return (draft.layers ?? []).map((layer) => ({
    id: layer.id,
    label: `${layer.icon} ${layer.name}`,
  }))
}

function altRouteOptions(draft: TripCardDraft): { id: string; label: string }[] {
  return routeOptions(draft).filter((option) => option.id !== MAIN_ROUTE_ID)
}

function keyChoices(draft: TripCardDraft): { id: string; name: string }[] {
  return (draft.keyItems ?? []).map((key) => ({ id: key.id, name: key.name }))
}

function siteChoices(draft: TripCardDraft): { id: string; label: string }[] {
  return draft.siteOptions.map((site) => ({
    id: site.id,
    label: `${site.icon} ${site.name}`,
  }))
}

function withWhen(outcome: TripOutcome, when: TripCondition | undefined): TripOutcome {
  if (when) return { ...outcome, when }
  const { when: _when, ...rest } = outcome
  return rest
}

/** A blank outcome of `kind`, aimed at the first layer, route, key, or item there is. */
function newOutcome(draft: TripCardDraft, kind: TripOutcome["kind"]): TripOutcome | null {
  if (kind === "divert") {
    const route = draft.routes?.[0]
    return route ? { kind, route: route.id } : null
  }
  if (kind === "unlock" || kind === "lock") {
    const layer = draft.layers?.[0]
    return layer ? { kind, layer: layer.id } : null
  }
  if (kind === "give-key" || kind === "take-key") {
    const key = draft.keyItems?.[0]
    return key ? { kind, key: key.id } : null
  }
  if (kind === "apply-effect") {
    return {
      kind: "apply-effect",
      effect: "interface-blur",
      minutes: 2,
      stacks: USER_EFFECT_CATALOG["interface-blur"].defaultStacks,
      to: "everyone",
    }
  }
  if (kind === "van-effect") return newVanEffect("speed")
  if (kind === "install-part" || kind === "remove-part") {
    return { kind, part: roadTripItemId(VAN_ITEM_IDS.tires) }
  }
  if (kind === "depart") return { kind: "depart" }
  if (kind === "poll") {
    return {
      kind: "poll",
      id: "room-vote",
      question: "What should we do?",
      options: [
        { id: "yes", label: "Yes" },
        { id: "no", label: "No" },
      ],
      default: "no",
      minutes: 1,
    }
  }
  if (kind === "give-coin") {
    return { kind: "give-coin", amount: 10, to: "everyone" }
  }
  if (kind === "adjust-price") {
    return { kind: "adjust-price", percent: -25 }
  }
  if (kind === "reveal") {
    const site = draft.siteOptions[0]
    return site ? { kind: "reveal", site: site.id } : null
  }
  if (kind === "challenge") {
    // A fresh id per challenge so two on one stop don't collide; no placeholder
    // answer, since any accepted answer is one a listener could type.
    return {
      kind: "challenge",
      id: `challenge-${Math.random().toString(36).slice(2, 6)}`,
      resolutions: [{ kind: "answer", acceptedAnswers: [] }],
    }
  }
  if (kind === "enqueue") {
    return { kind: "enqueue", at: "next", track: UNPICKED_TRACK }
  }
  return { kind: "give-item", item: roadTripItemId(VAN_ITEM_IDS.tripGuide), to: "everyone", qty: 1 }
}

export function TripOutcomesEditor({
  draft,
  label,
  helper,
  outcomes,
  onChange,
  allowDepart = false,
  allowAdjustPrice = true,
  allowChallenge = false,
  addLabel = "+ Add outcome",
}: {
  draft: TripCardDraft
  label: string
  /** Optional note under the add buttons; story beats omit it (the beat says when). */
  helper?: string
  outcomes: TripOutcome[]
  onChange: (outcomes: TripOutcome[] | undefined) => void
  /** Site arrival and elapsed beats only. Departure beats cannot leave early. */
  allowDepart?: boolean
  /** Site departure beats hide Adjust prices; the shop is already closed. */
  allowAdjustPrice?: boolean
  /** Site arrival and elapsed beats only (ADR 0274). */
  allowChallenge?: boolean
  /** Button copy; On solve uses a distinct label from the beat's Add outcome. */
  addLabel?: string
}) {
  const set = (next: TripOutcome[]) => onChange(next.length > 0 ? next : undefined)
  const kinds = (Object.keys(OUTCOME_LABELS) as TripOutcome["kind"][]).filter(
    (kind) =>
      (kind === "depart" ? allowDepart : true) &&
      (kind === "adjust-price" ? allowAdjustPrice : true) &&
      (kind === "challenge" ? allowChallenge : true) &&
      newOutcome(draft, kind) !== null,
  )
  const keys = keyChoices(draft)
  const sites = siteChoices(draft)
  const items = offerCatalogFor(draft).filter(
    (option) => tripKeyIdForDefinition(option.definitionId) === undefined,
  )
  const replace = (index: number, next: TripOutcome) =>
    set(outcomes.map((outcome, i) => (i === index ? next : outcome)))
  return (
    <Stack gap="2">
      <Text fontSize="xs" fontWeight="medium" color="fg.muted">
        {label}
      </Text>
      {outcomes.map((outcome, index) => {
        const rowKinds = kinds.includes(outcome.kind) ? kinds : [outcome.kind, ...kinds]
        return (
          <Stack key={index} gap="1.5" borderWidth="1px" borderColor="border.subtle" borderRadius="md" p="1.5">
            <HStack gap="1.5" align="center">
              <Box flex="1">
                <Select
                  value={outcome.kind}
                  options={rowKinds.map((kind) => ({ id: kind, label: OUTCOME_LABELS[kind] }))}
                  onChange={(kind) => {
                    const fresh = newOutcome(draft, kind as TripOutcome["kind"])
                    if (fresh)
                      replace(index, outcome.when ? { ...fresh, when: outcome.when } : fresh)
                  }}
                />
              </Box>
              <Box flex="1">
                {outcome.kind === "divert" ? (
                  <Select
                    value={outcome.route}
                    options={altRouteOptions(draft)}
                    onChange={(route) => replace(index, { ...outcome, route })}
                  />
                ) : outcome.kind === "unlock" || outcome.kind === "lock" ? (
                  <Select
                    value={outcome.layer}
                    options={layerOptions(draft)}
                    onChange={(layer) => replace(index, { ...outcome, layer })}
                  />
                ) : outcome.kind === "give-key" || outcome.kind === "take-key" ? (
                  <Select
                    value={outcome.key}
                    options={keys.map((key) => ({ id: key.id, label: key.name }))}
                    onChange={(key) => replace(index, { ...outcome, key })}
                  />
                ) : outcome.kind === "reveal" ? (
                  <Select
                    value={outcome.site}
                    options={sites}
                    onChange={(site) => replace(index, { ...outcome, site })}
                  />
                ) : outcome.kind === "apply-effect" ? (
                  <EffectSelect
                    value={outcome.effect}
                    onChange={(effect) =>
                      replace(index, {
                        ...outcome,
                        effect,
                        stacks: USER_EFFECT_CATALOG[effect].defaultStacks,
                      })
                    }
                  />
                ) : outcome.kind === "van-effect" ? (
                  <Select
                    value={outcome.effect}
                    options={vanEffectKindOptions()}
                    onChange={(effect) => {
                      const fresh = newVanEffect(effect as VanEffectKind)
                      replace(
                        index,
                        outcome.when
                          ? { ...fresh, when: outcome.when, ...(outcome.label ? { label: outcome.label } : {}) }
                          : outcome.label
                            ? { ...fresh, label: outcome.label }
                            : fresh,
                      )
                    }}
                  />
                ) : outcome.kind === "install-part" || outcome.kind === "remove-part" ? (
                  <Select
                    value={outcome.part}
                    options={[
                      ...(VAN_PART_OPTIONS.some((option) => option.id === outcome.part)
                        ? []
                        : [{ id: outcome.part, label: outcome.part }]),
                      ...VAN_PART_OPTIONS,
                    ]}
                    onChange={(part) => replace(index, { ...outcome, part })}
                  />
                ) : outcome.kind === "poll" ? (
                  <Text fontSize="xs" color="fg.muted" truncate title={outcome.question}>
                    {outcome.question}
                  </Text>
                ) : outcome.kind === "depart" ? (
                  <Text fontSize="xs" color="fg.muted">
                    Ends the stay
                  </Text>
                ) : outcome.kind === "challenge" ? (
                  <Text fontSize="xs" color="fg.muted" truncate>
                    {outcome.prompt || outcome.id}
                  </Text>
                ) : outcome.kind === "enqueue" ? (
                  <Text fontSize="xs" color="fg.muted" truncate>
                    {outcome.track.title} · {outcome.at}
                  </Text>
                ) : outcome.kind === "give-coin" ? (
                  <Text fontSize="xs" color="fg.muted">
                    {outcome.amount} coin{outcome.amount === 1 ? "" : "s"}
                  </Text>
                ) : outcome.kind === "adjust-price" ? (
                  <Text fontSize="xs" color="fg.muted">
                    {outcome.percent === -100
                      ? "Free"
                      : outcome.percent < 0
                        ? `${Math.abs(outcome.percent)}% off`
                        : `${outcome.percent}% more`}
                  </Text>
                ) : (
                  <Select
                    value={
                      outcome.physicalMedia
                        ? outcome.physicalMedia.mode === "pick"
                          ? "pick"
                          : "library"
                        : "item"
                    }
                    options={[
                      { id: "item", label: "Catalog item" },
                      { id: "pick", label: "Specific record" },
                      { id: "library", label: "Random library record" },
                    ]}
                    onChange={(source) => {
                      const base = {
                        kind: "give-item" as const,
                        to: outcome.to,
                        qty: outcome.qty,
                        ...(outcome.when ? { when: outcome.when } : {}),
                      }
                      if (source === "item") {
                        replace(index, {
                          ...base,
                          item: items[0]?.definitionId ?? roadTripItemId(VAN_ITEM_IDS[0]!),
                        })
                      } else if (source === "pick") {
                        replace(index, {
                          ...base,
                          physicalMedia: {
                            mode: "pick",
                            pick: { source: "spotify", id: "", title: "", artist: "", trackCount: 1 },
                          },
                        })
                      } else {
                        replace(index, {
                          ...base,
                          physicalMedia: { mode: "library", library: {} },
                        })
                      }
                    }}
                  />
                )}
              </Box>
              <Button
                size="2xs"
                variant="ghost"
                colorPalette="red"
                aria-label="Remove outcome"
                title="Remove outcome"
                onClick={() => set(outcomes.filter((_, i) => i !== index))}
              >
                ✕
              </Button>
            </HStack>
            {outcome.kind === "apply-effect" ? (
              <SimpleGrid columns={3} gap="2">
                <Field.Root>
                  <Field.Label fontSize="xs">Minutes</Field.Label>
                  <Input
                    size="sm"
                    type="number"
                    min={0.1}
                    max={60}
                    step={0.5}
                    value={outcome.minutes}
                    onChange={(e) => {
                      const n = Number(e.target.value)
                      if (Number.isFinite(n) && n > 0) {
                        replace(index, { ...outcome, minutes: Math.min(60, n) })
                      }
                    }}
                  />
                </Field.Root>
                <Field.Root>
                  <Field.Label fontSize="xs">
                    {USER_EFFECT_CATALOG[outcome.effect].maxStacks > 1
                      ? `Stacks (1–${USER_EFFECT_CATALOG[outcome.effect].maxStacks})`
                      : "Stacks (doesn't stack)"}
                  </Field.Label>
                  <Input
                    size="sm"
                    type="number"
                    min={1}
                    max={USER_EFFECT_CATALOG[outcome.effect].maxStacks}
                    step={1}
                    disabled={USER_EFFECT_CATALOG[outcome.effect].maxStacks === 1}
                    value={userEffectStacks(outcome)}
                    onChange={(e) => {
                      const n = Math.round(Number(e.target.value))
                      if (Number.isFinite(n)) {
                        replace(index, {
                          ...outcome,
                          stacks: userEffectStacks({ effect: outcome.effect, stacks: n }),
                        })
                      }
                    }}
                  />
                </Field.Root>
                <Field.Root>
                  <Field.Label fontSize="xs">Recipients</Field.Label>
                  <Select
                    value={outcome.to}
                    options={[
                      { id: "everyone", label: "Everyone online" },
                      { id: "random", label: "One random traveler" },
                    ]}
                    onChange={(to) =>
                      replace(index, { ...outcome, to: to as "everyone" | "random" })
                    }
                  />
                </Field.Root>
              </SimpleGrid>
            ) : null}
            {outcome.kind === "apply-effect" ? (
              <Text fontSize="xs" color="fg.muted">
                {USER_EFFECT_CATALOG[outcome.effect].description} Same as{" "}
                {USER_EFFECT_CATALOG[outcome.effect].item}.
              </Text>
            ) : null}
            {outcome.kind === "van-effect" ? (
              <TripVanEffectFields
                outcome={outcome}
                onChange={(next) => replace(index, next)}
              />
            ) : null}
            {outcome.kind === "install-part" || outcome.kind === "remove-part" ? (
              <DraftInput
                size="xs"
                maxLength={40}
                placeholder="Installed by (optional; defaults to this stop)"
                aria-label="Installed by"
                value={outcome.by ?? ""}
                onCommit={(raw) => {
                  const by = raw.trim() ? raw.trim().slice(0, 40) : undefined
                  if (by) {
                    replace(index, { ...outcome, by })
                    return
                  }
                  const { by: _drop, ...rest } = outcome
                  replace(index, rest)
                }}
              />
            ) : null}
            {outcome.kind === "poll" ? (
              <TripPollOutcomeFields
                outcome={outcome}
                onChange={(next) => replace(index, next)}
              />
            ) : null}
            {outcome.kind === "give-coin" ? (
              <HStack gap="2">
                <Input
                  size="sm"
                  type="number"
                  min={1}
                  max={100_000}
                  maxW="120px"
                  aria-label="Coin amount"
                  value={outcome.amount}
                  onChange={(event) => {
                    const n = Math.round(Number(event.target.value))
                    if (!Number.isFinite(n)) return
                    replace(index, {
                      ...outcome,
                      amount: Math.min(100_000, Math.max(1, n)),
                    })
                  }}
                />
                <Box flex="1">
                  <Select
                    value={outcome.to}
                    options={[
                      { id: "everyone", label: "Everyone online" },
                      { id: "random", label: "One traveler" },
                    ]}
                    onChange={(to) =>
                      replace(index, { ...outcome, to: to === "random" ? "random" : "everyone" })
                    }
                  />
                </Box>
              </HStack>
            ) : null}
            {outcome.kind === "adjust-price" ? (
              <Stack gap="1">
                <HStack gap="2" align="center">
                  <Input
                    size="sm"
                    type="number"
                    min={-100}
                    max={300}
                    maxW="120px"
                    aria-label="Price percent"
                    value={outcome.percent}
                    onChange={(event) => {
                      const n = Math.round(Number(event.target.value))
                      if (!Number.isFinite(n)) return
                      const clamped = Math.min(300, Math.max(-100, n))
                      replace(index, {
                        ...outcome,
                        percent: clamped === 0 ? (outcome.percent < 0 ? -1 : 1) : clamped,
                      })
                    }}
                  />
                  <Text fontSize="xs" color="fg.muted">
                    %
                  </Text>
                </HStack>
                <Text fontSize="2xs" color="fg.muted">
                  Negative is off, −100 is free, positive is more
                </Text>
              </Stack>
            ) : null}
            {outcome.kind === "give-item" ? (
              <Stack gap="2">
                {!outcome.physicalMedia ? (
                  <Select
                    value={outcome.item ?? ""}
                    options={[
                      ...(outcome.item && !items.some((item) => item.definitionId === outcome.item)
                        ? [{ id: outcome.item, label: outcome.item }]
                        : []),
                      ...items.map((item) => ({
                        id: item.definitionId,
                        label: `${item.icon} ${item.name}`,
                      })),
                    ]}
                    onChange={(item) => replace(index, { ...outcome, item })}
                  />
                ) : outcome.physicalMedia.mode === "pick" ? (
                  <Stack gap="2">
                    <PickedAlbums
                      maxPicks={1}
                      picks={outcome.physicalMedia.pick.id ? [outcome.physicalMedia.pick] : []}
                      onChange={(picks) => {
                        const nextPick = picks[0] ?? {
                          source: "spotify" as const,
                          id: "",
                          title: "",
                          artist: "",
                          trackCount: 1,
                        }
                        replace(index, {
                          ...outcome,
                          physicalMedia: {
                            ...outcome.physicalMedia!,
                            mode: "pick",
                            pick: nextPick,
                          },
                        })
                      }}
                    />
                  </Stack>
                ) : (
                  <Stack gap="2">
                    <HStack gap="3" wrap="wrap">
                      {PHYSICAL_MEDIA_FORMATS.map((fmt) => {
                        const current = outcome.physicalMedia?.mode === "library"
                          ? (outcome.physicalMedia.library.formats ?? [])
                          : []
                        const checked = current.includes(fmt)
                        return (
                          <Checkbox.Root
                            key={fmt}
                            size="sm"
                            checked={checked}
                            onCheckedChange={(d) => {
                              if (outcome.physicalMedia?.mode !== "library") return
                              const nextFormats: PhysicalMediaFormat[] = d.checked
                                ? [...current, fmt]
                                : current.filter((f) => f !== fmt)
                              const nextLibrary = { ...outcome.physicalMedia.library }
                              if (nextFormats.length > 0) nextLibrary.formats = nextFormats
                              else delete nextLibrary.formats
                              replace(index, {
                                ...outcome,
                                physicalMedia: {
                                  ...outcome.physicalMedia,
                                  library: nextLibrary,
                                },
                              })
                            }}
                          >
                            <Checkbox.HiddenInput />
                            <Checkbox.Control />
                            <Checkbox.Label fontSize="xs">{fmt}</Checkbox.Label>
                          </Checkbox.Root>
                        )
                      })}
                    </HStack>
                    <DraftInput
                      size="xs"
                      placeholder="Genres (comma-separated, optional)"
                      aria-label="Library genres"
                      value={(outcome.physicalMedia.library.genres ?? []).join(", ")}
                      onCommit={(raw) => {
                        if (outcome.physicalMedia?.mode !== "library") return
                        const genres = raw
                          .split(",")
                          .map((g) => g.trim())
                          .filter(Boolean)
                        const nextLibrary = { ...outcome.physicalMedia.library }
                        if (genres.length > 0) nextLibrary.genres = genres
                        else delete nextLibrary.genres
                        replace(index, {
                          ...outcome,
                          physicalMedia: {
                            ...outcome.physicalMedia,
                            library: nextLibrary,
                          },
                        })
                      }}
                    />
                    {outcome.to === "everyone" ? (
                      <Select
                        value={outcome.physicalMedia.distinct ? "distinct" : "same"}
                        options={[
                          { id: "same", label: "Same record for everyone" },
                          { id: "distinct", label: "Distinct record per person" },
                        ]}
                        onChange={(val) => {
                          if (outcome.physicalMedia?.mode !== "library") return
                          const distinct = val === "distinct"
                          const nextMedia: PhysicalMediaGive = distinct
                            ? { ...outcome.physicalMedia, distinct: true }
                            : (({ distinct: _d, ...rest }) => rest)(outcome.physicalMedia)
                          replace(index, { ...outcome, physicalMedia: nextMedia })
                        }}
                      />
                    ) : null}
                  </Stack>
                )}
                {outcome.physicalMedia ? (
                  <Select
                    value={outcome.physicalMedia.condition ?? "mint"}
                    options={[
                      { id: "mint", label: "Condition: Mint" },
                      { id: "good", label: "Condition: Good" },
                      { id: "poor", label: "Condition: Poor" },
                    ]}
                    onChange={(cond) => {
                      if (!outcome.physicalMedia) return
                      const condition = cond as GiveMediaCondition
                      replace(index, {
                        ...outcome,
                        physicalMedia: {
                          ...outcome.physicalMedia,
                          ...(condition === "mint" ? { condition: undefined } : { condition }),
                        },
                      })
                    }}
                  />
                ) : null}
                <HStack gap="2">
                  <Box flex="1">
                    <Select
                      value={outcome.to}
                      options={[
                        { id: "everyone", label: "Everyone online" },
                        { id: "random", label: "One traveler" },
                      ]}
                      onChange={(to) =>
                        replace(index, { ...outcome, to: to === "random" ? "random" : "everyone" })
                      }
                    />
                  </Box>
                  <Input
                    size="sm"
                    type="number"
                    min={1}
                    max={GIVE_ITEM_MAX_QTY}
                    maxW="80px"
                    aria-label="How many"
                    value={outcome.qty ?? 1}
                    onChange={(event) => {
                      const n = Math.round(Number(event.target.value))
                      if (!Number.isFinite(n)) return
                      replace(index, {
                        ...outcome,
                        qty: Math.min(GIVE_ITEM_MAX_QTY, Math.max(1, n)),
                      })
                    }}
                  />
                </HStack>
              </Stack>
            ) : null}
            {outcome.kind === "depart" ? (
              <Text fontSize="xs" color="fg.muted">
                The van leaves when this beat fires. Elapsed beats that have not fired are skipped.
                Departure beats still run. If this stop is still pumping gas, the van stays until
                the tank is paid for. An open challenge still holds the van.
              </Text>
            ) : null}
            {outcome.kind === "challenge" ? (
              <ChallengeOutcomeFields
                draft={draft}
                outcome={outcome}
                onChange={(next) => replace(index, next)}
              />
            ) : null}
            {outcome.kind === "enqueue" ? (
              <Stack gap="1.5">
                <NativeSelect.Root size="xs" w="120px">
                  <NativeSelect.Field
                    aria-label="Queue placement"
                    value={outcome.at}
                    onChange={(event) =>
                      replace(index, {
                        ...outcome,
                        at: event.target.value === "last" ? "last" : "next",
                      })
                    }
                  >
                    <option value="next">Next</option>
                    <option value="last">Last</option>
                  </NativeSelect.Field>
                  <NativeSelect.Indicator />
                </NativeSelect.Root>
                <TripTrackPicker
                  track={outcome.track}
                  onChange={(track) => replace(index, { ...outcome, track })}
                />
              </Stack>
            ) : null}
            {outcome.kind === "give-key" ? (
              <DraftInput
                size="xs"
                maxLength={2000}
                placeholder="Found narrative (or the key's own)"
                aria-label="Found narrative"
                value={outcome.narrative ?? ""}
                onCommit={(raw) => {
                  const narrative = raw.trim() ? raw : undefined
                  if (narrative) {
                    replace(index, { ...outcome, narrative })
                    return
                  }
                  const { narrative: _drop, ...rest } = outcome
                  replace(index, rest)
                }}
              />
            ) : null}
            <Box>
              <ConditionControl
                when={outcome.when}
                keys={keys}
                prefix="if"
                onChange={(when) => replace(index, withWhen(outcome, when))}
                help="Checked against the van as this list starts, so a key given earlier in the same list doesn't count yet."
              />
            </Box>
          </Stack>
        )
      })}
      {kinds.length > 0 ? (
        <Menu.Root>
          <Menu.Trigger asChild>
            <Button
              size="2xs"
              variant="ghost"
              color="fg.muted"
              disabled={outcomes.length >= 8}
            >
              {addLabel}
            </Button>
          </Menu.Trigger>
          <Portal>
            <Menu.Positioner>
              <Menu.Content minW="180px" maxH="280px" overflowY="auto">
                {kinds.map((kind) => (
                  <Menu.Item
                    key={kind}
                    value={kind}
                    onClick={() => {
                      const fresh = newOutcome(draft, kind)
                      if (fresh) set([...outcomes, fresh])
                    }}
                  >
                    {OUTCOME_LABELS[kind]}
                  </Menu.Item>
                ))}
              </Menu.Content>
            </Menu.Positioner>
          </Portal>
        </Menu.Root>
      ) : null}
      {kinds.length === 0 || helper ? (
        <Text fontSize="xs" color="fg.muted">
          {kinds.length > 0
            ? helper
            : "Add a layer, an alternate route, or a key item to give this outcomes."}
        </Text>
      ) : null}
    </Stack>
  )
}

function ChallengeOutcomeFields({
  draft,
  outcome,
  onChange,
}: {
  draft: TripCardDraft
  outcome: StoryChallengeOutcome
  onChange: (next: StoryChallengeOutcome) => void
}) {
  // Edits the first answer resolution and keeps the rest, so ids and extra
  // resolutions authored in JSON survive.
  const answerIndex = outcome.resolutions.findIndex((resolution) => resolution.kind === "answer")
  const answers = answerIndex >= 0 ? outcome.resolutions[answerIndex] : undefined
  const accepted = answers?.kind === "answer" ? answers.acceptedAnswers : []
  return (
    <Stack gap="1.5">
      <DraftInput
        size="xs"
        maxLength={64}
        aria-label="Challenge id"
        placeholder="challenge-id"
        value={outcome.id}
        onCommit={(id) => onChange({ ...outcome, id: id.trim() || outcome.id })}
      />
      <DraftInput
        size="xs"
        maxLength={500}
        aria-label="Challenge prompt"
        placeholder="Optional prompt posted as a road sign"
        value={outcome.prompt ?? ""}
        onCommit={(prompt) => {
          const trimmed = prompt.trim()
          if (trimmed) onChange({ ...outcome, prompt: trimmed })
          else {
            const { prompt: _drop, ...rest } = outcome
            onChange(rest)
          }
        }}
      />
      <DraftTextarea
        size="xs"
        rows={3}
        aria-label="Accepted answers"
        placeholder="Accepted answers, one per line"
        value={accepted.join("\n")}
        onCommit={(raw) => {
          const acceptedAnswers = raw
            .split("\n")
            .map((line) => line.trim())
            .filter(Boolean)
            .slice(0, 12)
          const edited = {
            kind: "answer" as const,
            ...(answers?.kind === "answer" && answers.id ? { id: answers.id } : {}),
            acceptedAnswers,
          }
          onChange({
            ...outcome,
            resolutions:
              answerIndex >= 0
                ? outcome.resolutions.map((resolution, i) => (i === answerIndex ? edited : resolution))
                : [edited, ...outcome.resolutions],
          })
        }}
      />
      <HStack gap="2">
        <DraftInput
          size="xs"
          type="number"
          aria-label="Expected minutes"
          placeholder="ETA min"
          value={outcome.expectedMinutes !== undefined ? String(outcome.expectedMinutes) : ""}
          onCommit={(raw) => {
            const n = Number(raw)
            if (!raw.trim() || !Number.isFinite(n) || n <= 0) {
              const { expectedMinutes: _drop, ...rest } = outcome
              onChange(rest)
              return
            }
            onChange({ ...outcome, expectedMinutes: Math.min(60, n) })
          }}
        />
        <DraftInput
          size="xs"
          type="number"
          aria-label="Hold until minutes"
          placeholder="Failsafe min"
          value={outcome.holdUntilMinutes !== undefined ? String(outcome.holdUntilMinutes) : ""}
          onCommit={(raw) => {
            const n = Number(raw)
            if (!raw.trim() || !Number.isFinite(n) || n <= 0) {
              const { holdUntilMinutes: _drop, ...rest } = outcome
              onChange(rest)
              return
            }
            onChange({ ...outcome, holdUntilMinutes: Math.min(240, n) })
          }}
        />
      </HStack>
      <DraftTextarea
        size="xs"
        rows={2}
        aria-label="On solve narrative"
        placeholder="Optional line when the room solves it"
        value={outcome.onSolve?.narrative ?? ""}
        onCommit={(narrative) => {
          const trimmed = narrative.trim()
          const outcomes = outcome.onSolve?.outcomes
          if (!trimmed && !outcomes?.length) {
            const { onSolve: _drop, ...rest } = outcome
            onChange(rest)
            return
          }
          onChange({
            ...outcome,
            onSolve: {
              ...(trimmed ? { narrative: trimmed } : {}),
              ...(outcomes?.length ? { outcomes } : {}),
            },
          })
        }}
      />
      <TripOutcomesEditor
        draft={draft}
        label="On solve"
        helper="Runs when the room solves the challenge. Leave now does not run this."
        addLabel="+ Add solved outcome"
        allowDepart
        outcomes={outcome.onSolve?.outcomes ?? []}
        onChange={(outcomes) => {
          const narrative = outcome.onSolve?.narrative
          if (!narrative && !outcomes?.length) {
            const { onSolve: _drop, ...rest } = outcome
            onChange(rest)
            return
          }
          onChange({
            ...outcome,
            onSolve: {
              ...(narrative ? { narrative } : {}),
              ...(outcomes?.length ? { outcomes } : {}),
            },
          })
        }}
      />
    </Stack>
  )
}

/** Route and layer selects for a site or event. Miles stay local to the chosen route. */
export function TripPlacementFields({
  draft,
  route,
  layer,
  onChange,
}: {
  draft: TripCardDraft
  route: string | undefined
  layer: string | undefined
  /** Always both fields; `undefined` clears one. */
  onChange: (placement: { route: string | undefined; layer: string | undefined }) => void
}) {
  if (!draft.routes?.length && !draft.layers?.length) return null
  return (
    <SimpleGrid columns={{ base: 1, md: 2 }} gap="3">
      {draft.routes?.length ? (
        <Field.Root>
          <Field.Label fontSize="xs">Route</Field.Label>
          <Select
            value={route ?? MAIN_ROUTE_ID}
            options={routeOptions(draft)}
            onChange={(next) =>
              onChange({ route: next === MAIN_ROUTE_ID ? undefined : next, layer })
            }
          />
          <Field.HelperText fontSize="xs">The mile is counted along this route.</Field.HelperText>
        </Field.Root>
      ) : null}
      {draft.layers?.length ? (
        <Field.Root>
          <Field.Label fontSize="xs">Layer</Field.Label>
          <Select
            value={layer ?? ""}
            options={[{ id: "", label: "Always on the map" }, ...layerOptions(draft)]}
            onChange={(next) => onChange({ route, layer: next || undefined })}
          />
          <Field.HelperText fontSize="xs">
            Inert until something unlocks the layer.
          </Field.HelperText>
        </Field.Root>
      ) : null}
    </SimpleGrid>
  )
}
