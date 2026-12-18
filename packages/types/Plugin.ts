import type { z } from "zod"
import type { AppContext } from "./AppContext"
import type { Room } from "./Room"
import type { RoomExportData, PluginExportAugmentation, PluginMarkdownContext } from "./RoomExport"
import type { QueueItem } from "./Queue"
import type { Reaction } from "./Reaction"
import type { User } from "./User"
import type { ReactionSubject } from "./ReactionSubject"
import type { ChatMessage } from "./ChatMessage"
import type { SystemEventHandlers, ScreenEffectTarget, ScreenEffectName } from "./SystemEventTypes"
import type { PluginComponentSchema, PluginComponentState } from "./PluginComponent"
import type {
  AddScoreOptions,
  ApplyModifierResult,
  CheckModifierDefenseResult,
  EconomyScaleState,
  EconomySnapshot,
  GameAttributeName,
  GameLeaderboardEntry,
  GameSession,
  GameSessionConfig,
  GameSessionResults,
  GameStateModifier,
  MoveTrackResult,
  PluginAttributeDefinition,
  UserGameState,
} from "./GameSession"
import type {
  DefenseTriggeredPayload,
  DefenseTriggeredResult,
  InventoryAcquisitionSource,
  InventoryItem,
  ItemDefinition,
  ItemSellResult,
  ItemUseResult,
  LibraryAlbumRow,
  LocalPlaylistArtwork,
  UserInventory,
} from "./Inventory"
import type {
  ArtifactContentInput,
  ArtifactRetrieveAttempt,
  ArtifactUpdatePatch,
  ArtifactsPluginAPI,
  StoredArtifact,
  StoredArtifactPublic,
} from "./Artifacts"
import type { PersonaDefinition, UserPersona, UserPersonaAssignment } from "./Persona"
import type { PresentedIdentityGrant, PresentedIdentityGrantInput } from "./PresentedIdentity"
import type { Emoji } from "./Emoji"
import type { MetadataSourceAccessAction } from "./MetadataSourceAccess"
import type { MetadataSourceTrack, PhysicalMediaItem } from "./MetadataSource"
import type { Poll, PollPresentation, PollResults } from "./Poll"
import type {
  CapabilityMethodArgs,
  CapabilityMethodName,
  CapabilityMethodReturn,
  CapabilityRequestResult,
  PluginCapabilities,
  PluginCapabilityName,
} from "./Capabilities"

// ============================================================================
// Plugin Configuration Schema Types
// ============================================================================

/**
 * Semantic field types for UI hints.
 * These provide hints to the frontend about how to render form fields.
 */
export type PluginFieldType =
  | "boolean" // Checkbox or toggle
  | "string" // Text input
  | "number" // Number input
  | "enum" // Radio group or select
  | "emoji" // Emoji picker
  | "duration" // Duration input (stored in ms; displayed as seconds/minutes or mm:ss)
  | "percentage" // 0-100 with % suffix
  | "color" // Color picker
  | "url" // URL input with validation
  | "string-array" // Array of strings (e.g., list of words)
  | "checkbox-group" // Multi-select: value is string[]; use `options` in field meta
  | "datetime" // Datetime picker (stored in epoch ms)
  | "object-array" // Repeatable group: value is Record<string, unknown>[]; see `itemFields`
  /**
   * Async options loaded by the host (e.g. bridge Navidrome playlists).
   * Use `remoteSource` on field meta; falls back to string input when offline.
   */
  | "remote-select"

/**
 * Condition for conditional visibility.
 *
 * Equality (default): `field` resolves to a value compared with `value`.
 * One-of (admin config forms): when `value` is an array, the field matches if its
 * resolved value is included in that array.
 * Membership: when `includes` or `notIncludes` is set, `field` must resolve to an
 * array and the resolved member path must / must not be in that array (`value` is ignored).
 *
 * Field / path prefixes:
 * - `item.*` — per-row item context
 * - `viewer.*` — current viewing user (e.g. `viewer.userId`)
 * - bare name — plugin config, then component store
 */
export interface ShowWhenCondition {
  field: string
  /** Exact match, or one-of when an array (config forms). */
  value?: unknown
  /** Path to a value that must be present in the array at `field` (e.g. `viewer.userId`) */
  includes?: string
  /** Path to a value that must be absent from the array at `field` */
  notIncludes?: string
}

/**
 * Plugin UI schema element - for text blocks and sections in the form layout
 */
export interface PluginSchemaElement {
  type: "text-block" | "heading"
  /**
   * Content to display. Can be:
   * - A string with template placeholders like {{fieldName}} (simple text)
   * - A CompositeTemplate array (text mixed with components like emoji, username, etc.)
   *
   * String format supports formatters: {{fieldName:formatter}}
   * Available formatters:
   * - duration: converts milliseconds to human-readable (e.g., "60 seconds")
   * - percentage: adds % suffix
   */
  content: string | import("./PluginComponent").CompositeTemplate
  variant?: "info" | "warning" | "example"
  /**
   * Element is only shown when condition(s) are met.
   * If an array is provided, ALL conditions must be true (AND logic).
   */
  showWhen?: ShowWhenCondition | ShowWhenCondition[]
}

/** Dynamic option lists resolved by the client at render time (not validated by core). */
export type PluginActionFormOptionsSource = "mediaBridgeVoices"

/** Viewer-derived number caps applied by the client only (not enforced by core). */
export type PluginActionFormMaxFrom = "coinBalance"

/**
 * Optional form fields collected before running a plugin action (admin UI) or
 * before using an inventory item (`ItemDefinition.useForm`, ADR 0187).
 * For `user-select`, `options` are prepended to the live room user list.
 */
export interface PluginActionFormField {
  name: string
  label: string
  type: "select" | "user-select" | "string" | "textarea" | "combobox" | "number" | "password"
  required?: boolean
  /** Static options. For `user-select`, prepended before room users. For `combobox`, datalist suggestions. */
  options?: { value: string; label: string }[]
  /**
   * Client fills `select` options from a live source (e.g. Media Bridge voices).
   * Core does not validate membership — the item/plugin handler must.
   */
  optionsSource?: PluginActionFormOptionsSource
  /** Placeholder for `string` / `textarea` / `combobox` / `number` / `password` fields. */
  placeholder?: string
  /** Optional helper text shown below the control. */
  helperText?: string
  /** Preferred rows for `textarea` (host may clamp). */
  rows?: number
  /**
   * Max character length for `string` / `textarea` / `password`.
   * Core rejects over-limit values (does not trim). Without this, a 2000-char clamp applies.
   */
  maxLength?: number
  /** Minimum value for `number` fields (inclusive). */
  min?: number
  /** Maximum value for `number` fields (inclusive). */
  max?: number
  /**
   * Client caps `number` fields using a live viewer value (e.g. coin balance).
   * Combined with `max` via `Math.min` when both are set. Core does not enforce.
   */
  maxFrom?: PluginActionFormMaxFrom
  /** When true, `number` fields must be integers. */
  integer?: boolean
  /**
   * When the action form opens, seed this field from `seedFromField` in config `values`
   * (e.g. `autoShopIntervalMs` → minutes via `seedDivide: 60000`).
   */
  seedFromField?: string
  /** Divisor applied to the seeded config value (default `1`). */
  seedDivide?: number
}

/** How a config-import action merges parsed rows onto the target field (ADR 0075). */
export type ConfigImportMode = "append" | "replace"

/**
 * Declares that an action mutates a config field from pasted input.
 * Parsing stays in the plugin (`parseConfigImportRows`); this metadata drives UI + merge.
 */
export interface PluginActionConfigImport {
  /** Config field to mutate (typically an object-array). */
  targetField: string
  /**
   * Dialog submit buttons to show. Defaults to `["append"]` when omitted.
   * Chosen mode is sent as `params.mode`.
   */
  modes?: ConfigImportMode[]
  /** `formFields` name holding the paste text. Defaults to `"rawText"`. */
  sourceParam?: string
  /**
   * Short instructions shown above the paste textarea (plugin-owned grammar).
   * When omitted, hosts show no format blurb (avoid hardcoding another plugin's paste format).
   */
  helpText?: string
  /**
   * Plural noun for Append/Replace buttons and confirm copy (e.g. "questions", "criteria").
   * Defaults to `"items"`.
   */
  itemNoun?: string
}

/**
 * Plugin action element - for action buttons in the form layout
 */
export interface PluginActionElement {
  type: "action"
  /** Unique action identifier - passed to executeAction */
  action: string
  /** Button label */
  label: string
  /** Button variant */
  variant?: "solid" | "outline" | "ghost" | "destructive"
  /** Confirmation message - if provided, shows a confirmation dialog before executing */
  confirmMessage?: string
  /** Confirmation button text */
  confirmText?: string
  /**
   * Element is only shown when condition(s) are met.
   * If an array is provided, ALL conditions must be true (AND logic).
   */
  showWhen?: ShowWhenCondition | ShowWhenCondition[]
  /** Optional fields shown before execute (admin plugin settings UI). */
  formFields?: PluginActionFormField[]
  /**
   * When set, this action imports pasted text into a config field (ADR 0075).
   * Web: `executeAction` persists. Authoring hosts: dry-run API returns the merged value.
   */
  configImport?: PluginActionConfigImport
}

/** Request body for `POST /api/plugins/:pluginName/config-import` (dry-run; no Redis write). */
export interface PluginConfigImportRequest {
  action: string
  rawText: string
  mode: ConfigImportMode
  /** Current value of `configImport.targetField` (array or undefined). */
  existingValue?: unknown
}

/** Response from config-import dry-run or a successful live import message payload. */
export interface PluginConfigImportResponse {
  success: boolean
  value?: unknown
  message?: string
  count?: number
}

/**
 * Field-specific UI metadata not captured in JSON Schema
 */
