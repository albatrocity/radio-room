import type {
  ConditionFacts,
  LinearPath,
  PathMap,
  PhysicalMediaGive,
  SiteNarrativeSoundTrigger,
  StoryBeat,
  TripCharacter,
  TripEvent,
  TripMap,
  TripNarrativeSoundTrigger,
  TripSite,
  TripStoreNarrativeLine,
} from "@repo/road-trip-map"
import {
  USER_EFFECT_CATALOG,
  FUND_PURPOSE_LABELS,
  conditionHolds,
  conditionReadsChose,
  conditionReadsSolved,
  formatShare,
  resolveSiteSettings,
  siteShopRequest,
  builtInEvent,
  isIncidentPresetId,
  mapEvents,
  mapSites,
  sortedSites,
} from "@repo/road-trip-map"
import type { VoteTarget } from "./flow/events"
import type { BeatRunTarget, SiteRuntime, TripFund, TripLogEvent, TripState } from "./state"

/**
 * Types and helpers shared by the pure transition modules (`transitions`,
 * `incidents`). `mutateTrip` runs transitions inside a CAS, so they must not
 * touch I/O and may run more than once.
 */

export type SignVariant = "info" | "success" | "warning" | "error"

export type TripEffect =
  | { type: "sign"; variant: SignVariant; title: string; body?: string; icon?: string }
  /**
   * Narrative. `icon` is set only when a site's system message is `site`
   * (ADR 0238): that line posts with the site glyph. `variant` is an alert status.
   * `speaker` is a baked character snapshot for dialogue (ADR 0254).
   */
  | {
      type: "narrate"
      body: string
      variant?: SignVariant
      icon?: string
      speaker?: { name: string; icon?: string; imageUrl?: string }
    }
  /** Room-wide sound effect (ADR 0240); the plugin queues it after the CAS. */
  | { type: "sound"; url: string }
  | { type: "open-shop"; siteId: string; scopeId: string }
  | { type: "close-shop"; scopeId: string }
  /**
   * An `adjust-price` outcome (ADR 0262): set the open round's absolute buy-price
   * scale and post a road sign. `percent` is this beat's authored change.
   */
  | {
      type: "adjust-price"
      siteId: string
      scopeId: string
      priceScale: number
      percent: number
      title: string
    }
  | { type: "close-poll"; pollId: string }
  /** Open a room poll for a vote now (an event choice step); the plugin runs `openVote`. */
  | { type: "open-vote"; target: VoteTarget }
  | { type: "nudge-host" }
  /** Automatic: collect the levy now. Voluntary: open the pool. */
  | { type: "open-fund"; fund: TripFund; title: string }
  /** Close a voluntary pool without settling it (the trip ended under it). */
  | { type: "close-pool"; fundId: string }
  /** One private message to each online user holding any of `itemIds` (M4 discoverability). */
  | { type: "nudge-holders"; itemIds: string[]; message: string }
  /** A reader-scope book was understood: apply its buff to the reader (ADR 0228). */
  | { type: "book-buff"; userId: string; shortId: string }
  /** The trip is over: take reader-scope book buffs back off these travelers. */
  | { type: "forget-books"; userIds: string[] }
  /**
   * A `give-item` outcome (ADR 0230): `qty` of `item` (a full definition id) to
   * every online traveler, or to one of them. `pick` seeds the random choice
   * (`giveItemsRecipients`), so the plugin and the simulator agree.
   */
  | {
      type: "give-items"
      item?: string
      physicalMedia?: PhysicalMediaGive
      to: "everyone" | "random"
      qty: number
      pick: string
    }
  /**
   * A `give-coin` outcome (ADR 0255): `amount` coins to every online traveler,
   * or to one of them. `pick` seeds the random choice (`giveItemsRecipients`).
   */
  | {
      type: "give-coins"
      amount: number
      to: "everyone" | "random"
      pick: string
    }
  /**
   * An `apply-effect` outcome (ADR 0247): apply a timed ambient UI effect to
   * every online traveler, or to one of them. `pick` seeds the random choice.
   */
  | {
      type: "apply-user-effect"
      effect: import("@repo/road-trip-map").UserEffectKind
      minutes: number
      stacks: number
      to: "everyone" | "random"
      pick: string
    }
  /**
   * An `enqueue` outcome (ADR 0274): resolve the pick and queue it after the CAS.
   * `addedBy` is the solver's user id, or omitted for host / plain beats.
   */
  | {
      type: "enqueue"
      at: "next" | "last"
      track: import("@repo/road-trip-map").TripTrackPick
      addedBy?: string
    }

