import type { GameStateModifier } from "./GameSession"
import type { ItemRarity } from "./ShoppingSession"
import type { LucideIconName } from "./LucideIconKey"
import type { PluginActionFormField } from "./Plugin"

/**
 * Inventory Types
 *
 * Inventory is core infrastructure (not a plugin) so that:
 * - Cross-plugin items work out of the box (e.g. Guess the Tune awards a
 *   "Speed Potion" defined by Potion Shop).
 * - Trading / marketplace flows have a single authority for ownership.
 * - The frontend can render one inventory panel regardless of source plugin.
 * - Per-session limits (`maxInventorySlots`) are enforced uniformly.
 */

// ============================================================================
// Defense items (passive, held in inventory)
// ============================================================================

/**
 * What incoming actions a defense item can intercept. `queue` uses the same
 * intent vocabulary as effects: demotion (delta &gt; 0) is `negative`, promotion
 * (delta &lt; 0) is `positive`.
 */
export type DefenseScope = "modifier" | "queue"

/**
 * Specifies what a defense item blocks. Constraints are AND-combined where
 * applicable; entire modifiers are blocked if any effect matches (when
 * per-effect filters are present). Enforced in `DefenseService` on the server.
 */
export interface DefenseTargeting {
  /** Block effects with these flag names (e.g. chat text flags). */
  flagNames?: string[]
  /** Block effects with these intents, or queue moves of this intent. */
  intents?: ("positive" | "negative" | "neutral")[]
  /** Block modifiers whose `GameStateModifier.source` is in this list. */
  sourcePlugins?: string[]
  /** Block modifiers whose `itemDefinitionId` is in this list. */
  sourceItemDefinitionIds?: string[]
  /** Block any modifier (ignore per-effect targeting). */
  blockAllModifiers?: boolean
}

export interface DefenseSpec {
  targeting: DefenseTargeting
  /** Which subsystems this item defends in. */
  scope: DefenseScope[]
  /**
   * Documented “charges” per design; consumption is implemented via stack
   * `quantity` (one block removes one from the stack).
   */
  charges?: number
}

// ============================================================================
// Item definitions
// ============================================================================

/**
 * Physical Media format token, independent of `artworkFrame` (ADR 0155).
 * Stored on `ItemDefinition.mediaFormat` so per-condition artwork can diverge later.
 */
export type PhysicalMediaFormat = "CD" | "LP" | "TAPE" | "45"

export const PHYSICAL_MEDIA_FORMATS: readonly PhysicalMediaFormat[] = [
  "CD",
  "LP",
  "TAPE",
  "45",
] as const

/** Plural, lowercase-friendly names for player-facing and authoring copy ("CDs", "cassettes"). */
export const PHYSICAL_MEDIA_FORMAT_LABELS: Record<PhysicalMediaFormat, string> = {
  CD: "CDs",
  LP: "LPs",
  TAPE: "cassettes",
  "45": "45s",
}

/** "CDs", "CDs and LPs", "CDs, LPs, and 45s"; "nothing" when empty. */
export function formatPhysicalMediaList(formats: readonly PhysicalMediaFormat[] | undefined): string {
  const labels = (formats ?? []).map((f) => PHYSICAL_MEDIA_FORMAT_LABELS[f] ?? f)
  if (labels.length === 0) return "nothing"
  if (labels.length === 1) return labels[0]!
  if (labels.length === 2) return `${labels[0]} and ${labels[1]}`
  return `${labels.slice(0, -1).join(", ")}, and ${labels[labels.length - 1]}`
}

export function isPhysicalMediaFormat(value: unknown): value is PhysicalMediaFormat {
  return typeof value === "string" && (PHYSICAL_MEDIA_FORMATS as readonly string[]).includes(value)
}

/**
 * Which derived Physical Media a shop or trip site stocks (ADR 0222). Any listed
 * format and any listed genre; a record must pass both. Empty or omitted = no limit.
 */
export type PhysicalMediaCarry = {
  formats?: PhysicalMediaFormat[]
  genres?: string[]
}

/** Metadata sources a designer can pick albums from (ADR 0224). */
export const PICKABLE_RECORD_SOURCES = ["spotify", "local"] as const
export type PickableRecordSource = (typeof PICKABLE_RECORD_SOURCES)[number]

/** Most picks one shop or site can carry. */
export const MAX_RECORD_PICKS = 24