export interface PluginFieldMeta {
  type: PluginFieldType
  label: string
  description?: string
  placeholder?: string
  /** For duration: display unit (default: seconds). `mm:ss` uses a clock text input. */
  displayUnit?: "seconds" | "minutes" | "mm:ss"
  /** For duration: storage unit (default: milliseconds) */
  storageUnit?: "milliseconds" | "seconds"
  /**
   * Field is only shown when condition(s) are met.
   * If an array is provided, ALL conditions must be true (AND logic).
   */
  showWhen?: ShowWhenCondition | ShowWhenCondition[]
  /** For enum types: custom labels for each option */
  enumLabels?: Record<string, string>
  /**
   * For `checkbox-group`: value/label pairs (e.g. shop id + display name).
   * Optional `selectDefault` seeds a per-row sibling select when `optionSelect` is set.
   */
  options?: { value: string; label: string; selectDefault?: string }[]
  /**
   * For `checkbox-group`: optional per-row `<select>` that writes a sibling config field
   * (sparse `Record<optionValue, enumValue>`). Selecting `selectDefault` deletes the key.
   */
  optionSelect?: {
    field: string
    options: { value: string; label: string }[]
  }
  /** Field scope. `private` fields are server-only and never broadcast (ADR 0068). Defaults to `public`. */
  scope?: "public" | "private"
  /**
   * For `object-array`: ordered sub-fields rendered per row. Each sub-field's `meta`
   * is a full `PluginFieldMeta` (may nest further, though v1 renders scalar/string-array items).
   */
  itemFields?: { name: string; meta: PluginFieldMeta }[]
  /** For `object-array`: singular noun for the add button and row header (e.g. "Question"). */
  itemLabel?: string
  /** For `object-array`: minimum number of rows required (validation hint). */
  minItems?: number
  /** For `object-array`: maximum number of rows allowed. */
  maxItems?: number
  /**
   * For `remote-select`: host-known source id (e.g. `"bridgeLocalPlaylists"`).
   * The admin form loads options via socket / PluginAPI.
   */
  remoteSource?: string
}

/**
 * Plugin configuration schema definition.
 * Contains JSON Schema for validation and UI metadata for form generation.
 */
export interface PluginConfigSchema {
  /** JSON Schema generated from Zod via z.toJSONSchema() */
  jsonSchema: Record<string, unknown>
  /** UI layout - field order, text blocks, and action buttons */
  layout: (string | PluginSchemaElement | PluginActionElement)[]
  /** Field-specific UI hints not captured in JSON Schema */
  fieldMeta: Record<string, PluginFieldMeta>
  /**
   * Action names from `layout` to surface in room Quick Access admin panels (ADR 0074).
   * Each entry must match a `type: "action"` layout element's `action` id.
   */
  quickAccess?: string[]
  /**
   * Public scalar field names shown read-only at the top of Quick Access panels (ADR 0135).
   * Must exist in `fieldMeta`. Mutations use `quickAccess` actions, not live field edits.
   */
  quickAccessStatus?: string[]
}

/**
 * Response structure for plugin schema API endpoint
 */
export interface PluginSchemaInfo {
  name: string
  version: string
  description?: string
  defaultConfig?: Record<string, unknown>
  configSchema?: PluginConfigSchema
  componentSchema?: PluginComponentSchema
}

/** Response from `GET /api/plugins`. */
export interface PluginSchemasResponse {
  plugins: PluginSchemaInfo[]
}

/**
 * Plugin storage API - provides sandboxed Redis access
 * All keys are automatically namespaced to prevent conflicts
 */
export interface PluginStorage {
  get(key: string): Promise<string | null>
  set(key: string, value: string, ttl?: number): Promise<void>
  /**
   * Atomically set `key` to `value` only if the current value equals `expected`
   * (`null` means the key must be absent). Returns true when the write happened.
   */
  compareAndSet(key: string, expected: string | null, value: string, ttl?: number): Promise<boolean>
  inc(key: string, by?: number): Promise<number>
  dec(key: string, by?: number): Promise<number>
  del(key: string): Promise<void>
  exists(key: string): Promise<boolean>
  /** Batch get multiple keys efficiently */
  mget(keys: string[]): Promise<(string | null)[]>
  /**
   * Execute multiple Redis commands in a pipeline for optimal performance.
   * Reduces multiple round trips to a single network call.
   *
   * @example
   * const results = await storage.pipeline([
   *   { op: 'get', key: 'config' },
   *   { op: 'get', key: 'votes:track1' },
   *   { op: 'exists', key: 'skipped:track1' }
   * ])
   */
  pipeline(
    commands: Array<
      { op: "get"; key: string } | { op: "exists"; key: string } | { op: "mget"; keys: string[] }
    >,
  ): Promise<Array<string | null | boolean | (string | null)[]>>
  /** Sorted Sets */
  zadd(key: string, score: number, value: string): Promise<void>
  zrem(key: string, value: string): Promise<void>
  zrank(key: string, value: string): Promise<number | null>
  zrevrank(key: string, value: string): Promise<number | null>
  zrange(key: string, start: number, stop: number): Promise<string[]>
  zrangeWithScores(
    key: string,
    start: number,
    stop: number,
  ): Promise<{ score: number; value: string }[]>
  zrangebyscore(key: string, min: number, max: number): Promise<string[]>
  zremrangebyscore(key: string, min: number, max: number): Promise<void>
  zscore(key: string, value: string): Promise<number | null>
  zincrby(key: string, increment: number, value: string): Promise<number>

  /** Redis hash: get one field */
  hget(key: string, field: string): Promise<string | null>
  /** Redis hash: set one field */
  hset(key: string, field: string, value: string): Promise<void>
  /** Redis hash: get all fields */
  hgetall(key: string): Promise<Record<string, string>>
  /** Redis hash: set field only if it does not exist. Returns true if set. */
  hsetnx(key: string, field: string, value: string): Promise<boolean>

  // ---------- JSON helpers (ADR 0192) ------------------------------------

  /** Parse a JSON string value. Returns `{ raw, value }` (both null when key absent). */
  getJson<T>(key: string): Promise<{ raw: string | null; value: T | null }>
  /** Serialize `value` as JSON and store it. */
  setJson(key: string, value: unknown, ttl?: number): Promise<void>
  /**
   * Atomic read-modify-write with optimistic concurrency (compareAndSet retry loop).
   * `fn` receives the current parsed value (or null) and must return the next value.
   * Retries up to `options.retries` times (default 5) on CAS conflict.
   */
  updateJson<T>(key: string, fn: (prev: T | null) => T, options?: { retries?: number }): Promise<T>

  // ---------- List / capped log helpers (ADR 0192) -----------------------

  /** Read a range from a Redis list (LRANGE). */
  lrange(key: string, start: number, stop: number): Promise<string[]>
  /** LPUSH `JSON.stringify(entry)` then LTRIM to `max` elements. */
  appendCapped(key: string, entry: unknown, max: number): Promise<void>
}

/**
 * Base payload for all plugin events.
 * All plugin events automatically include roomId.
 */
export interface PluginEventPayload {
  roomId: string
  [key: string]: unknown
}

/**
 * Attribution for a queue addition performed via PluginAPI.
 * - `user`: credit the addition to a real user (e.g. user purchased a queue-skip item).
 * - `plugin`: credit the addition to the plugin itself (the default for plugin-initiated adds).
 *
 * When a plugin attribution is used, the resulting `QueueItem.addedBy` carries a
 * sentinel `userId` of `plugin:<pluginName>` and a `username` of `displayName ?? pluginName`.
 */
export type QueueItemAttribution =
  | { type: "user"; userId: string; username: string }
  | { type: "plugin"; pluginName: string; displayName?: string }

/**
 * A queue write a plugin wants the owner (`DJService`) to commit before
 * `QUEUE_CHANGED` is emitted. Follow-ups are data; plugins do not perform the write.
 */
export type QueueFollowUp = {
  type: "enqueue"
  trackId: string
  mediaSourceType?: string
  addedBy: QueueItemAttribution
  /** Always false. The proposal was already accepted (for example a held track). */
  runPluginValidation: false
}

export type QueueFollowUpResult = {
  followUp: QueueFollowUp
  success: boolean
  message?: string
}

/** Transport snapshot returned by {@link PlaybackPluginAPI.getPlayback} (ADR 0196). */
export type PluginPlaybackReadResult =
  | {
      success: true
      state: "playing" | "paused" | "stopped"
      /** Controller track id (matches `QueueItem.mediaSource.trackId` for the playing source). */
      trackId: string | null
      progressMs: number | null
      durationMs: number | null
    }
  | { success: false; message: string }

/** Slim catalog search hit returned by {@link CatalogPluginAPI.searchTracks} (ADR 0197). */
export interface PluginCatalogTrack {
  /** Metadata track id accepted by `addToTrackQueue`. */
  id: string
  title: string
  artists: string[]
  durationMs: number | null
  /** Metadata source id; pass as `mediaSourceType` when queueing. */
  source: string
}

/**
 * Playback-anchored schedule (ADR 0196). Exactly one of `afterPlaybackMs`,
 * `atProgressMs`, or `leadMs`. `trackId` (`QueueItem.mediaSource.trackId`)
 * cancels the schedule when `TRACK_CHANGED` names a different track.
 */
export type PluginScheduleAnchor = { trackId?: string } & (
  | { afterPlaybackMs: number; atProgressMs?: never; leadMs?: never }
  | { atProgressMs: number; afterPlaybackMs?: never; leadMs?: never }
  | { leadMs: number; afterPlaybackMs?: never; atProgressMs?: never }
)

/**
 * Delivered to `Plugin.handleScheduleRevised` when a playback-anchored
 * schedule pauses, resumes, moves, or is cancelled (ADR 0196).
 */
export interface PluginScheduleRevision {
  scheduleId: string
  kind: string
  /** Projected fire time (epoch ms). While paused: `now + remainingMs`. */
  fireAt: number
  paused: boolean
  remainingMs: number
  cancelled: boolean
}

/**
 * Plugin-facing polls. Requires the scoped plugin identity from the host (ADR 0152, ADR 0201).
 */
export interface PollsPluginAPI {
  /**
   * Create a core room poll authored by this plugin (ADR 0152).
   * Requires a scoped plugin identity; skips the admin gate. Still enforces
   * one-active-poll. Prefer `announce: false` for high-frequency game loops.
   */
  createPoll(params: {
    roomId: string
    userId: string
    question: string
    options: { label: string }[]
    settings?: { hideRunningTotal?: boolean }
    /** Absolute epoch ms deadline (same process clock). Prefer durationMs from clients. */
    closesAt?: number | null
    /** Relative duration from server now (ADR 0189). */
    durationMs?: number | null
    announce?: boolean
    /** Themed look for the poll card (ADR 0216). Plugin-only; admins can't set it. */
    presentation?: PollPresentation
  }): Promise<
    | { ok: true; poll: Poll }
    | { ok: false; error: { status: number; error: string; message: string } }
  >