export type TransitionContext = {
  now: number
  /** Van odometer mile at `now`, projected from the current leg. */
  mile: number
  /** Ledger `gallonsUsed` at `now`. */
  gallonsUsed: number
  /**
   * The map laid flat along the van's path (ADR 0222): active sites and events
   * at odometer miles. Everything but the flow reads this one.
   */
  map: PathMap
  /** The path `map` was laid along (forks and rejoins ahead). */
  path: LinearPath
  /** The authored map. Only `flow/` reads it (routes, layers, junction definitions). */
  source: TripMap
  /** Session `costScale`, read before the CAS; locks fund costs as they open (D15). */
  costScale: number
  /** Open polls' counts by option order, read before the CAS (the only vote I/O a transition needs). */
  tallies?: Record<string, number[]>
}

export type TransitionResult = {
  next: TripState
  log?: TripLogEvent[]
  effects?: TripEffect[]
}

export type Transition = (state: TripState, ctx: TransitionContext) => TransitionResult | null

/** Arrival handlers tolerate float drift between the solved time and the projected mile. */
export const ARRIVAL_MILE_EPSILON = 0.02

/** Automatic mode holds the van this long while it "pumps" (M2 Funds and the van). */
export const AUTOMATIC_FUND_HOLD_MS = 20_000

/** How long a fund step holds the van. Automatic is a short pump; voluntary uses the map window. */
export function fundHoldMs(
  mode: TripFund["mode"],
  map: { tuning: { funds: { windowMinutes: number } } },
): number {
  return mode === "automatic" ? AUTOMATIC_FUND_HOLD_MS : map.tuning.funds.windowMinutes * 60_000
}

/**
 * Pool title for an open fund. Live `open-fund` effects and the trip sim both
 * use this, so Game Studio's pool card matches a room.
 */
export function fundPoolTitle(
  fund: Pick<TripFund, "purpose" | "siteId" | "provider">,
  map: Pick<TripMap, "stops">,
): string {
  if (fund.purpose === "gas") {
    const site = mapSites(map).find((entry) => entry.id === fund.siteId)
    return `Gas at ${site?.name ?? "the station"}`
  }
  return `${FUND_PURPOSE_LABELS[fund.purpose]} · ${fund.provider ?? "the mechanic"}`
}

/** A fund whose levy is still recording re-checks after this long. */
export const LEVY_RETRY_MS = 3_000

/** A levy that hasn't recorded after this long is assumed dead (its process crashed). */
export const LEVY_STALE_MS = 2 * 60_000

export function findSite(map: TripMap, siteId: string): TripSite | undefined {
  return mapSites(map).find((site) => site.id === siteId)
}

/** The event behind a beat run or incident: a built-in one a host fired, or the map's own. */
export function findEvent(
  state: Pick<TripState, "incident">,
  map: Pick<TripMap, "stops">,
  eventId: string,
): TripEvent | undefined {
  const active = state.incident?.incident === eventId ? state.incident : undefined
  const own =
    active?.source === "host" ? undefined : mapEvents(map).find((event) => event.id === eventId)
  return own ?? (isIncidentPresetId(eventId) ? builtInEvent(eventId) : undefined)
}

/** The stop a beat run belongs to (ADR 0295). */
export function findStop(
  state: Pick<TripState, "incident">,
  map: TripMap,
  target: BeatRunTarget,
): TripSite | TripEvent | undefined {
  return target.kind === "site" ? findSite(map, target.id) : findEvent(state, map, target.id)
}

/**
 * Patch a site's data. Its `phase` and `vote` change only through the trip
 * flow (ADR 0222), so the patch type leaves them out.
 */
export function withSite(
  state: TripState,
  siteId: string,
  patch: Partial<Omit<SiteRuntime, "phase" | "vote">>,
): TripState {
  const current = state.sites[siteId]
  if (!current) return state
  return { ...state, sites: { ...state.sites, [siteId]: { ...current, ...patch } } }
}