/**
 * How many distinct records each traveler sees from a bin when `count` is
 * omitted (ADR 0267).
 */
export const DEFAULT_PHYSICAL_MEDIA_OFFER_COUNT = 3

/** Most records a per-traveler sample can draw from a bin (ADR 0267). */
export const MAX_PHYSICAL_MEDIA_OFFER_COUNT = 8

/**
 * How many records each traveler is offered from a bin (ADR 0267): a sample
 * size, or `"all"` for the whole shelf. Omitted means
 * {@link DEFAULT_PHYSICAL_MEDIA_OFFER_COUNT}.
 */
export type PhysicalMediaOfferCount =
  | number
  | "all"

/**
 * One designer-chosen album, snapshotted when picked (ADR 0224). The same shape
 * for every source: `source` is a metadata source id and `id` is the album id
 * there. A `local` pick re-resolves against the room's library by id, then by
 * artist + title, since Navidrome ids belong to one server.
 */
export type PhysicalMediaPick = {
  source: PickableRecordSource
  id: string
  title: string
  artist: string
  year?: number
  trackCount: number
  imageUrl?: string
  /** Overrides the inferred format. */
  format?: PhysicalMediaFormat
  /** Shown as the record's lore; wins over the library's album comment. */
  lore?: string
}

/**
 * What a shop or trip site's record bin holds (ADR 0224, 0267): designer picks
 * plus, when `library` is set, the derived records that carry matches
 * (`{}` = all). Optional `count` is how many distinct records each traveler
 * sees (1–8 or `"all"`); omitted draws {@link DEFAULT_PHYSICAL_MEDIA_OFFER_COUNT}.
 */
export type PhysicalMediaStock = {
  library?: PhysicalMediaCarry
  picks?: PhysicalMediaPick[]
  /** Per-traveler record draw size, or the full bin (ADR 0267). */
  count?: PhysicalMediaOfferCount
}

/** A source-tagged album, e.g. `{ sourceId: "spotify", albumId }`. */
export type RecordAlbumRef = { sourceId: string; albumId: string }

/** Most genres a derived record keeps, so a tag-spammed album can't bloat payloads. */
export const MAX_RECORD_GENRES = 8

/** Trimmed, non-empty, deduped case-insensitively (first spelling wins). */
export function normalizeGenres(values: unknown): string[] {
  if (!Array.isArray(values)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const value of values) {
    if (typeof value !== "string") continue
    const genre = value.trim()
    const key = genre.toLowerCase()
    if (!genre || seen.has(key)) continue
    seen.add(key)
    out.push(genre)
  }
  return out
}

/** `normalizeGenres` capped at `MAX_RECORD_GENRES`, for genres read off an album. */
export function normalizeRecordGenres(values: unknown): string[] {
  return normalizeGenres(values).slice(0, MAX_RECORD_GENRES)
}

type CarryCandidate = {
  mediaFormat?: PhysicalMediaFormat | null
  genres?: readonly string[] | null
}

/**
 * A predicate for one carry, built once so matching a whole library doesn't
 * rebuild the genre set per record. Items with no `mediaFormat` never match.
 */
export function physicalMediaCarryMatcher(
  carry: PhysicalMediaCarry,
): (definition: CarryCandidate) => boolean {
  const formats = carry.formats?.length ? new Set(carry.formats) : null
  const genres = carry.genres?.length
    ? new Set(carry.genres.map((g) => g.trim().toLowerCase()))
    : null
  return (definition) => {
    const format = definition.mediaFormat
    if (!format) return false
    if (formats && !formats.has(format)) return false
    if (!genres) return true
    return (definition.genres ?? []).some((g) => genres.has(g.trim().toLowerCase()))
  }
}

/** Whether a record definition belongs in a carry. Prefer `physicalMediaCarryMatcher` in loops. */
export function matchesPhysicalMediaCarry(
  definition: CarryCandidate,
  carry: PhysicalMediaCarry,
): boolean {
  return physicalMediaCarryMatcher(carry)(definition)
}

/** Session slot pools. Default (omitted / unknown) is the consumable bag. */
export type ItemSlotPool = "inventory" | "collection" | "playback"
export const ITEM_SLOT_POOLS = ["inventory", "collection", "playback"] as const