  /**
   * Close a core room poll authored by this plugin (ADR 0152).
   */
  closePoll(params: {
    roomId: string
    userId: string
    pollId: string
    announce?: boolean
  }): Promise<
    | { ok: true; poll: Poll; results: PollResults }
    | { ok: false; error: { status: number; error: string; message: string } }
  >

  /** Active poll for the room, or null. */
  getActivePoll(roomId: string): Promise<Poll | null>

  /** User ids that have voted on a poll (no option choices). ADR 0152. */
  getPollVoterIds(roomId: string, pollId: string): Promise<string[]>

  /**
   * Full votes hash (userId → optionId) for plugin tallying after close.
   * Votes are retained after close; not broadcast to clients.
   */
  getPollVotes(roomId: string, pollId: string): Promise<Record<string, string>>

  /**
   * Tally a poll's votes into optionId → count.
   * Uses the scoped room. Optionally exclude voter user ids (e.g. the track DJ).
   */
  tallyPoll(
    pollId: string,
    options?: { excludeUserIds?: string[] },
  ): Promise<Record<string, number>>
}

/**
 * Durable plugin schedules. `BasePlugin.schedule` / `cancelSchedule` delegate here (ADR 0190, ADR 0201).
 */
export type PluginScheduleParams = {
  id: string
  kind: string
  at?: number | null
  durationMs?: number | null
  anchor?: PluginScheduleAnchor | null
  payload?: unknown
}

export type PluginScheduleResult =
  | { ok: true; fireAt: number; anchored?: boolean; paused?: boolean }
  | { ok: false; message: string }

export interface SchedulePluginAPI {
  /**
   * Schedule a durable plugin callback (ADR 0190). Survives restarts; multi-dyno safe.
   * Replaces an existing schedule with the same `id`. Requires scoped plugin identity.
   * Pass `at` (absolute epoch ms), `durationMs` (relative from server now), or a
   * playback `anchor` (ADR 0196). `anchor` requires the room id; it pauses with the
   * room and `afterPlaybackMs` falls back to wall clock (`anchored: false`) when
   * playback cannot be read.
   */
  schedule(params: PluginScheduleParams): Promise<PluginScheduleResult>

  /**
   * Schedule many durable callbacks in one Redis pipeline (ADR 0190). Same
   * replace semantics as `schedule`. Invalid entries are skipped and reported
   * in the matching result slot; valid ones share one round trip.
   */
  scheduleMany(params: readonly PluginScheduleParams[]): Promise<PluginScheduleResult[]>

  /**
   * Cancel a previously scheduled callback (ADR 0190).
   * @returns true if a schedule was removed
   */
  cancelSchedule(id: string): Promise<boolean>

  /**
   * Cancel many schedules in one Redis pipeline (ADR 0190).
   * @returns how many schedules were removed
   */
  cancelMany(ids: readonly string[]): Promise<number>

  /**
   * Look up a pending schedule for this plugin (ADR 0190). Paused anchored
   * schedules (ADR 0196) report `paused: true` with `fireAt = now + remainingMs`.
   */
  getSchedule(id: string): Promise<{
    id: string
    kind: string
    fireAt: number
    payload: unknown
    paused?: boolean
  } | null>
}

/**
 * Queue reads and writes. One interface for both; a read/write split would still be combined by every writer (ADR 0201).
 */
export interface QueuePluginAPI {
  getNowPlaying(roomId: string): Promise<QueueItem | null>
  skipTrack(roomId: string, trackId: string): Promise<void>

  /** Emit an update for a playlist track (e.g., when pluginData changes) */
  updatePlaylistTrack(roomId: string, track: QueueItem): Promise<void>
  /** Get the current queue for a room */
  getQueue(roomId: string): Promise<QueueItem[]>

  /**
   * Set the queue split anchor (ADR 0067, plugin source ADR 0153). App-controlled rooms only.
   * Requires a scoped plugin identity; skips the admin reorder gate (same trust model as `skipTrack`).
   */
  setQueueSplit(
    roomId: string,
    belowKey: string,
  ): Promise<{ success: true } | { success: false; message: string }>

  /**
   * Clear the queue split (ADR 0067, plugin source ADR 0153). App-controlled rooms only.
   * Requires a scoped plugin identity.
   */
  removeQueueSplit(roomId: string): Promise<{ success: true } | { success: false; message: string }>

  /**
   * Add a track to the room's queue.
   *
   * Works for both `app-controlled` and `spotify-controlled` rooms. When the
   * room is spotify-controlled, the track is also pushed to the Spotify queue.
   *
   * Defaults to attributing the addition to the calling plugin. Pass
   * `options.addedBy` to attribute to a specific user (e.g. the user who
   * "earned" the queue add).
   *
   * `options.runPluginValidation` defaults to `false` so plugin-initiated adds
   * are not blocked by other plugins' `validateQueueRequest` hooks.
   *
   * @param metadataTrackId - The catalog ID from the metadata source (e.g. Spotify track ID).
   */
  addToTrackQueue(
    roomId: string,
    metadataTrackId: string,
    options?: {
      addedBy?: QueueItemAttribution
      runPluginValidation?: boolean
      /** Metadata/media source that owns this track id (spotify, youtube, …). */
      mediaSourceType?: string
    },
  ): Promise<{ success: true; queuedItem: QueueItem } | { success: false; message: string }>

  /**
   * Remove a track from the room's queue.
   *
   * App-controlled rooms only. Spotify-controlled rooms will receive
   * `{ success: false, message }` because Spotify's queue API does not support
   * removing arbitrary positions.
   *
   * @param metadataTrackId - The catalog ID from the metadata source.
   */
  removeFromTrackQueue(
    roomId: string,
    metadataTrackId: string,
  ): Promise<{ success: true } | { success: false; message: string }>

  /**
   * Move a track to the top of the queue (next to play).
   *
   * App-controlled rooms only. Returns `{ success: false, message }` for
   * spotify-controlled rooms.
   */
  moveToTrackQueueTop(
    roomId: string,
    metadataTrackId: string,
  ): Promise<{ success: true } | { success: false; message: string }>

  /**
   * Move a track to the bottom of the queue.
   *
   * App-controlled rooms only. Returns `{ success: false, message }` for
   * spotify-controlled rooms.
   */
  moveToTrackQueueBottom(
    roomId: string,
    metadataTrackId: string,
  ): Promise<{ success: true } | { success: false; message: string }>

  /**
   * Move a queued track by a relative number of positions.
   *
   * Negative `delta` moves toward the front of the queue (promote); positive moves toward the back.
   * App-controlled rooms only.
   *
   * @param metadataTrackId - Catalog ID from the metadata source (`QueueItem.track.id`).
   */
  moveTrackByPosition(
    roomId: string,
    metadataTrackId: string,
    delta: number,
    /** When set (e.g. item user), included in defense / audit flows. */
    actorUserId?: string,
  ): Promise<MoveTrackResult>

  /**
   * Shuffle the queue (Fisher–Yates).
   *
   * App-controlled rooms only. Returns `{ success: false, message }` for
   * spotify-controlled rooms. Empty queues are a no-op success.
   */
  shuffleTrackQueue(
    roomId: string,
  ): Promise<{ success: true } | { success: false; message: string }>

  /**
   * Queue up to 50 tracks as one block with a single `QUEUE_CHANGED` (ADR 0198).
   * `at`: "end" (default; above the queue split when set), "next" (head of the
   * waiting queue), or an index. Placement never lands ahead of or inside another
   * plugin's pinned block. `pin: true` holds the block so admins, listeners, and
   * other plugins cannot reorder, remove, or skip through it; release it with
   * `unpinQueueBlock(roomId, blockId)`. "next", numeric `at`, and `pin` are
   * app-controlled only. Lookups that fail are reported in `skipped`.
   */
  enqueueTracks(
    roomId: string,
    tracks: { trackId: string; mediaSourceType?: string }[],
    options?: {
      at?: "next" | "end" | number
      pin?: boolean
      addedBy?: QueueItemAttribution
    },
  ): Promise<
    | {
        success: true
        queued: QueueItem[]
        skipped: { trackId: string; message: string }[]
        /** Present when `pin` was requested. */
        blockId?: string
      }
    | { success: false; message: string; skipped?: { trackId: string; message: string }[] }
  >

  /** Release a block this plugin pinned with `enqueueTracks` (ADR 0198). */
  unpinQueueBlock(
    roomId: string,
    blockId: string,
  ): Promise<{ success: true } | { success: false; message: string }>
}

/**
 * Playback volume, transport, and Media Bridge speech (ADR 0069, ADR 0196, ADR 0178, ADR 0201).
 */
export interface PlaybackPluginAPI {
  /**
   * Set playback volume on the room's active PlaybackController device (0-100).
   * Returns failure when no controller is configured or volume control is unsupported.
   */
  setPlaybackVolume(
    roomId: string,
    volumePercent: number,
  ): Promise<{ success: true } | { success: false; message: string }>

  /** Whether the room's PlaybackController supports volume control. */
  supportsVolumeControl(roomId: string): Promise<boolean>

  /**
   * Read the playback controller transport (ADR 0196). Works in any room
   * whose controller implements `getPlayback`; no admin gate.
   */
  getPlayback(roomId: string): Promise<PluginPlaybackReadResult>

  /** Pause playback (ADR 0196). App-controlled rooms only. */
  pausePlayback(roomId: string): Promise<{ success: true } | { success: false; message: string }>

  /**
   * Resume the current track (ADR 0196). App-controlled rooms only.
   * Does not advance the queue when the previous track has finished.
   */
  resumePlayback(roomId: string): Promise<{ success: true } | { success: false; message: string }>

  /**
   * Seek within the current track (ADR 0196). App-controlled rooms only.
   * Clamped to the track duration when known.
   */
  seekPlayback(
    roomId: string,
    positionMs: number,
  ): Promise<{ success: true; positionMs: number } | { success: false; message: string }>

  /**
   * List installed macOS `say` voices on the linked Media Bridge (ADR 0178).
   * Returns `{ voices: [] }` when offline / not bridge.
   */
  listMediaBridgeSayVoices(
    roomId: string,
  ): Promise<{ voices: Array<{ id: string; name: string; locale: string }> }>