export function siteShopScopeId(tripId: string, siteId: string): string {
  return `trip:${tripId}:site:${siteId}`
}

/** A site opens a shop when it lists custom offers or sells records (ADR 0222). */
export function hasSiteShop(site: TripSite): boolean {
  return siteShopRequest(site) !== null
}

/**
 * Open the site's shop, closing another scope's round first. `close` runs
 * before the arrival lines; `open` runs after the exit sign and narrative, so
 * the shop's opening message comes last.
 */
export function openShopAt(
  state: TripState,
  site: TripSite,
): { scopeId: string | undefined; close: TripEffect[]; open: TripEffect[] } {
  const scopeId = hasSiteShop(site) ? siteShopScopeId(state.tripId, site.id) : undefined
  const close: TripEffect[] =
    state.shopScopeId && state.shopScopeId !== scopeId
      ? [{ type: "close-shop", scopeId: state.shopScopeId }]
      : []
  const open: TripEffect[] = scopeId ? [{ type: "open-shop", siteId: site.id, scopeId }] : []
  return { scopeId, close, open }
}

/** " from 3 travelers" / ", 1.2% of the van's wallets" after a fund total. */
export function fundShareCopy(fund: TripFund, collected: number, payers: number): string {
  if (fund.mode === "automatic" && fund.rate !== undefined && collected > 0) {
    return `, ${formatShare(fund.rate)} of the van's wallets`
  }
  return payers > 0 ? ` from ${payers} traveler${payers === 1 ? "" : "s"}` : ""
}

export function exitTitle(site: TripSite): string {
  return `EXIT ${Math.round(site.mile)} · ${site.name.toUpperCase()}`
}

/** A site runtime's record of narratives that actually posted (ADR 0245, 0270). */
type PostedNarratives = Pick<
  SiteRuntime,
  "arrivalNarrative" | "departNarrative" | "elapsedNarrative"
>

/** Beats at a given moment whose `when` holds against `facts` (ADR 0245). */
export function matchingBeats<T extends StoryBeat>(
  beats: readonly T[] | undefined,
  at: "arrival" | "departure",
  facts: ConditionFacts,
): T[] {
  return (beats ?? []).filter((beat) => beat.at === at && conditionHolds(beat.when, facts))
}

/**
 * Elapsed beat indexes to schedule when the stop parks or event starts
 * (ADR 0245, 0261). Poll-gated beats wait until the vote closes (ADR 0252).
 * `whenAt: "now"` arms even when `when` fails at park time; `deliverBeat`
 * re-checks live keys at the minute. A beat that reads `{ solved }` arms when
 * its `when` holds now (a "not solved yet" hint) and is judged live at the
 * minute; otherwise it waits for the solve (ADR 0274).
 */
export function armedElapsedBeatIndexes(
  beats: readonly StoryBeat[] | undefined,
  facts: ConditionFacts,
): number[] {
  const armed: number[] = []
  ;(beats ?? []).forEach((beat, index) => {
    if (typeof beat.at !== "number" || beat.at <= 0) return
    if (conditionReadsChose(beat.when)) return
    if (conditionReadsSolved(beat.when)) {
      if (conditionHolds(beat.when, facts)) armed.push(index)
      return
    }
    if (beat.whenAt === "now" || conditionHolds(beat.when, facts)) armed.push(index)
  })
  return armed
}

/**
 * Elapsed beat indexes that wait for a story poll (ADR 0252), or for a
 * challenge solve because their `when` doesn't hold yet (ADR 0274).
 */
export function waitingElapsedBeatIndexes(
  beats: readonly StoryBeat[] | undefined,
  facts: ConditionFacts,
): number[] {
  const waiting: number[] = []
  ;(beats ?? []).forEach((beat, index) => {
    if (typeof beat.at !== "number" || beat.at <= 0) return
    if (conditionReadsChose(beat.when)) waiting.push(index)
    else if (conditionReadsSolved(beat.when) && !conditionHolds(beat.when, facts)) {
      waiting.push(index)
    }
  })
  return waiting
}