/** Default pool is the bag. Written once so the three-way widening cannot drift. */
export function resolveSlotPool(def?: { slotPool?: string | null } | null): ItemSlotPool {
  return def?.slotPool === "collection" || def?.slotPool === "playback" ? def.slotPool : "inventory"
}

/** UI headings and system-message labels, keyed by pool. */
export const SLOT_POOL_LABELS: Record<ItemSlotPool, string> = {
  inventory: "Inventory",
  collection: "Collection",
  playback: "Playback Devices",
}

/** Grammatical subject + verb for a full pool ("Inventory is full", "Playback Devices are full"). */
export function slotPoolFullClause(pool: ItemSlotPool): string {
  return `${SLOT_POOL_LABELS[pool]} ${pool === "playback" ? "are" : "is"} full`
}

/** User-facing copy when a slot pool cannot take another item. */
export function slotPoolFullMessage(pool: ItemSlotPool, detail: string): string {
  return `${slotPoolFullClause(pool)} — ${detail}`
}

/** Session defaults for the three slot pools (ADR 0160). */
export const DEFAULT_SLOT_CAPS = {
  inventory: 3,
  collection: 12,
  playback: 2,
} as const satisfies Record<ItemSlotPool, number>

/** Effective cap for a pool on a `UserInventory` / session config pair. */
export function capForPool(
  caps: Pick<UserInventory, "maxSlots" | "maxCollectionSlots" | "maxPlaybackSlots">,
  pool: ItemSlotPool,
): number {
  if (pool === "collection") return caps.maxCollectionSlots
  if (pool === "playback") return caps.maxPlaybackSlots
  return caps.maxSlots
}

/** Wear ladder for Physical Media copies (ADR 0155). Absent metadata reads as mint. */
export type MediaCondition = "mint" | "good" | "poor"

export const MEDIA_CONDITIONS: readonly MediaCondition[] = ["mint", "good", "poor"]

export const MEDIA_CONDITION_LABELS: Record<MediaCondition, string> = {
  mint: "Mint",
  good: "Good",
  poor: "Poor",
}

/** Chakra `colorPalette` tokens for condition tags (web + Game Studio). */
export const MEDIA_CONDITION_PALETTE: Record<MediaCondition, string> = {
  mint: "green",
  good: "yellow",
  poor: "red",
}

/** `InventoryItem.metadata` key for `MediaCondition`. */
export const PHYSICAL_MEDIA_CONDITION_KEY = "condition" as const

/** `InventoryItem.metadata` key: ordered punch history on a Tour Laminate (ADR 0180). */
export const TOUR_LAMINATE_PUNCHES_KEY = "tourPunches" as const
/** Monotonic punch total; survives history trimming. */
export const TOUR_LAMINATE_PUNCH_COUNT_KEY = "tourPunchCount" as const
export const TOUR_LAMINATE_PUNCH_HISTORY_LIMIT = 25

export type TourPunch = {
  key: string
  showId?: string
  sessionId?: string
  at: number
  /** Base coins awarded, pre-earnScale. */
  coins: number
  /** Room title snapshot. */
  label?: string
  /** Session-scoped id of whoever held the laminate when this punch landed. */
  holderUserId?: string
  /** Username snapshot for the punch-card row — `userId` regenerates each session. */
  holderUsername?: string
}

/** `InventoryItem.metadata` key: definitionId of the record a broken-media copy came from (ADR 0159). */
export const PHYSICAL_MEDIA_ORIGIN_KEY = "mediaOrigin" as const

/**
 * `InventoryItem.metadata` key: stripped album title for Inventory hint copy without loading the
 * origin ItemDefinition into USER_GAME_STATE (performance review — messaging).
 */
export const PHYSICAL_MEDIA_ORIGIN_TITLE_KEY = "mediaOriginTitle" as const

/** `SONG_QUEUE_FAILURE` copy when Physical Media is queued without a matching device (ADR 0160). */
export const PLAYBACK_DEVICE_MISSING_REASON = "You don't have anything to play this with."

export function isMediaCondition(value: unknown): value is MediaCondition {
  return value === "mint" || value === "good" || value === "poor"
}

/** Ladder index; higher is more worn. */
export function mediaConditionRank(condition: MediaCondition): number {
  return MEDIA_CONDITIONS.indexOf(condition)
}