  /**
   * Queue TTS on the DJ Mac via Media Bridge (ADR 0178). Does not wait for playback.
   * Returns `{ ok: false, message }` when unlinked, misconfigured, or invalid input — never throws.
   */
  speakOnMediaBridge(
    roomId: string,
    params: { text: string; voice: string },
  ): Promise<{ ok: true } | { ok: false; message: string }>
}

/**
 * Catalog search, metadata-source access, and the local library (ADR 0088, ADR 0197, ADR 0201).
 */
export interface CatalogPluginAPI {
  /**
   * List metadata sources available to the room (policy ∩ bridge CAPABILITIES).
   * Not filtered per-user — use for plugin config / grant discovery (ADR 0088).
   */
  listMetadataSources(roomId: string): Promise<{ id: string; label: string }[]>

  /**
   * Search the room catalog with the same fan-out, dedupe, and ranking users get
   * (ADR 0197). Without `userId` the room's enabled sources are searched with no
   * per-user grants; pass `userId` when searching on a listener's behalf. Result
   * `id` + `source` feed `addToTrackQueue(roomId, id, { mediaSourceType: source })`.
   * `limit` defaults to 10 (max 25).
   */
  searchTracks(params: {
    roomId: string
    query: string
    sourceId?: string
    userId?: string
    limit?: number
  }): Promise<{ success: true; tracks: PluginCatalogTrack[] } | { success: false; message: string }>

  /**
   * Whether a user may search/queue a metadata source under ADR 0088 rules
   * (enabled set, admin bypass, open/restricted, plugin grants).
   */
  canAccessMetadataSource(params: {
    roomId: string
    userId: string
    sourceId: string
    action: MetadataSourceAccessAction
  }): Promise<boolean>

  /**
   * Per-user effective metadata source ids for the given action (ADR 0088).
   * Same evaluation as server search tabs / queue fan-out.
   */
  getEffectiveMetadataSourceIds(
    roomId: string,
    userId: string,
    action: MetadataSourceAccessAction,
  ): Promise<string[]>

  /**
   * Which Navidrome playlist ids contain a Local track (Media Bridge RPC).
   * Used by inventory grant redeem logic (ADR 0098). Returns [] when offline / unknown.
   */
  checkLocalTrackPlaylistMembership(params: {
    roomId: string
    trackId: string
    playlistIds?: string[]
    albumIds?: string[]
    /** Include the track's Navidrome album id in the response (Physical Media frames). */
    includeTrackAlbumId?: boolean
    firstMatch?: boolean
  }): Promise<{ playlistIds: string[]; albumIds: string[] }>

  /**
   * Batch of {@link checkLocalTrackPlaylistMembership} (one Redis RPC when the
   * daemon supports `trackIds`; otherwise per-track fallback).
   */
  checkLocalTrackPlaylistMembershipBatch?(params: {
    roomId: string
    trackIds: readonly string[]
    playlistIds?: string[]
    albumIds?: string[]
    includeTrackAlbumId?: boolean
    firstMatch?: boolean
  }): Promise<Map<string, { playlistIds: string[]; albumIds: string[] }>>

  /**
   * Track ids on an album in one of the room's metadata sources (ADR 0224).
   * Uses the room's credentials and the browse cache. Returns [] on failure.
   */
  getAlbumTrackIds(params: { roomId: string; sourceId: string; albumId: string }): Promise<string[]>

  /**
   * List Navidrome playlists on the room's Media Bridge (admin config picker).
   * Returns [] when offline / not bridge.
   */
  listLocalPlaylists(
    roomId: string,
  ): Promise<Array<{ id: string; name: string; songCount?: number; comment?: string }>>

  /**
   * Cover artwork URLs for Navidrome playlists, keyed by playlist id. Art is
   * cached in the room image store so wire payloads carry a short URL rather
   * than a data URI (ADR 0099). Playlists without art are omitted. Each entry
   * may include a row-sized `imageUrl` (~384px) and a feature-sized
   * `imageUrlLarge` (~1200px).
   */
  getLocalPlaylistArtwork(
    roomId: string,
    playlistIds: string[],
  ): Promise<Record<string, LocalPlaylistArtwork>>

  /**
   * List Navidrome albums for album-catalog Physical Media derivation (ADR 0110).
   * Returns [] when offline / unknown RPC (old DJ Mac pack).
   */
  listLibraryAlbums(roomId: string): Promise<LibraryAlbumRow[]>

  /**
   * One Navidrome album by id, or album-search hits for a query (ADR 0224).
   * Lean rows, same shape as {@link listLibraryAlbums}. [] when offline,
   * unknown (old DJ Mac pack), or nothing matched. Does not page the library.
   */
  findLibraryAlbums(
    roomId: string,
    params: { id?: string; query?: string },
  ): Promise<LibraryAlbumRow[]>

  /**
   * Cover artwork URLs for Navidrome albums (`al-cover-…` image ids).
   */
  getLocalAlbumArtwork(
    roomId: string,
    albumIds: string[],
  ): Promise<Record<string, LocalPlaylistArtwork>>

  /**
   * Album-level comment per Navidrome album id: the same rollup as Navidrome's
   * `album.comment` (one identical comment on every track). Albums without one,
   * and old DJ Mac packs, are omitted.
   */
  getLocalAlbumComments(roomId: string, albumIds: string[]): Promise<Record<string, string>>

  /**
   * Ordered track ids for a Navidrome album (playlist-over-album de-dup).
   */
  listLocalAlbumTrackIds(roomId: string, albumId: string): Promise<string[]>

  /**
   * Drop the Media Bridge daemon's playlist membership + cover-art caches
   * so the next browse/search refetches from Navidrome.
   */
  invalidateLocalLibraryCache(roomId: string): Promise<boolean>

  /**
   * Full track list for a Navidrome playlist (Physical Media item browse).
   */
  listLocalPlaylistTracks(roomId: string, playlistId: string): Promise<MetadataSourceTrack[]>

  /**
   * Ordered playlist track ids (+ albumId) without full track mapping.
   * Used for playlist-over-album Physical Media de-dup. [] on old packs.
   */
  listLocalPlaylistTrackIds(
    roomId: string,
    playlistId: string,
  ): Promise<Array<{ id: string; albumId?: string }>>
}

/**
 * Residual plugin host: chat, presence, sound and screen effects, config, and `emit`.
 * Polls, schedules, the queue, playback, and the catalog are separate fields on
 * {@link PluginContext} (ADR 0201).
 */
export interface PluginAPI {
  getReactions(params: {
    roomId: string
    reactTo: ReactionSubject
    filterEmoji?: string
  }): Promise<Reaction[]>
  getUsers(roomId: string, params?: { status?: "listening" | "participating" }): Promise<User[]>
  /** Look up users by their IDs (includes users who have left the room) */
  getUsersByIds(userIds: string[]): Promise<User[]>
  /**
   * Whether the user is currently connected to the room. O(1) — prefer this over
   * scanning `getUsers(roomId)`, which reads every online user's record.
   */
  isUserInRoom(roomId: string, userId: string): Promise<boolean>
  /**
   * Online user ids in the room (`SMEMBERS` only). Prefer this over `getUsers`
   * when you only need ids — no user-hash reads or persona hydration.
   */
  getOnlineUserIds(roomId: string): Promise<string[]>
  /**
   * Whether the user is a room admin (creator or member of `room:{id}:admins`).
   * Plugins should use this for defense-in-depth on admin-only `executeAction` handlers.
   */
  isRoomAdmin(roomId: string, userId: string): Promise<boolean>
  sendSystemMessage(
    roomId: string,
    message: string,
    meta?: ChatMessage["meta"],
    mentions?: ChatMessage["mentions"],
  ): Promise<void>
  /**
   * Deliver a system-authored chat line to a single connected client (by user id).
   * Does not persist to chat history or emit via SystemEvents (see ADR 0046).
   */
  sendUserSystemMessage(
    roomId: string,
    userId: string,
    message: string,
    meta?: ChatMessage["meta"],
  ): Promise<void>
  /**
   * Ephemeral toast to one connected client (ADR 0148). Does not add chat lines,
   * notification-center indicators, or persistence. Private socket emit only.
   */
  sendUserToast(
    roomId: string,
    userId: string,
    toast: {
      title: string
      description?: string
      type?: "info" | "success" | "warning" | "error"
      duration?: number
      /** Stable toast id; defaults to a generated id on the client. */
      id?: string
      /** Notification `source` for ADR 0144 toast-only raises. */
      source?: string
    },
  ): Promise<void>
  /**
   * Spawn an ephemeral online user with no socket (ADR 0194).
   * Emits `USER_JOINED`. Does not add the user to room export history.
   */
  spawnEphemeralUser(roomId: string, params: { username: string; userId?: string }): Promise<User>
  /**
   * Remove an ephemeral user from the room (ADR 0194). Emits `USER_LEFT`.
   */
  despawnEphemeralUser(roomId: string, userId: string): Promise<void>
  /**
   * Send a chat message as the given user through the normal message pipeline
   * (parse → `CHAT_MESSAGE_SUBMITTED` → transforms → persist/broadcast). Skips chat-buffer delay.
   */
  sendChatMessageAsUser(roomId: string, userId: string, content: string): Promise<void>
  /** Add a reaction attributed to the given user (ADR 0194). */
  addReactionAsUser(
    roomId: string,
    userId: string,
    emoji: Emoji,
    reactTo: ReactionSubject,
  ): Promise<void>
  /** Remove a reaction attributed to the given user (ADR 0194). */
  removeReactionAsUser(
    roomId: string,
    userId: string,
    emoji: Emoji,
    reactTo: ReactionSubject,
  ): Promise<void>
  getPluginConfig(roomId: string, pluginName: string): Promise<any | null>
  setPluginConfig(roomId: string, pluginName: string, config: any): Promise<void>

  /**
   * Call a capability another plugin declares (ADR 0214). Routed by the
   * registry to the room's instance of the declaring plugin; there is no
   * direct plugin lookup. Returns `unsupported` when nothing declares it.
   */
  requestCapability<C extends PluginCapabilityName, M extends CapabilityMethodName<C>>(
    roomId: string,
    capability: C,
    method: M,
    ...args: CapabilityMethodArgs<C, M>
  ): Promise<CapabilityRequestResult<CapabilityMethodReturn<C, M>>>