/** Resolve a beat's speaker from the map roster, or undefined if missing/unknown. */
export function resolveBeatSpeaker(
  beat: StoryBeat,
  characters?: readonly TripCharacter[],
): TripCharacter | undefined {
  if (!beat.speaker || !characters?.length) return undefined
  return characters.find((c) => c.id === beat.speaker)
}

/** Portrait baked onto a spoken line (ADR 0254 / 0256). */
function characterSnapshot(
  character: TripCharacter,
): NonNullable<TripStoreNarrativeLine["speaker"]> {
  return {
    name: character.name,
    ...(character.icon ? { icon: character.icon } : {}),
    ...(character.imageUrl ? { imageUrl: character.imageUrl } : {}),
  }
}

/** Format a beat's narrative as a `narrate` effect, or null if blank (ADR 0245 / 0254). */
export function beatNarrate(
  beat: StoryBeat,
  siteIcon?: string,
  characters?: readonly TripCharacter[],
): TripEffect | null {
  const body = beat.narrative?.trim()
  if (!body) return null
  const character = resolveBeatSpeaker(beat, characters)
  if (character) {
    return { type: "narrate", body, speaker: characterSnapshot(character) }
  }
  if (beat.narrativeVariant === "site" && siteIcon) {
    return { type: "narrate", body, icon: siteIcon }
  }
  const variant =
    beat.narrativeVariant && beat.narrativeVariant !== "site" ? beat.narrativeVariant : undefined
  return { type: "narrate", body, ...(variant ? { variant } : {}) }
}

/** One line per beat that has narrative, with a speaker snapshot when it resolves (ADR 0256). */
export function beatNarrativeLines(
  beats: readonly StoryBeat[],
  characters?: readonly TripCharacter[],
): TripStoreNarrativeLine[] {
  const lines: TripStoreNarrativeLine[] = []
  for (const beat of beats) {
    const text = beat.narrative?.trim()
    if (!text) continue
    const character = resolveBeatSpeaker(beat, characters)
    lines.push(character ? { text, speaker: characterSnapshot(character) } : { text })
  }
  return lines
}

/** Join narrative lines the way the recap string always has: `Name: ` on spoken lines. */
export function formatNarrativeLines(
  lines: readonly Pick<TripStoreNarrativeLine, "text" | "speaker">[],
): string | undefined {
  if (lines.length === 0) return undefined
  return lines
    .map((line) => (line.speaker ? `${line.speaker.name}: ${line.text}` : line.text))
    .join("\n\n")
}

/**
 * Lines to record when beats post. `text` is the export/recap string; `lines`
 * is what the Trip tab renders (ADR 0256). Pass `at` (epoch ms) to stamp each
 * line with the fire time for the room export (ADR 0273).
 */
export function postedNarrative(
  beats: readonly StoryBeat[],
  characters?: readonly TripCharacter[],
  at?: number,
): { text: string; lines: TripStoreNarrativeLine[] } | undefined {
  const lines = beatNarrativeLines(beats, characters).map((line) =>
    at !== undefined ? { ...line, at } : line,
  )
  const text = formatNarrativeLines(lines)
  return text ? { text, lines } : undefined
}

/**
 * Recover spoken lines from a `Name: ` recap when they were not stored (a visit
 * from before ADR 0256). Longest name wins, so "Bo" does not take "Bo Peep: …".
 */
export function narrativeLinesFromRecap(
  text: string,
  characters?: readonly TripCharacter[],
): TripStoreNarrativeLine[] {
  const roster = [...(characters ?? [])].sort((a, b) => b.name.length - a.name.length)
  return text.split(/\n\n/).flatMap((block) => {
    const body = block.trim()
    if (!body) return []
    const character = roster.find((c) => body.startsWith(`${c.name}: `))
    if (!character) return [{ text: body }]
    const spoken = body.slice(character.name.length + 2)
    if (!spoken) return [{ text: body }]
    return [{ text: spoken, speaker: characterSnapshot(character) }]
  })
}

/**
 * Lines for the Trip tab. Omit when nobody spoke — the recap string is enough.
 * A stored snapshot wins over parsing the string (ADR 0256).
 */