/** True when wear moved down the ladder. `next === null` is conversion. */
export function isMediaConditionDegraded(
  prev: MediaCondition,
  next: MediaCondition | null,
): boolean {
  if (next == null) return true
  return mediaConditionRank(next) > mediaConditionRank(prev)
}

/** True when condition moved up the ladder (restore). Conversion grants are not inferred here. */
export function isMediaConditionImproved(prev: MediaCondition, next: MediaCondition): boolean {
  return mediaConditionRank(next) < mediaConditionRank(prev)
}

/**
 * CSS/SVG overlay token for Physical Media cover art (ADR 0099). Derived from
 * the Navidrome playlist prefix only — never inferred from display name/icon.
 * `ItemDefinition.artworkFrame` is the mint frame; clients resolve display frames
 * from `mediaFormat` + condition (ADR 0155).
 */
export type ArtworkFrame = "jewel-case" | "record-jacket" | "die-cut-jacket" | "cassette-case"

export const ARTWORK_FRAMES: readonly ArtworkFrame[] = [
  "jewel-case",
  "record-jacket",
  "die-cut-jacket",
  "cassette-case",
] as const

export function isArtworkFrame(value: string): value is ArtworkFrame {
  return parseArtworkFrame(value) != null
}

/** Normalize a wire/token value, including the retired `"j-card"` alias. */
export function parseArtworkFrame(value: string): ArtworkFrame | undefined {
  const trimmed = value.trim()
  if (trimmed === "j-card") return "cassette-case"
  if ((ARTWORK_FRAMES as readonly string[]).includes(trimmed)) return trimmed as ArtworkFrame
  return undefined
}

/**
 * One frame per format. Condition is a passthrough: the frame names the object,
 * and the client draws wear beside it (ADR 0157).
 */
export const ARTWORK_FRAME_BY_FORMAT: Record<PhysicalMediaFormat, ArtworkFrame> = {
  CD: "jewel-case",
  LP: "record-jacket",
  TAPE: "cassette-case",
  "45": "die-cut-jacket",
}

const FORMAT_BY_ARTWORK_FRAME: Record<ArtworkFrame, PhysicalMediaFormat> = {
  "jewel-case": "CD",
  "record-jacket": "LP",
  "die-cut-jacket": "45",
  "cassette-case": "TAPE",
}

/** Format's one frame. `condition` is kept in the signature (ADR 0157) and ignored. */
export function artworkFrameForFormat(
  format: PhysicalMediaFormat,
  _condition?: MediaCondition,
): ArtworkFrame {
  return ARTWORK_FRAME_BY_FORMAT[format]
}

/** Inverse of `ARTWORK_FRAME_BY_FORMAT` for records registered before `mediaFormat`. */
export function formatFromArtworkFrame(
  frame: ArtworkFrame | string | undefined,
): PhysicalMediaFormat | undefined {
  if (frame == null) return undefined
  const parsed = typeof frame === "string" ? parseArtworkFrame(frame) : frame
  if (!parsed) return undefined
  return FORMAT_BY_ARTWORK_FRAME[parsed]
}

/** True when this definition is derived Physical Media (not a library card or device). */
export function isPhysicalMediaDefinition(
  definition?: {
    mediaFormat?: ItemDefinition["mediaFormat"] | string | null
    artworkFrame?: ItemDefinition["artworkFrame"] | null
  } | null,
): boolean {
  return definition?.mediaFormat != null || definition?.artworkFrame != null
}

/** True when this definition is a reusable passworded stash container (ADR 0179). */
export function isStorageContainerDefinition(
  definition?: Pick<ItemDefinition, "storageCapacity"> | null,
): boolean {
  return (
    typeof definition?.storageCapacity === "number" &&
    Number.isFinite(definition.storageCapacity) &&
    definition.storageCapacity > 0
  )
}

/** Wear ladder read. Absent / invalid metadata is mint (ADR 0155). */
export function readItemCondition(item: Pick<InventoryItem, "metadata">): MediaCondition {
  const raw = item.metadata?.[PHYSICAL_MEDIA_CONDITION_KEY]
  return isMediaCondition(raw) ? raw : "mint"
}