  /**
   * Emit a custom plugin event.
   *
   * Events are automatically namespaced as `PLUGIN:{pluginName}:{eventName}`
   * and broadcast to all clients in the room via Socket.IO.
   *
   * Plugins that implement `contributeToUserGameState` also queue room-wide
   * `USER_GAME_STATE_INVALIDATED` (deduped per event-loop turn). Pass
   * `{ invalidatesUserState: false }` when the payload has no per-user data
   * (ADR 0154). Defaults to `true`.
   *
   * @param eventName - The event name (will be namespaced with plugin name)
   * @param data - Event payload (roomId is added automatically)
   * @param options - Optional emit flags
   *
   * @example
   * ```typescript
   * // In your plugin:
   * await this.context.api.emit("SPECIAL_WORD_DETECTED", {
   *   word: "hello",
   *   userId: message.user.userId,
   * })
   *
   * // Frontend receives: PLUGIN:my-plugin:SPECIAL_WORD_DETECTED
   * // with data: { roomId, word, userId }
   * ```
   */
  emit<T extends Record<string, unknown>>(
    eventName: string,
    data: T,
    options?: { invalidatesUserState?: boolean },
  ): Promise<void>

  /**
   * Emit a custom plugin event to one connected user (namespaced like {@link emit}).
   * Does not persist chat, does not fan out room-wide, and does not queue
   * `USER_GAME_STATE_INVALIDATED` (use for live per-user puzzle patches).
   * No-ops with a warning when the user has no connected socket.
   */
  emitToUser<T extends Record<string, unknown>>(
    userId: string,
    eventName: string,
    data: T,
  ): Promise<void>

  /**
   * Queue a sound effect to be played on clients in the room.
   *
   * Sound effects are played one at a time in order. If a sound is already
   * playing, the new sound will be added to a queue.
   *
   * When `userId` is omitted, the effect is broadcast to all clients in the
   * room. When `userId` is set, it is emitted only to that user's connected
   * socket (ADR 0072). If the user has no connected socket, the call is a no-op.
   *
   * @param params - Sound effect parameters
   * @param params.url - URL to the sound effect audio file
   * @param params.volume - Volume level (0.0 to 1.0, defaults to 1.0)
   * @param params.userId - Optional recipient; omit for room-wide playback
   * @param params.duck - When true, duck in-browser radio/live programme while
   *   this clip plays (ADR 0174). Amount is client-owned (~0.3 remaining gain).
   *
   * @example
   * ```typescript
   * await this.context.api.queueSoundEffect({
   *   url: "https://example.com/sounds/ding.mp3",
   *   volume: 0.8,
   *   duck: true,
   * })
   * // Play only for one user:
   * await this.context.api.queueSoundEffect({
   *   url: "https://example.com/sounds/ding.mp3",
   *   volume: 0.3,
   *   userId: "user-123",
   *   duck: true,
   * })
   * ```
   */
  queueSoundEffect(params: {
    url: string
    volume?: number
    userId?: string
    duck?: boolean
  }): Promise<void>

  /**
   * Queue a screen effect (CSS animation) on a UI target in the room.
   *
   * Screen effects are played one at a time in order. If an effect is already
   * playing, the new effect will be added to a queue.
   *
   * Available effects (from animate.css attention seekers):
   * bounce, flash, pulse, rubberBand, shakeX, shakeY, headShake, swing, tada, wobble, jello, heartBeat
   *
   * When `recipientUserId` is omitted, the effect is broadcast to all clients.
   * When set, it is emitted only to that user's connected socket (ADR 0073).
   * This is delivery scoping — orthogonal to `target: "user"`, which selects
   * which DOM node (user list row) to animate.
   *
   * @param params - Screen effect parameters
   * @param params.target - What to animate: 'room', 'nowPlaying', 'message', 'plugin', or 'user'
   * @param params.targetId - For 'message': timestamp or "latest". For 'plugin': componentId. For 'user': userId
   * @param params.effect - The animation effect name
   * @param params.duration - Optional custom duration in milliseconds
   * @param params.recipientUserId - Optional client delivery scope; omit for room-wide
   *
   * @example
   * ```typescript
   * // Shake the entire room
   * await this.context.api.queueScreenEffect({
   *   target: "room",
   *   effect: "shakeX",
   * })
   *
   * // Pulse the now playing section
   * await this.context.api.queueScreenEffect({
   *   target: "nowPlaying",
   *   effect: "pulse",
   * })
   *
   * // Celebrate a plugin card for one user only
   * await this.context.api.queueScreenEffect({
   *   target: "plugin",
   *   targetId: "quiz-question-card",
   *   effect: "tada",
   *   duration: 500,
   *   recipientUserId: "user-123",
   * })
   * ```
   */
  queueScreenEffect(params: {
    target: ScreenEffectTarget
    targetId?: string
    effect: ScreenEffectName
    duration?: number
    recipientUserId?: string
  }): Promise<void>

  /**
   * Badge a game-state modal tab (and the game session button) for one user
   * until they view that tab. Emits `PLUGIN_TAB_ATTENTION` to that user's
   * socket only — never broadcasts room-wide (ADR 0097).
   *
   * Pass the schema tab `id` (e.g. `"bingo-tab"`). The implementation
   * namespaces it as `${pluginName}:${tabId}` to match client tab keys.
   */
  requestGameStateTabAttention(params: { userId: string; tabId: string }): Promise<void>
}

/**
 * Lifecycle events that plugins can listen to
 *
 * This is an alias for SystemEventHandlers - plugins use the same event
 * definitions as the rest of the system.
 */
export type PluginLifecycleEvents = SystemEventHandlers

/**
 * Lifecycle event registration interface
 */
export interface PluginLifecycle {
  on<K extends keyof PluginLifecycleEvents>(event: K, handler: PluginLifecycleEvents[K]): void
  off<K extends keyof PluginLifecycleEvents>(event: K, handler: PluginLifecycleEvents[K]): void
}

// ============================================================================
// Game Session API (exposed on PluginContext.game)
// ============================================================================

/**
 * Plugin-facing game session API. All methods operate on the plugin's room.
 *
 * Read methods return `null` when no session is active. Write methods are
 * no-ops (and resolve safely) when there is no active session.
 */
export interface GameSessionPluginAPI {
  // ---------- Session lifecycle ------------------------------------------
  /** Get the currently-active session for this room (or `null`). */
  getActiveSession(): Promise<GameSession | null>
  /**
   * Start a new session, ending any active one.
   * Defaults are filled in for omitted fields (see `GameSessionService`).
   */
  startSession(config: Partial<GameSessionConfig> & { name: string }): Promise<GameSession>
  /** End the active session. Returns the final results. No-op if no session. */
  endSession(): Promise<GameSessionResults | null>

  // ---------- Attribute registration -------------------------------------
  /**
   * Declare plugin-defined attributes so they appear in UI pickers / docs.
   * Names are namespaced as `<pluginName>:<def.name>`.
   */
  registerAttributes(definitions: PluginAttributeDefinition[]): void

  // ---------- State mutations --------------------------------------------
  /**
   * Add to an attribute, applying `earnScale` then active modifiers.
   * Pass `{ intent: "exact" }` to skip earn scaling (refunds, escrow, stored coin).
   */
  addScore(
    userId: string,
    attribute: GameAttributeName,
    amount: number,
    reason?: string,
    options?: AddScoreOptions,
  ): Promise<number>
  /**
   * Add to several attributes in one read-modify-write (one persist, one
   * `GAME_STATE_CHANGED`). Same modifier/lock/`earnScale` rules as `addScore`
   * per change. Resolves to the new values in input order.
   */
  addScores(
    userId: string,
    changes: { attribute: GameAttributeName; amount: number }[],
    reason?: string,
    options?: AddScoreOptions,
  ): Promise<number[]>
  /** Set an attribute, ignoring multipliers/additives. */
  setScore(
    userId: string,
    attribute: GameAttributeName,
    value: number,
    reason?: string,
  ): Promise<number>

  /** Current session economy scales (identity 1.0 when absent / no session). */
  getEconomyScale(): Promise<EconomyScaleState>
  /**
   * Patch session `costScale` / `earnScale` (clamped). No-op when no session.
   * Emits `GAME_ECONOMY_SCALE_CHANGED`. `updatedBy` is `"plugin"`.
   */
  setEconomyScale(
    patch: { costScale?: number; earnScale?: number },
    reason?: string,
  ): Promise<EconomyScaleState | null>
  /** Participant coin balances for the active session, or `null`. */
  getEconomySnapshot(): Promise<EconomySnapshot | null>

  // ---------- Modifiers --------------------------------------------------
  /**
   * Apply a modifier to a user. On success, returns `modifierId`. Fails when
   * there is no session or a held defense item blocks the modifier.
   */
  applyModifier(
    userId: string,
    modifier: Omit<GameStateModifier, "id" | "source">,
    options?: { actorUserId?: string },
  ): Promise<ApplyModifierResult>
  /**
   * Convenience wrapper: applies a modifier with `startAt = Date.now()` and
   * `endAt = startAt + durationMs`.
   *
   * Special case for `stackBehavior: "stack"`: when the user already has an
   * active modifier of the same `name`, the new instance's `endAt` is extended
   * to `latestExistingEndAt + durationMs`. Existing stacks keep their original
   * `endAt`, so repeated applications produce a tail-off where the stack count
   * naturally drops as older instances expire.
   */
  applyTimedModifier(
    userId: string,
    durationMs: number,
    modifier: Omit<GameStateModifier, "id" | "source" | "startAt" | "endAt">,
    /** User who caused the application (e.g. item user), for defense events. */
    actorUserId?: string,
  ): Promise<ApplyModifierResult>
  /**
   * Apply an environmental/ambient timed modifier (ADR 0247), bypassing passive
   * player-attack defense checks. When `count > 1`, every instance shares the
   * same `startAt` and `endAt` so all stacks expire together without tail-off.
   */
  applyAmbientModifier(
    userId: string,
    durationMs: number,
    modifier: Omit<GameStateModifier, "id" | "source" | "startAt" | "endAt">,
    options?: { count?: number },
  ): Promise<ApplyModifierResult>
  /**
   * Run passive modifier defense without applying the modifier (ADR 0148).
   * Use for transactional item effects (e.g. steal/grant) that still need
   * Warranty / Honeypot / Rubber Band to consume and block.
   *
   * Pass `omitBlockedModifier: true` so rebound defenses block without
   * calling `reboundModifier` on a probe.
   */
  checkModifierDefense(
    userId: string,
    modifier: Omit<GameStateModifier, "id" | "source">,
    actorUserId?: string,
    options?: { omitBlockedModifier?: boolean },
  ): Promise<CheckModifierDefenseResult>
  /**
   * Re-apply a modifier (typically `DefenseTriggeredPayload.blockedModifier`)
   * to another user, **bypassing passive modifier defense**. Intended for
   * defense items that redirect an incoming effect (e.g. Rubber Band).
   *
   * `startAt` is reset to `Date.now()` and `endAt` is recomputed from the
   * modifier's original duration. `stackBehavior: "stack"` uses the same
   * tail-off logic as `applyTimedModifier`.
   */
  reboundModifier(
    userId: string,
    modifier: Omit<GameStateModifier, "id" | "source">,
    options?: { actorUserId?: string },
  ): Promise<ApplyModifierResult>
  /** Remove a modifier instance. Returns whether it was found and removed. */
  removeModifier(userId: string, modifierId: string): Promise<boolean>