export function clientNarrativeLines(
  recorded: readonly TripStoreNarrativeLine[] | undefined,
  text: string | undefined,
  characters?: readonly TripCharacter[],
): TripStoreNarrativeLine[] | undefined {
  const lines =
    recorded && recorded.length > 0
      ? recorded
      : text
        ? narrativeLinesFromRecap(text, characters)
        : undefined
  if (!lines?.some((line) => line.speaker)) return undefined
  return lines.map((line) => ({
    text: line.text,
    ...(line.speaker ? { speaker: { ...line.speaker } } : {}),
    ...(line.at !== undefined ? { at: line.at } : {}),
  }))
}

/** Join non-empty narrative lines from a list of beats for recap/export. */
export function joinBeatNarratives(
  beats: readonly StoryBeat[],
  characters?: readonly TripCharacter[],
): string | undefined {
  return formatNarrativeLines(beatNarrativeLines(beats, characters))
}

/**
 * Chat prose for a stop: the arrival narrative(s) that posted, else unconditional
 * arrival beats as a fallback.
 */
export function siteNarrative(
  site: TripSite,
  runtime?: PostedNarratives,
  characters?: readonly TripCharacter[],
): string | undefined {
  if (runtime) return runtime.arrivalNarrative
  return joinBeatNarratives(
    (site.beats ?? []).filter((b) => b.at === "arrival" && !b.when),
    characters,
  )
}

/** Chat prose for leaving a stop: the departure narrative(s) that posted. */
export function siteDepartNarrative(
  site: TripSite,
  runtime?: PostedNarratives,
  characters?: readonly TripCharacter[],
): string | undefined {
  if (runtime) return runtime.departNarrative
  return joinBeatNarratives(
    (site.beats ?? []).filter((b) => b.at === "departure" && !b.when),
    characters,
  )
}

export type TripNarrativeEntry = {
  siteId: string
  name: string
  icon: string
  /** `visit` posts when the van stops; `elapsed` while parked; `depart` on leave (ADR 0226, 0270). */
  moment: "visit" | "elapsed" | "depart"
  at: number
  body: string
}

/**
 * Every narrative posted so far, oldest first. A site's visit narrative posts
 * exactly when it gets `visitedAt` (park, destination arrival, tow). Elapsed
 * beats that fired while parked follow it. Its departure narrative posts
 * exactly when it gets `leftAt`.
 */
export function tripNarrative(
  map: TripMap,
  sites: Record<
    string,
    {
      visitedAt?: number
      leftAt?: number
      arrivalNarrative?: string
      departNarrative?: string
      elapsedNarrative?: string
    }
  >,
): TripNarrativeEntry[] {
  return mapSites(map)
    .flatMap((site) => {
      const runtime = sites[site.id]
      const base = { siteId: site.id, name: site.name, icon: site.icon }
      const entries: TripNarrativeEntry[] = []
      const visit = siteNarrative(site, runtime, map.characters)
      if (runtime?.visitedAt !== undefined && visit) {
        entries.push({ ...base, moment: "visit", at: runtime.visitedAt, body: visit })
      }
      if (runtime?.visitedAt !== undefined && runtime.elapsedNarrative) {
        entries.push({
          ...base,
          moment: "elapsed",
          at: runtime.visitedAt + 1,
          body: runtime.elapsedNarrative,
        })
      }
      const depart = siteDepartNarrative(site, runtime, map.characters)
      if (runtime?.leftAt !== undefined && depart) {
        entries.push({ ...base, moment: "depart", at: runtime.leftAt, body: depart })
      }
      return entries
    })
    .sort((a, b) => a.at - b.at)
}

/** Narrate effects for a list of beats on a site. */
export function siteBeatNarrations(
  site: TripSite,
  beats: readonly StoryBeat[],
  characters?: readonly TripCharacter[],
): TripEffect[] {
  return beats
    .map((beat) => beatNarrate(beat, site.icon, characters))
    .filter((e): e is TripEffect => e !== null)
}

/**
 * Sound effects for a site or trip moment (ADR 0240). Plays even when the
 * matching narrative is blank. Several entries with the same trigger queue in
 * array order.
 */