/** pluginData payload Item Shops attaches on Local tracks that live on a derived record. */
export type PhysicalMediaNowPlayingFrame = {
  /** ~384px playlist cover when Navidrome has one; omitted so the client can fall back to track art. */
  imageUrl?: string
  /** ~1200px playlist cover for feature-sized display (Now Playing). */
  imageUrlLarge?: string
  artworkFrame: ArtworkFrame
  /**
   * Pre-queue copy condition snapshot (ADR 0165). Absent → mint at render.
   * Membership still supplies artworkFrame / sleeve URLs at read time.
   */
  condition?: MediaCondition
}

/** Hosted playlist-sleeve URLs from `PluginAPI.getLocalPlaylistArtwork` (ADR 0099). */
export type LocalPlaylistArtwork = {
  imageUrl?: string
  imageUrlLarge?: string
}

/** One Navidrome album from `listLibraryAlbums`, for album-catalog Physical Media (ADR 0110). */
export type LibraryAlbumRow = {
  id: string
  name: string
  artist?: string
  year?: number
  songCount?: number
  /** Subsonic coverArt key only, never a data URI. */
  coverArt?: string
  /** Navidrome userRating (1–5); drives Physical Media rarity (ADR 0111). */
  userRating?: number
  /** Navidrome album genres; absent on stale DJ Mac packs (ADR 0222). */
  genres?: string[]
}

export const PHYSICAL_MEDIA_NOW_PLAYING_FRAME_KEY = "physicalMediaFrame" as const

/** `ItemDefinition.model` must be a bare GLB filename — no directories (ADR 0199). */
export const ITEM_MODEL_FILENAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*\.glb$/

/**
 * Opt-in Game State item detail (ADR 0104). Presence shows a Details secondary
 * action; `layout` chooses the built-in detail body.
 */
export type ItemDetailViewLayout = "default" | "trackList" | "punchCard"

/** User-facing unit for `punchCard` counts. Internal storage stays punches (ADR 0180). */
export type ItemDetailCountNoun = {
  singular: string
  plural: string
}

export type ItemDetailView = {
  /** Button label; default "Details". Also used as tooltip when `iconOnly`. */
  actionLabel?: string
  /** Optional Lucide icon on the Details button (PascalCase name). */
  actionIcon?: LucideIconName
  /**
   * When `true` with `actionIcon`, render an icon-only control; tooltip uses
   * `actionLabel` (or "Details").
   */
  iconOnly?: boolean
  /**
   * `default` — name, large artwork/icon, full description.
   * `trackList` — default plus a track list keyed by `mediaKey` on the nav frame.
   * `punchCard` — default plus a punch itinerary rendered as a tour ledger (ADR 0180).
   */
  layout?: ItemDetailViewLayout
  /**
   * Count noun on punch-card tags and the detail ledger. Default is
   * `{ singular: "show", plural: "shows" }`.
   */
  countNoun?: ItemDetailCountNoun
}

/**
 * Static definition of an item kind, registered by the owning plugin during
 * `register()`. The `id` is namespaced as `<plugin-name>:<short-id>`.
 */
export interface ItemDefinition {
  /** Fully-qualified id, e.g. `"potion-shop:speed-potion"`. */
  id: string
  /** Plugin that owns the definition (and implements `onItemUsed`). */
  sourcePlugin: string
  /** Short id within the plugin (`"speed-potion"`). */
  shortId: string

  name: string
  description: string
  /**
   * Optional artist line shown under `name` (Physical Media album/playlist
   * SKUs). Omitted for items that are not records.
   */
  artist?: string
  /** Optional emoji or icon name surfaced by the UI. */
  icon?: LucideIconName
  /**
   * Artwork URL rendered instead of `icon` when present (e.g. Physical Media
   * cover art served from the room image store — ADR 0099). Row-sized (~384px).
   */
  imageUrl?: string
  /** Feature-sized (~1200px) cover for Now Playing; falls back to `imageUrl`. */
  imageUrlLarge?: string
  /**
   * GLB filename in the owning item's folder, served from the asset CDN under
   * `assets/items/<shortId>/` (ADR 0199). Rendered instead of `icon`; `imageUrl` still wins.
   */
  model?: string
  /** Longer prose shown under `description` in the Game State item detail (ADR 0199). */
  lore?: string
  /** Physical Media presentation overlay when `imageUrl` is present (ADR 0099). */
  artworkFrame?: ArtworkFrame
  /**
   * Condition-independent format token for derived Physical Media (ADR 0155).
   * Use this — not `artworkFrame` — to key format-specific behavior.
   */
  mediaFormat?: PhysicalMediaFormat
  /** Navidrome genres on a derived record; filters record bins (ADR 0222). */
  genres?: string[]
  /** The album a record plays, on whichever source it lives (ADR 0224). */
  mediaAlbum?: RecordAlbumRef
  /**
   * Formats this item can play. Holding one is required to queue a track from a
   * record whose `mediaFormat` is listed here (ADR 0160). Distinct from
   * `mediaFormat`, which says what format the item *is*.
   */
  playbackFormats?: PhysicalMediaFormat[]
  /**
   * When true on a playback device, queueing a matching Physical Media copy
   * does not degrade or convert it (ADR 0166). Omit/false keeps wear-on-queue.
   */
  gentlePlayback?: boolean
  /**
   * When set, Inventory / shop UIs show a Details action that opens the Game
   * State item detail subroute (ADR 0104).
   */
  detailView?: ItemDetailView
  /**
   * When set, this item is a reusable passworded stash container (ADR 0179).
   * Capacity is the max number of content entries (coins merge into one entry).
   */
  storageCapacity?: number