  // ---------- Reads ------------------------------------------------------
  /** Get the full game state for a user (or `null`). */
  getUserState(userId: string): Promise<UserGameState | null>
  /** Render a leaderboard. Returns an empty array if the leaderboard is unknown. */
  getLeaderboard(leaderboardId: string): Promise<GameLeaderboardEntry[]>

  // ---------- Presented identity (ADR 0150) -------------------------------
  /**
   * Grant or replace a presented-identity for `userId` for `durationMs`.
   * Returns null when there is no active session.
   */
  grantPresentedIdentity(
    /** `source` defaults to this plugin's name when omitted. */
    input: Omit<PresentedIdentityGrantInput, "source"> & { source?: string },
  ): Promise<PresentedIdentityGrant | null>
  getPresentedIdentity(userId: string): Promise<PresentedIdentityGrant | null>
  clearPresentedIdentity(userId: string): Promise<boolean>
}

export type {
  ArtifactContentInput,
  ArtifactRetrieveAttempt,
  ArtifactUpdatePatch,
  ArtifactsPluginAPI,
  StoredArtifact,
  StoredArtifactPublic,
}

// ============================================================================
// Inventory API (exposed on PluginContext.inventory)
// ============================================================================

/**
 * Plugin-facing inventory API. Plugins:
 * - Register their item definitions during `register()`.
 * - Award items via `giveItem()`.
 * - Implement `onItemUsed` (on the plugin instance) to resolve item effects.
 *
 * Reads are open: any plugin may inspect any user's inventory or any
 * registered item definition (used for cross-plugin marketplaces / shops).
 */
export interface InventoryPluginAPI {
  // ---------- Registration ----------------------------------------------
  /**
   * Register one or more item definitions. The `id` and `sourcePlugin` are
   * derived from the calling plugin; pass only `shortId` and metadata.
   * Resolves after the definitions are written so a following `giveItem` can
   * look them up.
   */
  registerItemDefinitions(
    definitions: Array<Omit<ItemDefinition, "id" | "sourcePlugin">>,
  ): Promise<void>

  // ---------- Mutations -------------------------------------------------
  giveItem(
    userId: string,
    definitionId: string,
    quantity?: number,
    metadata?: Record<string, unknown>,
    source?: InventoryAcquisitionSource,
    /** Skip the inventory HGETALL when the caller already loaded this user's bags. */
    knownInventory?: UserInventory,
    /**
     * Physical Media conversion restore granted this stack; client may animate
     * the new collection row (ADR 0164).
     */
    options?: { restored?: boolean },
  ): Promise<InventoryItem | null>

  removeItem(
    userId: string,
    itemId: string,
    quantity?: number,
    options?: { degraded?: boolean },
  ): Promise<boolean>

  /**
   * Shallow-merge `patch` into an existing stack's `metadata`. Returns the
   * updated item, or `null` if `itemId` is missing.
   */
  updateItemMetadata(
    userId: string,
    itemId: string,
    patch: Record<string, unknown>,
  ): Promise<InventoryItem | null>

  transferItem(
    fromUserId: string,
    toUserId: string,
    itemId: string,
    quantity?: number,
  ): Promise<boolean>

  /**
   * Use an item. Core validates ownership, dispatches to the owning plugin's
   * `onItemUsed`, and decrements quantity if the result is `consumed`.
   */
  useItem(userId: string, itemId: string, context?: unknown): Promise<ItemUseResult>

  // ---------- Reads -----------------------------------------------------
  getInventory(userId: string): Promise<UserInventory>
  hasItem(userId: string, definitionId: string, minQuantity?: number): Promise<boolean>
  getItemDefinition(definitionId: string): Promise<ItemDefinition | null>
  /**
   * Resolve a catalog definition for a bare `shortId` or a `plugin:shortId` id.
   * Tries `id` first, then `${pluginName}:${id}` when `id` has no colon.
   */
  resolveDefinition(
    definitionId: string,
    options: { pluginName: string },
  ): Promise<ItemDefinition | null>
  /** Subset of registered definitions by id (prefer for USER_GAME_STATE). */
  getItemDefinitions?(definitionIds: readonly string[]): Promise<ItemDefinition[]>
  getAllItemDefinitions(): Promise<ItemDefinition[]>
}

// ============================================================================
// Personas API (exposed on PluginContext.personas)
// ============================================================================

/** Plugin-facing personas API. Operates on the plugin's room. */
export interface PersonasPluginAPI {
  /** Register persona definitions owned by this plugin (ids are auto-prefixed). */
  registerPersonas(
    definitions: (Omit<PersonaDefinition, "source" | "id"> & { id: string })[],
  ): Promise<void>
  /** Remove this plugin's persona definitions and strip active assignments. */
  unregisterPersonas(): Promise<void>
  /** All persona definitions in the room (platform + plugins). */
  getRoomPersonas(): Promise<PersonaDefinition[]>
  /** Assign a persona defined by this plugin (`id` is the short id, not prefixed). */
  assign(userId: string, personaId: string, assignedBy?: string): Promise<void>
  /** Remove a persona defined by this plugin from a user. */
  remove(userId: string, personaId: string): Promise<void>
  /** All persona assignments on a user (any source). */
  getUserPersonas(userId: string): Promise<UserPersonaAssignment[]>
  /** Hydrated personas for display (label, icon). */
  getUserPersonasHydrated(userId: string): Promise<UserPersona[]>
  /** User ids currently holding a persona (full persona id, including plugin prefix). */
  getUsersWithPersona(personaId: string): Promise<string[]>
}

/**
 * Context provided to each plugin instance
 */
export interface PluginContext {
  roomId: string
  api: PluginAPI
  storage: PluginStorage
  lifecycle: PluginLifecycle
  /** Game session API (cross-plugin attributes, modifiers, leaderboards). */
  game: GameSessionPluginAPI
  /** Inventory API (cross-plugin item storage / trading / usage). */
  inventory: InventoryPluginAPI
  /** Global artifact storage (cross-room, survives sessions). */
  artifacts: ArtifactsPluginAPI
  /** Room personas (identity labels; register/assign plugin-owned personas). */
  personas: PersonasPluginAPI
  /** Core room polls authored by this plugin (ADR 0152, ADR 0201). */
  polls: PollsPluginAPI
  /** Durable schedules for this plugin (ADR 0190, ADR 0201). */
  schedule: SchedulePluginAPI
  /** Queue reads and writes for this plugin (ADR 0201). */
  queue: QueuePluginAPI
  /** Playback volume, transport, and Media Bridge speech (ADR 0201). */
  playback: PlaybackPluginAPI
  /** Catalog search and the local library (ADR 0201). */
  catalog: CatalogPluginAPI
  getRoom: () => Promise<Room | null>
  appContext: AppContext
}

/**
 * Style hints that plugins can provide to modify UI elements
 */
export type PluginCssProperties = Record<string, string | number>

export interface PluginStyleHints {
  /** Styles for the track title (camelCase CSS properties) */
  title?: PluginCssProperties
  /** Styles for subtitles or secondary text (camelCase CSS properties) */
  subtitle?: PluginCssProperties
  /** Badge configuration */
  badge?: {
    variant?: "success" | "warning" | "error" | "info"
    label?: string
  }
}

/**
 * Now-playing UI slots plugins may annotate via {@link PluginAugmentationData.elementProps}.
 */
export type PluginElementKey = "title" | "artist" | "album" | "artwork"

/**
 * Roles that may bypass {@link PluginElementProps.obscured} in the web client.
 * Advisory only — not an authorization boundary (see ADR 0039).
 */
export type PluginObscureBypassRole = "admin" | "dj" | "creator" | "owner"

/**
 * Text/metadata slots (excludes artwork).
 */
export type PluginTextElementKey = Exclude<PluginElementKey, "artwork">

export interface PluginElementProps {
  obscured?: boolean
  /**
   * Roles for which this element should not be obscured even when `obscured` is true.
   * The UI resolves this against the current viewer's roles.
   */
  obscureBypassRoles?: PluginObscureBypassRole[]
  /**
   * When a slot is no longer obscured, optional attribution (e.g. Guess the Tune: who matched in chat, or admin reveal).
   */
  revealedBy?: {
    userId: string
    username: string
    at: number
    source?: "chat" | "admin"
  } | null
  placeholder?: string
}

/**
 * Per-user reveal overrides broadcast in {@link PluginAugmentationData.userReveals}.
 * Clients consult only the current viewer's row (see ADR 0062).
 */
export type PluginUserReveals = Record<
  string,
  Partial<Record<PluginTextElementKey, NonNullable<PluginElementProps["revealedBy"]>>>
>

/**
 * Plugin data returned from augmentation methods.
 * Can include style hints and any plugin-specific metadata.
 */
export interface PluginAugmentationData {
  /** Optional style modifications for UI elements */
  styles?: PluginStyleHints
  /**
   * Declarative hints for Now Playing slots (obscured, bypass roles, etc.).
   * Merged per-plugin under `QueueItem.pluginData[pluginName]`.
   */
  elementProps?: Partial<Record<PluginElementKey, PluginElementProps>>
  /**
   * Per-user reveal overrides for inclusive participation modes (ADR 0062).
   * Broadcast to all clients; each viewer applies only their own row in the UI.
   */
  userReveals?: PluginUserReveals
  /** Any other plugin-specific data */
  [key: string]: any
}