export function narrativeSounds(
  source: { narrativeSounds?: readonly { trigger: string; url: string }[] } | undefined,
  trigger: SiteNarrativeSoundTrigger | TripNarrativeSoundTrigger,
): Extract<TripEffect, { type: "sound" }>[] {
  return (source?.narrativeSounds ?? [])
    .filter((entry) => entry.trigger === trigger)
    .map((entry) => ({ type: "sound" as const, url: entry.url }))
}

/**
 * Who a `give-items`, `give-coins`, or `apply-user-effect` effect reaches
 * (ADR 0230, 0247, 0255): every online traveler, or one picked from them by
 * the trip seed and `pick`.
 */
export function giveItemsRecipients(
  effect: { to: "everyone" | "random"; pick: string },
  online: readonly string[],
  seed: number,
): string[] {
  if (online.length === 0) return []
  if (effect.to === "everyone") return [...online]
  return [online[seededIndex(seed, effect.pick, online.length)]!]
}

/**
 * Deterministically assign physical media candidates to recipients (ADR 0246).
 * When `distinct` is false (default), every recipient gets the same picked record.
 * When `distinct` is true, recipients draw without replacement (wrapping if fewer
 * candidates than recipients).
 */
export function pickPhysicalMediaForRecipients<T>(
  candidates: readonly T[],
  recipients: readonly string[],
  seed: number,
  pick: string,
  distinct: boolean,
): T[] {
  if (candidates.length === 0 || recipients.length === 0) return []
  if (!distinct || recipients.length === 1) {
    const chosen = candidates[seededIndex(seed, `${pick}:media`, candidates.length)]!
    return recipients.map(() => chosen)
  }
  const pool = [...candidates]
  for (let i = pool.length - 1; i > 0; i--) {
    const j = seededIndex(seed, `${pick}:media:${i}`, i + 1)
    ;[pool[i], pool[j]] = [pool[j]!, pool[i]!]
  }
  return recipients.map((_, idx) => pool[idx % pool.length]!)
}

/** The road sign after a `give-items` effect ran; null when nobody got anything. */
export function giveItemsSign(
  effect: Extract<TripEffect, { type: "give-items" }>,
  item: { name: string; icon?: string },
  recipients: readonly string[],
): Extract<TripEffect, { type: "sign" }> | null {
  if (recipients.length === 0) return null
  const what = effect.qty > 1 ? `${effect.qty}× ${item.name}` : item.name
  const who = effect.to === "everyone" ? "Everyone" : (recipients[0] ?? "Someone")
  return {
    type: "sign",
    variant: "success",
    title: `${who} got ${what}`,
    body: effect.to === "everyone" ? "Check your inventory." : `It's in ${who}'s inventory.`,
    ...(item.icon ? { icon: item.icon } : {}),
  }
}

/** The road sign after a `give-coins` effect ran; null when nobody was online. */
export function giveCoinsSign(
  effect: Extract<TripEffect, { type: "give-coins" }>,
  recipients: readonly string[],
): Extract<TripEffect, { type: "sign" }> | null {
  if (recipients.length === 0) return null
  const what = `${effect.amount} coin${effect.amount === 1 ? "" : "s"}`
  const who = effect.to === "everyone" ? "Everyone" : (recipients[0] ?? "Someone")
  return {
    type: "sign",
    variant: "success",
    icon: "🪙",
    title: `${who} got ${what}`,
    body: effect.to === "everyone" ? "Check your wallets." : `It's in ${who}'s wallet.`,
  }
}

/** The road sign for an `adjust-price` effect (ADR 0262). */
export function adjustPriceSign(
  effect: Extract<TripEffect, { type: "adjust-price" }>,
): Extract<TripEffect, { type: "sign" }> {
  if (effect.percent === -100) {
    return {
      type: "sign",
      variant: "success",
      icon: "🏷️",
      title: effect.title,
      body: "Everything in the shop is free.",
    }
  }
  if (effect.percent < 0) {
    return {
      type: "sign",
      variant: "success",
      icon: "🏷️",
      title: effect.title,
      body: `${Math.abs(effect.percent)}% off everything in the shop.`,
    }
  }
  return {
    type: "sign",
    variant: "warning",
    icon: "🏷️",
    title: effect.title,
    body: `${effect.percent}% more on everything in the shop.`,
  }
}