  /** When `true`, multiple acquisitions combine into a single stack. */
  stackable: boolean
  /** Cap on quantity per stack. Ignored when `stackable: false`. */
  maxStack: number
  /** Whether users can transfer this item to another user. */
  tradeable: boolean
  /** Whether the item is consumed on use. */
  consumable: boolean
  /** Optional base coin value when sold via the inventory API. */
  coinValue?: number
  /**
   * Weighted shop sampling / UX (e.g. item shops). Undefined means `"common"`.
   */
  rarity?: ItemRarity
  /**
   * Which session slot pool this item occupies. `"inventory"` (default) is the
   * consumable/tool bag; `"collection"` is durable holdings (Physical Media);
   * `"playback"` is playback devices (ADR 0160).
   */
  slotPool?: ItemSlotPool
  /**
   * When `"user"`, the inventory UI opens a target picker and sends `targetUserId`
   * with `USE_INVENTORY_ITEM`; plugins read it from `onItemUsed` `callContext`.
   * When `"queueItem"`, the inventory UI opens a queue picker and sends `targetQueueItemId`
   * (metadata track id) with `USE_INVENTORY_ITEM`.
   * When `"userInventoryItem"`, the UI picks a user, peeks their inventory
   * (`PEEK_USER_INVENTORY`), then sends `targetUserId` + `targetInventoryItemId`
   * (see ADR 0147).
   * When `"inventoryItems"`, the UI multi-selects the actor's own stacks (excluding
   * the acting container and other containers) and sends `targetInventoryItemIds`.
   * When `"mediaItem"`, the UI opens a picker over all of the user's own stacks
   * and sends `targetInventoryItemId`; the handler decides whether the target was valid.
   * When `"storedArtifact"`, the UI opens a stash picker and sends `targetArtifactId`
   * with `USE_INVENTORY_ITEM`. The server re-checks pick eligibility (60-day untouched
   * clock) at use time — client-side filtering is advisory only.
   * When `"self"` or omitted, the effect applies to the inventory owner only.
   * Authored values (message, coins, password) use `useForm` instead (ADR 0187 / 0193).
   */
  requiresTarget?:
    | "self"
    | "user"
    | "queueItem"
    | "inventoryItems"
    | "userInventoryItem"
    | "mediaItem"
    | "storedArtifact"
  /**
   * When set, the inventory UI collects these fields before use and sends them as
   * `formValues`; plugins read `callContext.formValues` in `onItemUsed`. Core validates
   * and coerces values against this schema before dispatch (ADR 0187).
   */
  useForm?: PluginActionFormField[]
  /** Inventory use button label ("Read" for books). The UI shows "Use" when omitted. */
  useLabel?: string
  /**
   * When set, holding this item passively blocks matching modifiers / queue
   * moves; one block consumes one from stack `quantity`.
   */
  defense?: DefenseSpec
}

// ============================================================================
// Item instances
// ============================================================================