// ============================================================================
// Queue Validation Types
// ============================================================================

/**
 * Parameters passed to queue validation hooks
 */
export interface QueueValidationParams {
  roomId: string
  userId: string
  username: string
  trackId: string
  /** Metadata source that owns the track id (spotify, youtube, local, …). */
  mediaSourceType?: string
}

/**
 * Result of a queue validation check.
 * - `allowed: true` — proceed with enqueue
 * - `allowed: false` — block with a user-facing reason
 * - `deferred: true` — accept the selection but do not enqueue yet (e.g. hold until turn)
 */
export type QueueValidationResult =
  | { allowed: true; pluginData?: Record<string, unknown> }
  | { allowed: false; reason: string }
  | { deferred: true; message: string }

/** True for validateQueueRequest deferrals and queueSongAs `{ success, deferred: true }` results. */
export function isDeferredQueueRequest(
  result: QueueValidationResult | { deferred?: boolean; message?: string },
): result is { deferred: true; message: string } {
  return "deferred" in result && result.deferred === true
}

/**
 * Parameters for the beforePlayQueuedTrack plugin hook.
 * Invoked immediately before app-controlled playTrack(uri) calls.
 */
export interface BeforePlayQueuedTrackParams {
  roomId: string
  item: QueueItem
  reason: "auto-advance" | "manual" | "plugin-skip"
}

/**
 * Sentinel returned from {@link Plugin.transformChatMessage} to skip persistence and broadcast.
 * System messages may still be sent separately by the plugin.
 *
 * @see [ADR 0062](../docs/adrs/0062-participation-mode-pvp-vs-pvg.md)
 */
export interface ChatMessageTransformDrop {
  drop: true
  reason?: string
}

/** Return value from {@link Plugin.transformChatMessage}. */
export type ChatMessageTransformResult = ChatMessage | null | ChatMessageTransformDrop

export function isChatMessageTransformDrop(
  result: ChatMessageTransformResult | undefined,
): result is ChatMessageTransformDrop {
  return (
    result != null &&
    typeof result === "object" &&
    "drop" in result &&
    (result as ChatMessageTransformDrop).drop === true
  )
}

/**
 * Helper to create an "allowed" queue validation response.
 * Use this when the queue request should proceed.
 *
 * @param pluginData - Optional plugin-namespaced payload to persist on the QueueItem
 *   (e.g. Physical Media pre-queue condition snapshot — ADR 0165).
 *
 * @example
 * if (!config.enabled) return allowQueueRequest()
 */
export const allowQueueRequest = (pluginData?: Record<string, unknown>): QueueValidationResult =>
  pluginData && Object.keys(pluginData).length > 0
    ? { allowed: true, pluginData }
    : { allowed: true }

/**
 * Helper to create a "rejected" queue validation response.
 * Use this to block a queue request with a user-facing message.
 *
 * @param reason - Message explaining why the request was rejected (shown to user)
 *
 * @example
 * return rejectQueueRequest("Please wait for another DJ to add a song")
 */
export const rejectQueueRequest = (reason: string): QueueValidationResult => ({
  allowed: false,
  reason,
})

/**
 * Helper to defer a queue request: the client gets a success-style confirmation,
 * but the track is not added to the room queue (plugin holds it until later).
 */
export const deferQueueRequest = (message: string): QueueValidationResult => ({
  deferred: true,
  message,
})

/**
 * Caller identity for admin-triggered plugin actions (e.g. config UI action buttons).
 * Populated server-side from the admin Socket.IO connection; not sent from the client payload.
 */
export interface PluginActionInitiator {
  userId: string
  username?: string
}

export interface PluginActionResult {
  success: boolean
  message?: string
  /** Config fields the action wrote, so an open admin form can sync (ADR 0068 private fields are not broadcast). */
  configPatch?: Record<string, unknown>
  /**
   * Socket-only payload for the requesting client (e.g. road-trip `hostBoard`
   * roster, ADR 0257). Never broadcast room-wide.
   */
  data?: unknown
  /** Echo of the action that produced this result (set by the admin controller). */
  action?: string
  /** Echo of the plugin that produced this result (set by the admin controller). */
  pluginName?: string
}

/**
 * Base plugin interface
 */
export interface Plugin {
  name: string
  version: string
  description?: string

  /**
   * Zod schema for config validation.
   * Used to generate JSON Schema for the frontend.
   */
  configSchema?: z.ZodType<any>

  /**
   * Default configuration values.
   * Merged with stored config when getConfig() is called.
   */
  defaultConfig?: Record<string, unknown>

  /**
   * Get the UI schema for form generation.
   * Returns JSON Schema + layout + field metadata.
   */
  getConfigSchema?(): PluginConfigSchema

  /**
   * Get the merged default config (defaults + factory overrides).
   */
  getDefaultConfig?(): Record<string, unknown> | undefined

  /**
   * Get the UI component schema for this plugin.
   * Defines declarative components that the frontend can render.
   */
  getComponentSchema?(): PluginComponentSchema

  /**
   * Get the current component state for hydration.
   * Called when a user joins a room to populate component stores.
   */
  getComponentState?(): Promise<PluginComponentState>

  /**
   * Capabilities this plugin offers to other plugins (ADR 0214). Declared on
   * the instance; the registry indexes providers by key at registration and
   * routes `api.requestCapability` calls to the room's instance.
   */
  capabilities?: PluginCapabilities

  /**
   * Deliver durable schedules even when room config has `enabled: false`.
   * For plugins whose runtime mode is independent of the flag (road-trip's
   * loaded map, ADR 0213). Read once from the factory instance.
   */
  schedulesIgnoreEnabled?: boolean

  register(context: PluginContext): Promise<void>
  cleanup(): Promise<void>

  /**
   * Execute a durable scheduled callback (ADR 0190).
   * Registered via BasePlugin.onScheduled(kind, handler).
   */
  handleScheduled?(kind: string, payload: unknown, scheduleId: string): Promise<void>

  /**
   * Observe a playback-anchored schedule pausing, resuming, moving, or being
   * cancelled (ADR 0196). Registered via BasePlugin.onScheduleRevised(handler).
   */
  handleScheduleRevised?(revision: PluginScheduleRevision): Promise<void>

  /**
   * Execute a plugin action.
   * Actions are triggered from the admin config UI via action buttons.
   *
   * @param action - The action identifier from PluginActionElement
   * @param initiator - Present when the action was triggered from the admin plugin config UI
   * @param params - When the action defines `formFields`, collected field values from the admin UI
   * @returns Result with success status and optional message
   *
   * @example
   * async executeAction(action: string, initiator?: PluginActionInitiator, params?: Record<string, unknown>): Promise<{ success: boolean; message?: string }> {
   *   if (action === 'resetLeaderboards') {
   *     await this.clearAllLeaderboards()
   *     return { success: true, message: 'Leaderboards reset successfully' }
   *   }
   *   return { success: false, message: 'Unknown action' }
   * }
   */
  executeAction?(
    action: string,
    initiator?: PluginActionInitiator,
    params?: Record<string, unknown>,
  ): Promise<PluginActionResult>

  /**
   * Dry-run parse + merge for a `configImport` action (ADR 0075). No Redis write.
   * Used by `POST /api/plugins/:pluginName/config-import`.
   */
  applyConfigImport?(input: {
    action: string
    rawText: string
    mode: string
    existingValue?: unknown
  }): PluginConfigImportResponse

  /**
   * Validate a queue request before it is processed.
   * Called by DJService before adding a track to the queue.
   *
   * This is a pre-processing hook that allows plugins to block queue operations.
   * All plugins with this method are called; the first rejection wins.
   *
   * IMPORTANT: This method should be fast (<500ms). If it times out or throws,
   * the system will default to allowing the request (fail-open semantics).
   *
   * @param params - Queue request parameters
   * @returns Validation result - either allowed or rejected with reason
   *
   * @example
   * async validateQueueRequest(params: QueueValidationParams): Promise<QueueValidationResult> {
   *   const config = await this.getConfig()
   *   if (!config?.enabled) return allowQueueRequest()
   *
   *   const lastQueueTime = await this.storage.get(`lastQueue:${params.userId}`)
   *   if (lastQueueTime && Date.now() - Number(lastQueueTime) < config.cooldownMs) {
   *     return rejectQueueRequest('Please wait before queuing another song')
   *   }
   *   return allowQueueRequest()
   * }
   */
  validateQueueRequest?(params: QueueValidationParams): Promise<QueueValidationResult>

  /**
   * Propose queue writes for the owner to commit before it emits `QUEUE_CHANGED`.
   * Called after the primary write and before the broadcast. Default is an empty list.
   * Do not call `addToTrackQueue` here or from a system-event handler.
   */
  collectQueueFollowUps?(roomId: string): Promise<QueueFollowUp[]>

  /**
   * Result of a follow-up the owner applied. Success means the track is in Redis.
   * Plugins clear holds and advance turns here, before `QUEUE_CHANGED` is emitted.
   */
  onQueueFollowUpResult?(result: QueueFollowUpResult): Promise<void>

  /**
   * Grant a user access to a restricted metadata source (ADR 0088).
   * Called when evaluating search/queue access for bridge rooms.
   * Any plugin returning `"grant"` wins; errors/timeouts count as `"abstain"` (fail-closed).
   * Queue checks pass `trackId`, so a grant can cover one album (ADR 0224).
   */
  grantMetadataSourceAccess?(params: {
    roomId: string
    userId: string
    sourceId: string
    action: "search" | "queue"
    trackId?: string
  }): Promise<"grant" | "abstain">

  /**
   * Optional catalog filter for restricted Local library search/browse (ADR 0098 / 0109).
   * Inventory grants may unlock the full library or a union of Navidrome playlist / album ids.
   * Aggregation: any `unrestricted` wins; else union of shelves; all abstain → no plugin filter.
   */
  resolveLocalLibraryCatalogFilter?(params: {
    roomId: string
    userId: string
  }): Promise<
    | { mode: "unrestricted" }
    | { mode: "playlists"; playlistIds: string[]; albumIds: string[] }
    | "abstain"
  >