function formatEffectMinutes(minutes: number): string {
  if (minutes < 1) return `${Math.round(minutes * 60)}s`
  const rounded = Math.round(minutes * 10) / 10
  return `${rounded} min`
}

/** The road sign after an `apply-user-effect` effect ran; null when nobody was online. */
export function userEffectSign(
  effect: Extract<TripEffect, { type: "apply-user-effect" }>,
  recipients: readonly string[],
): Extract<TripEffect, { type: "sign" }> | null {
  if (recipients.length === 0) return null
  const copy = USER_EFFECT_CATALOG[effect.effect]
  const who = effect.to === "everyone" ? "Everyone" : (recipients[0] ?? "Someone")
  const what = copy.group === "text" ? "chat messages are" : "screen is"
  return {
    type: "sign",
    variant:
      copy.intent === "positive" ? "success" : copy.intent === "negative" ? "warning" : "info",
    icon: copy.icon,
    title: `${copy.label} (${formatEffectMinutes(effect.minutes)})`,
    body: effect.to === "everyone" ? `Everyone's ${what} affected.` : `${who}'s ${what} affected.`,
  }
}

/** Chat meta for a `narrate` effect. An `icon` means the author picked the site message. */
export function narrateMessageMeta(effect: Extract<TripEffect, { type: "narrate" }>): {
  type: "site" | "prose" | "dialogue"
  icon?: string
  status?: SignVariant
  speaker?: { name: string; icon?: string; imageUrl?: string }
} {
  if (effect.speaker) {
    return { type: "dialogue", speaker: effect.speaker }
  }
  if (effect.icon) {
    return {
      type: "site",
      icon: effect.icon,
      ...(effect.variant ? { status: effect.variant } : {}),
    }
  }
  return { type: "prose", ...(effect.variant ? { status: effect.variant } : {}) }
}

export function milesLabel(miles: number): string {
  const rounded = miles < 10 ? Math.round(miles * 10) / 10 : Math.round(miles)
  return `${rounded} mi`
}

export function pct(gallons: number, tank: number): number {
  return tank > 0 ? Math.max(0, Math.round((gallons / tank) * 100)) : 0
}

export function seededIndex(seed: number, key: string, length: number): number {
  let hash = seed | 0
  for (let i = 0; i < key.length; i++) hash = (Math.imul(hash, 31) + key.charCodeAt(i)) | 0
  return Math.abs(hash) % length
}

// Lives in @repo/road-trip-map so Game Studio's estimates read like the notices players get.
export { formatShare }

/** Next site ahead of `mile` that the van will still reach (not skipped / visited). */
export function nextSiteAhead(state: TripState, map: TripMap, mile: number): TripSite | undefined {
  return sortedSites(map).find((site) => {
    const runtime = state.sites[site.id]
    if (!runtime) return false
    if (runtime.phase === "skipped" || runtime.phase === "visited" || runtime.phase === "parked") {
      return false
    }
    return site.mile > mile - ARRIVAL_MILE_EPSILON
  })
}

/**
 * Once the room pulls off at an optional site, signs and skip polls for sites
 * this close past it wait until the van leaves the stop (ADR 0225).
 */
export const PULL_OFF_HOLD_MILES = 3

/**
 * The optional stop holding `site`'s sign and poll: one the room chose to pull
 * off at (stopping or parked), with `site` within `PULL_OFF_HOLD_MILES` past it.
 */
export function pullOffHold(state: TripState, map: TripMap, site: TripSite): TripSite | undefined {
  return sortedSites(map).find((stop) => {
    if (stop.id === site.id) return false
    const phase = state.sites[stop.id]?.phase
    if (phase !== "stopping" && phase !== "parked") return false
    if (!resolveSiteSettings(map, stop).optional) return false
    return site.mile >= stop.mile && site.mile - stop.mile <= PULL_OFF_HOLD_MILES
  })
}

/** The next stop isn't named: its sign and poll arrive when it comes into sight. */
export const BACK_ON_THE_ROAD: Extract<TripEffect, { type: "sign" }> = {
  type: "sign",
  variant: "info",
  icon: "Van",
  title: "Back on the road",
}