export interface InventoryItem {
  /** Unique instance id (uuid-style hex). */
  itemId: string
  /** Reference to the `ItemDefinition.id`. */
  definitionId: string
  /** Plugin that defined this item (denormalised for O(1) routing). */
  sourcePlugin: string
  /** Quantity (always >= 1; 0 results in deletion). */
  quantity: number
  /** Unix epoch (ms) when the user acquired the (top of the) stack. */
  acquiredAt: number
  /** Plugin-computed sellback coins (overrides shop buyback rate). Set only on wire payloads (e.g. USER_GAME_STATE). */
  sellbackValue?: number
  /** Plugin-specific metadata (kept opaque to core). */
  metadata?: Record<string, unknown>
}

export interface UserInventory {
  userId: string
  items: InventoryItem[]
  /** Effective slot cap for this session (mirrors `GameSessionConfig.maxInventorySlots`). */
  maxSlots: number
  /** Effective collection slot cap (mirrors `GameSessionConfig.maxCollectionSlots`). */
  maxCollectionSlots: number
  /** Effective playback-device slot cap (mirrors `GameSessionConfig.maxPlaybackSlots`). */
  maxPlaybackSlots: number
}

/**
 * One stack in a `USER_INVENTORY_PEEK_RESULT` payload (ADR 0147).
 * Public catalog fields only — no raw stack `metadata` (optional derived `condition` allowed).
 */
export interface UserInventoryPeekItem {
  itemId: string
  definitionId: string
  quantity: number
  name: string
  shortId: string
  icon?: string
  imageUrl?: string
  artworkFrame?: ArtworkFrame
  rarity?: ItemRarity
  tradeable: boolean
  slotPool: ItemSlotPool
  /** Derived from stack metadata for Physical Media (not raw metadata). */
  condition?: MediaCondition
}

/** Same-socket reply for `PEEK_USER_INVENTORY`. */
export interface UserInventoryPeekResult {
  success: boolean
  message?: string
  targetUserId?: string
  items?: UserInventoryPeekItem[]
}

// ============================================================================
// Item usage
// ============================================================================

/**
 * Returned by a plugin's `onItemUsed` handler. The core inventory service
 * decrements quantity when `consumed: true`.
 */
export interface ItemUseResult {
  success: boolean
  /** When `true`, the core decrements quantity by 1 (and removes empty stacks). */
  consumed: boolean
  /** Optional toast/alert title (defaults to "Success", "Error", or auto-detected from message). */
  title?: string
  /** Optional user-facing feedback (toast / chat alert body). */
  message?: string
  /** Optional toast display time in milliseconds. Omit for the client default. */
  duration?: number
  /** Overrides the client toast variant (defaults from `success`). */
  toastType?: "success" | "warning" | "error" | "info"
}

/**
 * Payload for `RoomPlugin.onDefenseTriggered` after core has matched and
 * consumed one quantity from a passive defense stack (`modifier` or `queue`
 * scope). Optional fields depend on what the server knows about the initiator.
 */
export interface DefenseTriggeredPayload {
  roomId: string
  defenderUserId: string
  /** User who applied the modifier or queue action, when known. */
  attackerUserId?: string
  /** Item whose effect was blocked, when the modifier carried `itemDefinitionId`. */
  attackerItemDefinition?: ItemDefinition
  defenseItemDefinition: ItemDefinition
  /**
   * When a **modifier** defense blocked this application: the modifier that
   * would have been applied (no `id` / `source`). Plugins may re-apply it to
   * another user (e.g. Rubber Band) using `applyTimedModifier` with
   * `skipPassiveDefenseCheck` to avoid recursion.
   */
  blockedModifier?: Omit<GameStateModifier, "id" | "source">
}

/**
 * Optional overrides for default defense messaging. Omitted fields use core
 * defaults (`GAME_EFFECT_BLOCKED` room line, attacker-facing copy from
 * `ApplyModifierResult` / `MoveTrackResult`).
 */
export interface DefenseTriggeredResult {
  attackerMessage?: string
  roomMessage?: string
}

/**
 * Returned by a plugin's `onItemSold` handler. The plugin is responsible
 * for removing the item from inventory and crediting the user; this result
 * is purely informational.
 */
export interface ItemSellResult {
  success: boolean
  /** Optional user-facing feedback (toast / chat alert). */
  message?: string
  /** Coins refunded to the user. */
  refund?: number
}

/** Source attribution for `INVENTORY_ITEM_ACQUIRED`. */
export type InventoryAcquisitionSource =
  | "plugin"
  | "trade"
  | "gift"
  | "purchase"
  | "admin"
  | "defense_intercept"