  /**
   * Physical Media items the user currently holds (ADR 0099).
   * `mediaKey` is an inventory shortId — never a Navidrome playlist id.
   */
  listPhysicalMediaItems?(params: { roomId: string; userId: string }): Promise<PhysicalMediaItem[]>

  /**
   * Resolve a held `mediaKey` to a Navidrome playlist or album source for BROWSE_MEDIA_ITEM.
   * Returns null if the caller does not hold that item.
   */
  resolvePhysicalMediaItem?(params: {
    roomId: string
    userId: string
    mediaKey: string
  }): Promise<import("./MetadataSource").ResolvedPhysicalMediaItem | null>

  /**
   * Resolve a `mediaKey` for track preview listing/generation when the caller
   * holds the item or it is on their current shopping-instance offers (ADR 0103).
   */
  resolvePreviewableMediaItem?(params: {
    roomId: string
    userId: string
    mediaKey: string
  }): Promise<import("./MetadataSource").ResolvedPhysicalMediaItem | null>

  /**
   * Called immediately before app-controlled playTrack(uri) in core play paths.
   * Plugins may perform side effects (e.g. set volume) before playback starts.
   * Fail-open on errors/timeouts (like validateQueueRequest).
   */
  beforePlayQueuedTrack?(params: BeforePlayQueuedTrackParams): Promise<void>

  /**
   * Clear a deferred / held queue pick (ADR 0101). Return `{ cancelled: true }`
   * only when this plugin owned a hold matching `trackId`.
   */
  cancelHeldQueue?(params: {
    roomId: string
    userId: string
    trackId: string
  }): Promise<{ cancelled: boolean }>

  /**
   * After a successful app-controlled `REMOVE_FROM_QUEUE` (ADR 0101).
   * Fail-open on errors/timeouts (like `validateQueueRequest`).
   */
  onQueueItemRemoved?(params: {
    roomId: string
    item: QueueItem
    remainingQueue: QueueItem[]
  }): Promise<void>

  /**
   * Transform a chat message before it is persisted and broadcast.
   * Called sequentially for each enabled plugin in the room; each sees the
   * previous plugin's result. Return `null` or `undefined` to leave the message
   * unchanged. Return `{ drop: true }` to skip persistence and broadcast
   * (system messages may still be sent separately). Fail-open on errors/timeouts
   * (like `validateQueueRequest`).
   *
   * @param roomId - Room id
   * @param message - The fully parsed message (after mentions / Mustache)
   */
  transformChatMessage?(roomId: string, message: ChatMessage): Promise<ChatMessageTransformResult>

  /**
   * Optional method to augment playlist items with plugin-specific metadata.
   * Called at read-time when fetching playlists.
   *
   * @param items - Array of playlist items to augment
   * @returns Array of augmentation data objects, one per item (in same order)
   *
   * @example
   * // Returns [{ skipped: true }, {}, { skipped: true }] for items where 1st and 3rd were skipped
   * async augmentPlaylistBatch(items: QueueItem[]): Promise<PluginAugmentationData[]> {
   *   const trackIds = items.map(item => item.mediaSource.trackId)
   *   const skipData = await this.storage.mget(trackIds.map(id => `skipped:${id}`))
   *   return skipData.map(data => data ? { skipped: true } : {})
   * }
   */
  augmentPlaylistBatch?(items: QueueItem[]): Promise<PluginAugmentationData[]>

  /**
   * Optional method to augment queued tracks with plugin-specific metadata.
   * Called at read-time for INIT / QUEUE_CHANGED wire payloads (not persisted).
   *
   * @param items - Array of queue items to augment
   * @returns Array of augmentation data objects, one per item (in same order)
   */
  augmentQueueBatch?(items: QueueItem[]): Promise<PluginAugmentationData[]>

  /**
   * Augment the now playing track with plugin-specific data and style hints.
   * Called when now playing data is fetched.
   *
   * @param item - The currently playing track
   * @returns Augmentation data including optional style hints
   *
   * @example
   * async augmentNowPlaying(item: QueueItem): Promise<PluginAugmentationData> {
   *   const skipData = await this.storage.get(`skipped:${item.mediaSource.trackId}`)
   *   if (skipData) {
   *     return {
   *       skipped: true,
   *       skipData: JSON.parse(skipData),
   *       styles: { title: { textDecoration: 'line-through', opacity: 0.7 } }
   *     }
   *   }
   *   return {}
   * }
   */
  augmentNowPlaying?(item: QueueItem): Promise<PluginAugmentationData>

  // ============================================================================
  // Room Export Methods
  // ============================================================================

  /**
   * Add additional data to room export.
   * Called once per export to add top-level plugin data and/or markdown sections.
   *
   * @param exportData - The complete room export data
   * @returns Object with optional data (added to pluginExports) and markdownSections
   *
   * @example
   * async augmentRoomExport(exportData: RoomExportData): Promise<PluginExportAugmentation> {
   *   const skippedCount = exportData.playlist.filter(
   *     item => item.pluginData?.['playlist-democracy']?.skipped
   *   ).length
   *   return {
   *     data: { totalSkipped: skippedCount },
   *     markdownSections: [`<h2 id="playlist-democracy">Playlist Democracy</h2>\n\n${skippedCount} tracks were skipped by vote.`]
   *   }
   * }
   */
  augmentRoomExport?(exportData: RoomExportData): Promise<PluginExportAugmentation>

  /**
   * Format plugin's augmented data as markdown for individual items.
   * Called for each item that has this plugin's data in pluginData.
   *
   * @param pluginData - The plugin's data from item.pluginData[pluginName]
   * @param context - What type of item (playlist track, chat message, etc.)
   * @returns Markdown string to include, or null to skip
   *
   * @example
   * formatPluginDataMarkdown(pluginData: any, context: PluginMarkdownContext): string | null {
   *   if (context.type === 'playlist' && pluginData.skipped) {
   *     const { voteCount, requiredCount } = pluginData.skipData
   *     return `⏭️ Skipped (${voteCount}/${requiredCount} votes)`
   *   }
   *   return null
   * }
   */
  formatPluginDataMarkdown?(pluginData: unknown, context: PluginMarkdownContext): string | null

  /**
   * Called by `InventoryService` when a user uses an item whose
   * `definition.sourcePlugin` matches this plugin. Plugins implement effects
   * (e.g. apply a modifier, award score, send a message) and return whether
   * the item should be consumed.
   *
   * @example
   * async onItemUsed(userId, item, definition) {
   *   if (definition.shortId === "speed-potion") {
   *     const result = await this.context.game.applyModifier(userId, {
   *       name: "speed_boost",
   *       effects: [{ type: "multiplier", target: "score", value: 2 }],
   *       startAt: Date.now(),
   *       endAt: Date.now() + 60_000,
   *       stackBehavior: "extend",
   *     })
   *     if (!result.ok) {
   *       if (result.reason === "defense_blocked") {
   *         return { success: false, consumed: false, message: `Blocked by ${result.blockingItemName}` }
   *       }
   *       return { success: false, consumed: false, message: "No active session." }
   *     }
   *     return { success: true, consumed: true, message: "Speed boost!" }
   *   }
   *   return { success: false, consumed: false, message: "Unknown item" }
   * }
   */
  onItemUsed?(
    userId: string,
    item: InventoryItem,
    definition: ItemDefinition,
    context?: unknown,
  ): Promise<ItemUseResult>

  /**
   * Optional handler after core matched and **consumed** one quantity from a
   * passive defense item (`modifier` or `queue` scope). Use for side effects
   * (e.g. award a copy to the defender) and/or optional message overrides.
   * Return `null` to keep default messaging; return `{ attackerMessage?, roomMessage? }`
   * to override attacker-facing or room system copy. If the handler throws,
   * core still keeps the defense consumed and falls back to defaults.
   */
  onDefenseTriggered?(payload: DefenseTriggeredPayload): Promise<DefenseTriggeredResult | null>

  /**
   * Optional handler invoked when a user sells an inventory item back to the
   * owning plugin (typically a shop). Plugins handle the sale themselves --
   * remove the item, credit the user with coins, restock if applicable --
   * and return the refund amount for client feedback.
   *
   * Plugins that don't sell items can omit this; the inventory controller
   * surfaces a "this item can't be sold" message in that case.
   *
   * @example
   * async onItemSold(userId, item, definition) {
   *   return this.shop.sell({ userId }, item.itemId)
   * }
   */
  onItemSold?(
    userId: string,
    item: InventoryItem,
    definition: ItemDefinition,
    context?: unknown,
  ): Promise<ItemSellResult>

  /**
   * Optional: compute per-stack sellback coin amounts for inventory payloads
   * (e.g. USER_GAME_STATE). Merge maps from all plugins by `itemId`.
   */
  getSellbackValues?(
    items: InventoryItem[],
    definitionById: Map<string, ItemDefinition>,
  ): Promise<Record<string, number>>

  /**
   * Extra `ItemDefinition.id` values to include on this user's `USER_GAME_STATE`
   * beyond inventory + modifiers (e.g. open shop offer rows that need `detailView`).
   * Optional — omit when the wire bag already carries display fields.
   *
   * @see ADR 0097
   */
  referencedItemDefinitionIdsForUser?(userId: string): Promise<string[] | null | undefined>

  /**
   * Optional: contribute private per-user data to `GET_MY_GAME_STATE` /
   * `USER_GAME_STATE`. Return a bag merged under `pluginUserState[pluginName]`.
   * Return `null`/`undefined`/empty object to contribute nothing.
   *
   * Implementing this method opts the plugin into automatic
   * `USER_GAME_STATE_INVALIDATED` emissions whenever it calls `api.emit()`,
   * unless the call passes `{ invalidatesUserState: false }` (ADR 0154).
   * Do **not** add a default on BasePlugin — `typeof === "function"` is the
   * contributor check.
   *
   * @see ADR 0097
   */
  contributeToUserGameState?(
    userId: string,
    ctx: import("./UserGameState").ContributeToUserGameStateContext,
  ): Promise<Record<string, unknown> | null | undefined>
}

/**
 * Plugin factory function signature.
 * Accepts optional config overrides that are merged with defaults.
 */
export type PluginFactory<TConfig = any> = (configOverrides?: Partial<TConfig>) => Plugin
