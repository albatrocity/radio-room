import {
  AppContext,
  ChatMessage,
  ChatMessageTransformDrop,
  ChatMessageTransformResult,
  DefenseTriggeredPayload,
  DefenseTriggeredResult,
  InventoryItem,
  ItemDefinition,
  ItemSellResult,
  ItemUseResult,
  Plugin,
  PluginActionInitiator,
  PluginContext,
  PluginLifecycleEvents,
  PluginSchemaInfo,
  PluginScheduleRevision,
  Room,
  QueueItem,
  RoomExportData,
  PluginExportAugmentation,
  PluginMarkdownContext,
  BeforePlayQueuedTrackParams,
  QueueFollowUp,
  QueueFollowUpResult,
  QueueValidationParams,
  QueueValidationResult,
  PhysicalMediaItem,
  ResolvedPhysicalMediaItem,
  parseArtworkFrame,
  isChatMessageTransformDrop,
  isDeferredQueueRequest,
  isMediaCondition,
  type CapabilityRequestResult,
  type PluginCapabilityName,
} from "@repo/types"
import { Server } from "socket.io"
import { toPluginSchemaInfo } from "@repo/utils"
import { BasePlugin, pluginImplementsChatTransform } from "@repo/plugin-base"
import { PluginAPIImpl } from "./PluginAPI"
import { PluginPollsAPI } from "./PluginPollsAPI"
import { PluginScheduleAPI } from "./PluginScheduleAPI"
import { PluginQueueAPI } from "./PluginQueueAPI"
import { PluginPlaybackAPI } from "./PluginPlaybackAPI"
import { PluginCatalogAPI } from "./PluginCatalogAPI"
import { PluginGameSessionAPI } from "./PluginGameSessionAPI"
import { PluginInventoryAPI } from "./PluginInventoryAPI"
import { PluginPersonasAPI } from "./PluginPersonasAPI"
import { PluginStorageImpl } from "./PluginStorage"
import { PluginLifecycleImpl } from "./PluginLifecycle"

const DEBUG_PLUGIN_REGISTRY = process.env.DEBUG_PLUGIN_REGISTRY === "1"

function normalizeResolvedPhysicalMedia(
  result:
    | ResolvedPhysicalMediaItem
    | { playlistId?: string; albumId?: string; kind?: string; item?: PhysicalMediaItem },
  fallbackMediaKey: string,
): ResolvedPhysicalMediaItem | null {
  const itemKey =
    typeof result.item?.mediaKey === "string" && result.item.mediaKey.trim()
      ? result.item.mediaKey.trim()
      : fallbackMediaKey
  const name =
    typeof result.item?.name === "string" && result.item.name.trim()
      ? result.item.name.trim()
      : itemKey
  const artworkFrame =
    typeof result.item?.artworkFrame === "string"
      ? parseArtworkFrame(result.item.artworkFrame)
      : undefined
  const condition = isMediaCondition(result.item?.condition) ? result.item.condition : undefined
  const item: PhysicalMediaItem = {
    mediaKey: itemKey,
    name,
    ...(typeof result.item?.icon === "string" && result.item.icon.trim()
      ? { icon: result.item.icon.trim() }
      : {}),
    ...(typeof result.item?.imageUrl === "string" && result.item.imageUrl.trim()
      ? { imageUrl: result.item.imageUrl.trim() }
      : {}),
    ...(typeof result.item?.imageUrlLarge === "string" && result.item.imageUrlLarge.trim()
      ? { imageUrlLarge: result.item.imageUrlLarge.trim() }
      : {}),
    ...(artworkFrame ? { artworkFrame } : {}),
    ...(condition ? { condition } : {}),
  }

  const kind = "kind" in result ? result.kind : undefined
  if (kind === "album" || (!kind && typeof (result as { albumId?: string }).albumId === "string")) {
    const albumId =
      typeof (result as { albumId?: string }).albumId === "string"
        ? (result as { albumId: string }).albumId.trim()
        : ""
    if (!albumId) return null
    const sourceIdRaw = (result as { sourceId?: unknown }).sourceId
    const sourceId = typeof sourceIdRaw === "string" ? sourceIdRaw.trim() : ""
    return { kind: "album", albumId, ...(sourceId ? { sourceId } : {}), item }
  }

  const playlistId =
    typeof (result as { playlistId?: string }).playlistId === "string"
      ? (result as { playlistId: string }).playlistId.trim()
      : ""
  if (!playlistId) return null
  return { kind: "playlist", playlistId, item }
}

/**
 * Plugin factory function - creates a new plugin instance
 */
export type PluginFactory = () => Plugin

/**
 * Room-scoped plugin instance with its lifecycle
 */
interface RoomPluginInstance {
  plugin: Plugin
  lifecycle: PluginLifecycleImpl
}

/**
 * Central registry for all plugins
 * Manages plugin lifecycle and event distribution
 *
 * ARCHITECTURE: Each room gets its own plugin instance.
 * - Plugin factories are registered globally
 * - When a room needs a plugin, a new instance is created from the factory
 * - Each plugin instance only handles ONE room
 * - This simplifies plugin code: handlers can use `this.context` directly
 */
export class PluginRegistry {
  /** Plugin factories keyed by plugin name */
  private pluginFactories: Map<string, PluginFactory> = new Map()

  /** Room-scoped plugin instances: roomId -> pluginName -> instance */
  private roomPlugins: Map<string, Map<string, RoomPluginInstance>> = new Map()

  /** Declared capability → providing plugin name (ADR 0214). */
  private capabilityProviders: Map<PluginCapabilityName, string> = new Map()

  /** Plugins whose schedules fire regardless of `enabled` (ADR 0213). */
  private schedulesIgnoreEnabled: Set<string> = new Set()

  private api: PluginAPIImpl

  constructor(
    private context: AppContext,
    private io: Server,
  ) {
    this.api = new PluginAPIImpl(context, io)
  }

  /**
   * Register a plugin factory globally.
   * The factory will be called to create a new instance for each room.
   */
  registerPlugin(factory: PluginFactory): void {
    // Create a temporary instance to get the name and version
    const tempInstance = factory()
    this.pluginFactories.set(tempInstance.name, factory)
    for (const capability of Object.keys(tempInstance.capabilities ?? {}) as PluginCapabilityName[]) {
      const existing = this.capabilityProviders.get(capability)
      if (existing && existing !== tempInstance.name) {
        console.warn(
          `[PluginRegistry] Capability ${capability} already provided by ${existing}; ignoring ${tempInstance.name}`,
        )
        continue
      }
      this.capabilityProviders.set(capability, tempInstance.name)
    }
    if (tempInstance.schedulesIgnoreEnabled) this.schedulesIgnoreEnabled.add(tempInstance.name)
    console.log(
      `[PluginRegistry] Registered plugin factory: ${tempInstance.name} v${tempInstance.version}`,
    )
  }

  /**
   * Route a capability call to the room's instance of the declaring plugin
   * (ADR 0214). Initializes the provider on demand; never throws.
   */
  async requestCapability(
    roomId: string,
    capability: PluginCapabilityName,
    method: string,
    args: unknown[],
  ): Promise<CapabilityRequestResult<unknown>> {
    const provider = this.capabilityProviders.get(capability)
    if (!provider) return { ok: false, reason: "unsupported" }
    try {
      // Initialize on demand only; the init path logs on every repeat call.
      if (!this.roomPlugins.get(roomId)?.has(provider)) {
        await this.initializePluginForRoom(provider, roomId)
      }
      const declared = this.roomPlugins.get(roomId)?.get(provider)?.plugin.capabilities?.[capability]
      const fn = (declared as Record<string, unknown> | undefined)?.[method]
      if (typeof fn !== "function") return { ok: false, reason: "unsupported" }
      const value = await (fn as (...a: unknown[]) => unknown).apply(declared, args)
      return { ok: true, value, provider }
    } catch (error) {
      console.error(
        `[PluginRegistry] Capability ${capability}.${method} failed in ${provider} for ${roomId}:`,
        error,
      )
      return {
        ok: false,
        reason: "error",
        message: error instanceof Error ? error.message : String(error),
      }
    }
  }

  /**
   * Initialize a plugin for a specific room.
   * Creates a NEW plugin instance from the factory.
   */
  async initializePluginForRoom(pluginName: string, roomId: string): Promise<void> {
    const factory = this.pluginFactories.get(pluginName)

    if (!factory) {
      throw new Error(`Plugin factory ${pluginName} not found`)
    }

    // Check if plugin is already initialized for this room
    if (this.roomPlugins.has(roomId) && this.roomPlugins.get(roomId)?.has(pluginName)) {
      console.log(`[PluginRegistry] Plugin ${pluginName} already initialized for room ${roomId}`)
      return
    }

    // Create a NEW plugin instance for this room
    const plugin = factory()
    const lifecycle = new PluginLifecycleImpl()
    const storage = new PluginStorageImpl(this.context, pluginName, roomId)

    // Create a scoped API that knows the plugin name and roomId for event namespacing.
    // Opt into USER_GAME_STATE_INVALIDATED when the plugin contributes per-user state.
    const scopedApi = this.api.forPlugin(pluginName, roomId, {
      contributesUserGameState: typeof plugin.contributeToUserGameState === "function",
    })

    const artifacts = this.context.artifacts
    if (!artifacts) {
      throw new Error("[PluginRegistry] AppContext.artifacts is not initialised")
    }

    const personas = this.context.personas
    if (!personas) {
      throw new Error("[PluginRegistry] AppContext.personas is not initialised")
    }

    const pluginContext: PluginContext = {
      roomId,
      api: scopedApi,
      storage,
      lifecycle,
      game: new PluginGameSessionAPI(this.context, pluginName, roomId),
      inventory: new PluginInventoryAPI(this.context, pluginName, roomId),
      artifacts,
      personas: new PluginPersonasAPI(this.context, pluginName, roomId),
      polls: new PluginPollsAPI(scopedApi),
      schedule: new PluginScheduleAPI(scopedApi),
      queue: new PluginQueueAPI(scopedApi),
      playback: new PluginPlaybackAPI(scopedApi),
      catalog: new PluginCatalogAPI(scopedApi),
      getRoom: async () => {
        const { findRoom } = await import("../../operations/data")
        const room = await findRoom({ context: this.context, roomId })
        return room ?? null
      },
      appContext: this.context,
    }

    try {
      await plugin.register(pluginContext)

      // Store the plugin instance and lifecycle for this room
      if (!this.roomPlugins.has(roomId)) {
        this.roomPlugins.set(roomId, new Map())
      }
      this.roomPlugins.get(roomId)!.set(pluginName, { plugin, lifecycle })

      console.log(`[PluginRegistry] Initialized plugin ${pluginName} for room ${roomId}`)
    } catch (error) {
      console.error(
        `[PluginRegistry] Error initializing plugin ${pluginName} for room ${roomId}:`,
        error,
      )
      throw error
    }
  }

  /**
   * Cleanup a plugin for a specific room
   */
  async cleanupPluginForRoom(pluginName: string, roomId: string): Promise<void> {
    const roomPluginMap = this.roomPlugins.get(roomId)
    const instance = roomPluginMap?.get(pluginName)

    if (!instance) {
      return
    }

    try {
      // Cleanup the plugin instance
      await instance.plugin.cleanup()

      // Clear lifecycle handlers
      instance.lifecycle.clear()

      // Remove from map
      roomPluginMap?.delete(pluginName)

      if (roomPluginMap?.size === 0) {
        this.roomPlugins.delete(roomId)
      }

      // Cleanup storage
      const storage = new PluginStorageImpl(this.context, pluginName, roomId)
      await storage.cleanup()

      console.log(`[PluginRegistry] Cleaned up plugin ${pluginName} for room ${roomId}`)
    } catch (error) {
      console.error(
        `[PluginRegistry] Error cleaning up plugin ${pluginName} for room ${roomId}:`,
        error,
      )
    }
  }

  /**
   * Dispatch a durable schedule callback to a room plugin (ADR 0190).
   * Ensures the plugin instance exists in this process; skips when disabled.
   */
  async dispatchScheduled(params: {
    roomId: string
    pluginName: string
    kind: string
    payload: unknown
    scheduleId: string
  }): Promise<void> {
    const { roomId, pluginName, kind, payload, scheduleId } = params

    if (!this.pluginFactories.has(pluginName)) {
      console.warn(`[PluginRegistry] Unknown plugin for schedule: ${pluginName}`)
      return
    }

    try {
      const config = await this.api.getPluginConfig(roomId, pluginName)
      if (config && config.enabled === false && !this.schedulesIgnoreEnabled.has(pluginName)) {
        console.log(
          `[PluginRegistry] Skipping schedule ${scheduleId} — plugin ${pluginName} disabled in ${roomId}`,
        )
        return
      }
    } catch (error) {
      console.warn(`[PluginRegistry] Could not read config for ${pluginName} in ${roomId}:`, error)
    }

    await this.initializePluginForRoom(pluginName, roomId)

    const instance = this.roomPlugins.get(roomId)?.get(pluginName)
    if (!instance?.plugin.handleScheduled) {
      console.warn(`[PluginRegistry] Plugin ${pluginName} has no handleScheduled for kind ${kind}`)
      return
    }

    await instance.plugin.handleScheduled(kind, payload, scheduleId)
  }

  /**
   * Deliver a playback-anchored schedule revision (ADR 0196). Mirrors
   * {@link dispatchScheduled}: initializes the plugin on demand, skips disabled plugins.
   */
  async dispatchScheduleRevised(params: {
    roomId: string
    pluginName: string
    revision: PluginScheduleRevision
  }): Promise<void> {
    const { roomId, pluginName, revision } = params
    if (!this.pluginFactories.has(pluginName)) return

    try {
      const config = await this.api.getPluginConfig(roomId, pluginName)
      if (config && config.enabled === false && !this.schedulesIgnoreEnabled.has(pluginName)) return
    } catch (error) {
      console.warn(`[PluginRegistry] Could not read config for ${pluginName} in ${roomId}:`, error)
    }

    await this.initializePluginForRoom(pluginName, roomId)
    const instance = this.roomPlugins.get(roomId)?.get(pluginName)
    await instance?.plugin.handleScheduleRevised?.(revision)
  }

  /**
   * Cleanup all plugins for a room
   */
  async cleanupRoom(roomId: string): Promise<void> {
    const roomPluginMap = this.roomPlugins.get(roomId)

    if (!roomPluginMap) {
      return
    }

    const pluginNames = Array.from(roomPluginMap.keys())

    for (const pluginName of pluginNames) {
      await this.cleanupPluginForRoom(pluginName, roomId)
    }
  }

  /**
   * Emit a lifecycle event to all plugins in a room
   */
  async emit<K extends keyof PluginLifecycleEvents>(
    roomId: string,
    event: K,
    data: Parameters<PluginLifecycleEvents[K]>[0],
  ): Promise<void> {
    if (event === "TRACK_CHANGED") {
      await this.recomputeAnchorsForTrack(
        roomId,
        data as Parameters<PluginLifecycleEvents["TRACK_CHANGED"]>[0],
      )
    }

    const roomPluginMap = this.roomPlugins.get(roomId)

    if (!roomPluginMap || roomPluginMap.size === 0) {
      if (DEBUG_PLUGIN_REGISTRY) {
        console.log(`[PluginRegistry] No plugins found for room ${roomId}, skipping event ${event}`)
      }
      return
    }

    if (DEBUG_PLUGIN_REGISTRY) {
      console.log(
        `[PluginRegistry] Emitting ${event} to ${roomPluginMap.size} plugin(s) in room ${roomId}`,
      )
    }

    // Emit to all plugins in this room
    const promises = Array.from(roomPluginMap.values()).map(({ lifecycle }) =>
      lifecycle.emit(event, data),
    )

    await Promise.allSettled(promises)
  }

  /** Runs before plugin handlers so anchors bound to the old track never fire after it ends. */
  private async recomputeAnchorsForTrack(
    roomId: string,
    data: Parameters<PluginLifecycleEvents["TRACK_CHANGED"]>[0],
  ): Promise<void> {
    try {
      const { recomputeAnchoredSchedules } = await import(
        "../../operations/plugins/anchoredSchedules"
      )
      await recomputeAnchoredSchedules({
        context: this.context,
        roomId,
        currentTrackId: data?.track?.mediaSource?.trackId ?? null,
      })
    } catch (error) {
      console.error(`[PluginRegistry] Anchored schedule recompute failed for ${roomId}:`, error)
    }
  }

  // ============================================================================
  // Queue Validation
  // ============================================================================

  /** Timeout for queue validation calls (fail-open after this) */
  private static readonly VALIDATION_TIMEOUT_MS = 500

  /**
   * Validate a queue request against all plugins that implement validateQueueRequest.
   *
   * This is called by DJService before adding a track to the queue.
   * All plugins are called; the first rejection wins.
   *
   * IMPORTANT: Uses fail-open semantics - if a plugin errors or times out,
   * the request is allowed to proceed. This ensures core functionality
   * isn't blocked by plugin failures.
   *
   * @param params - Queue request parameters
   * @returns Validation result - allowed or rejected with reason
   */
  async validateQueueRequest(params: QueueValidationParams): Promise<QueueValidationResult> {
    const roomPluginMap = this.roomPlugins.get(params.roomId)

    if (!roomPluginMap || roomPluginMap.size === 0) {
      return { allowed: true }
    }

    // Get plugins that implement validateQueueRequest
    const pluginsWithValidation = Array.from(roomPluginMap.entries()).filter(
      ([, { plugin }]) => typeof plugin.validateQueueRequest === "function",
    )

    if (pluginsWithValidation.length === 0) {
      return { allowed: true }
    }

    // Call each validator sequentially — first deferred or rejection wins.
    // Allowed results may carry pluginData (ADR 0165); merge under each plugin name.
    const mergedPluginData: Record<string, unknown> = {}
    for (const [pluginName, { plugin }] of pluginsWithValidation) {
      try {
        const result = await Promise.race([
          plugin.validateQueueRequest!(params),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("timeout")), PluginRegistry.VALIDATION_TIMEOUT_MS),
          ),
        ])

        if (isDeferredQueueRequest(result)) {
          console.log(`[PluginRegistry] Queue request deferred by ${pluginName}: ${result.message}`)
          return result
        }

        if ("allowed" in result && !result.allowed) {
          console.log(`[PluginRegistry] Queue request rejected by ${pluginName}: ${result.reason}`)
          return result
        }

        if (
          "allowed" in result &&
          result.allowed &&
          result.pluginData &&
          Object.keys(result.pluginData).length > 0
        ) {
          mergedPluginData[pluginName] = result.pluginData
        }
      } catch (error) {
        // Fail-open: don't block queue on plugin errors
        console.warn(
          `[PluginRegistry] Queue validator ${pluginName} failed (allowing request):`,
          error,
        )
      }
    }

    return Object.keys(mergedPluginData).length > 0
      ? { allowed: true, pluginData: mergedPluginData }
      : { allowed: true }
  }

  /**
   * Follow-ups to commit before `QUEUE_CHANGED`. One round; the owner may call again
   * after applying them. Plugins that only inherit the empty default are skipped.
   */
  async collectQueueFollowUps(
    roomId: string,
  ): Promise<{ pluginName: string; followUp: QueueFollowUp }[]> {
    const roomPluginMap = this.roomPlugins.get(roomId)
    if (!roomPluginMap || roomPluginMap.size === 0) return []

    const proposals: { pluginName: string; followUp: QueueFollowUp }[] = []
    for (const [pluginName, { plugin }] of roomPluginMap) {
      if (
        typeof plugin.collectQueueFollowUps !== "function" ||
        plugin.collectQueueFollowUps === BasePlugin.prototype.collectQueueFollowUps
      ) {
        continue
      }
      try {
        const followUps = await plugin.collectQueueFollowUps(roomId)
        for (const followUp of followUps ?? []) {
          if (followUp?.type !== "enqueue" || !followUp.trackId || !followUp.addedBy) continue
          proposals.push({
            pluginName,
            followUp: { ...followUp, type: "enqueue", runPluginValidation: false },
          })
        }
      } catch (error) {
        console.warn(`[PluginRegistry] collectQueueFollowUps ${pluginName} failed:`, error)
      }
    }
    return proposals
  }

  /** Hand one applied follow-up back to the plugin that proposed it. */
  async deliverQueueFollowUpResult(
    roomId: string,
    pluginName: string,
    result: QueueFollowUpResult,
  ): Promise<void> {
    const plugin = this.roomPlugins.get(roomId)?.get(pluginName)?.plugin
    if (
      !plugin ||
      typeof plugin.onQueueFollowUpResult !== "function" ||
      plugin.onQueueFollowUpResult === BasePlugin.prototype.onQueueFollowUpResult
    ) {
      return
    }
    try {
      await plugin.onQueueFollowUpResult(result)
    } catch (error) {
      console.warn(`[PluginRegistry] onQueueFollowUpResult ${pluginName} failed:`, error)
    }
  }

  /**
   * Aggregate plugin grants for a restricted metadata source (ADR 0088).
   * Any `"grant"` wins. Errors/timeouts count as abstain (fail-closed).
   */
  async grantMetadataSourceAccess(params: {
    roomId: string
    userId: string
    sourceId: string
    action: "search" | "queue"
    trackId?: string
  }): Promise<boolean> {
    const roomPluginMap = this.roomPlugins.get(params.roomId)

    if (!roomPluginMap || roomPluginMap.size === 0) {
      return false
    }

    const pluginsWithGrant = Array.from(roomPluginMap.entries()).filter(
      ([, { plugin }]) => typeof plugin.grantMetadataSourceAccess === "function",
    )

    if (pluginsWithGrant.length === 0) {
      return false
    }

    for (const [pluginName, { plugin }] of pluginsWithGrant) {
      try {
        const result = await Promise.race([
          plugin.grantMetadataSourceAccess!(params),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("timeout")), PluginRegistry.VALIDATION_TIMEOUT_MS),
          ),
        ])

        if (result === "grant") {
          console.log(
            `[PluginRegistry] Metadata source access granted by ${pluginName} (${params.sourceId}/${params.action})`,
          )
          return true
        }
      } catch (error) {
        console.warn(
          `[PluginRegistry] grantMetadataSourceAccess ${pluginName} failed (abstain):`,
          error,
        )
      }
    }

    return false
  }

  /**
   * Aggregate plugin Local catalog filters (ADR 0098 / 0109).
   * Any `unrestricted` wins; else union of playlist + album ids; all abstain → null.
   */
  async resolveLocalLibraryCatalogFilter(params: {
    roomId: string
    userId: string
  }): Promise<
    | { mode: "unrestricted" }
    | { mode: "playlists"; playlistIds: string[]; albumIds: string[] }
    | null
  > {
    const roomPluginMap = this.roomPlugins.get(params.roomId)

    if (!roomPluginMap || roomPluginMap.size === 0) {
      return null
    }

    const pluginsWithHook = Array.from(roomPluginMap.entries()).filter(
      ([, { plugin }]) => typeof plugin.resolveLocalLibraryCatalogFilter === "function",
    )

    if (pluginsWithHook.length === 0) {
      return null
    }

    const playlistIds = new Set<string>()
    const albumIds = new Set<string>()
    let sawShelves = false

    for (const [pluginName, { plugin }] of pluginsWithHook) {
      try {
        const result = await Promise.race([
          plugin.resolveLocalLibraryCatalogFilter!(params),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("timeout")), PluginRegistry.VALIDATION_TIMEOUT_MS),
          ),
        ])

        if (result === "abstain") continue
        if (result.mode === "unrestricted") {
          return { mode: "unrestricted" }
        }
        if (result.mode === "playlists") {
          sawShelves = true
          for (const id of result.playlistIds) {
            const trimmed = id.trim()
            if (trimmed) playlistIds.add(trimmed)
          }
          for (const id of result.albumIds ?? []) {
            const trimmed = id.trim()
            if (trimmed) albumIds.add(trimmed)
          }
        }
      } catch (error) {
        console.warn(
          `[PluginRegistry] resolveLocalLibraryCatalogFilter ${pluginName} failed (abstain):`,
          error,
        )
      }
    }

    if (sawShelves && (playlistIds.size > 0 || albumIds.size > 0)) {
      return {
        mode: "playlists",
        playlistIds: [...playlistIds],
        albumIds: [...albumIds],
      }
    }
    return null
  }

  /**
   * Aggregate held Physical Media items from plugins (ADR 0099). First writer of a
   * `mediaKey` wins. Fail-open to [] on errors/timeouts.
   */
  async listPhysicalMediaItems(params: {
    roomId: string
    userId: string
  }): Promise<PhysicalMediaItem[]> {
    const roomPluginMap = this.roomPlugins.get(params.roomId)
    if (!roomPluginMap || roomPluginMap.size === 0) return []

    const pluginsWithHook = Array.from(roomPluginMap.entries()).filter(
      ([, { plugin }]) => typeof plugin.listPhysicalMediaItems === "function",
    )
    if (pluginsWithHook.length === 0) return []

    const byKey = new Map<string, PhysicalMediaItem>()
    for (const [pluginName, { plugin }] of pluginsWithHook) {
      try {
        const items = await Promise.race([
          plugin.listPhysicalMediaItems!(params),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("timeout")), PluginRegistry.VALIDATION_TIMEOUT_MS),
          ),
        ])
        if (!Array.isArray(items)) continue
        for (const item of items) {
          const mediaKey = typeof item?.mediaKey === "string" ? item.mediaKey.trim() : ""
          if (!mediaKey || byKey.has(mediaKey)) continue
          const name =
            typeof item.name === "string" && item.name.trim() ? item.name.trim() : mediaKey
          const artworkFrame =
            typeof item.artworkFrame === "string" ? parseArtworkFrame(item.artworkFrame) : undefined
          const condition = isMediaCondition(item.condition) ? item.condition : undefined
          byKey.set(mediaKey, {
            mediaKey,
            name,
            ...(typeof item.icon === "string" && item.icon.trim()
              ? { icon: item.icon.trim() }
              : {}),
            ...(typeof item.imageUrl === "string" && item.imageUrl.trim()
              ? { imageUrl: item.imageUrl.trim() }
              : {}),
            ...(typeof item.imageUrlLarge === "string" && item.imageUrlLarge.trim()
              ? { imageUrlLarge: item.imageUrlLarge.trim() }
              : {}),
            ...(artworkFrame ? { artworkFrame } : {}),
            ...(condition ? { condition } : {}),
          })
        }
      } catch (error) {
        console.warn(`[PluginRegistry] listPhysicalMediaItems ${pluginName} failed:`, error)
      }
    }
    return Array.from(byKey.values())
  }

  /**
   * Resolve a client `mediaKey` to a Navidrome playlist or album from held grants only.
   * First plugin that returns a source wins. Never trusts a client playlist/album id.
   */
  async resolvePhysicalMediaItem(params: {
    roomId: string
    userId: string
    mediaKey: string
  }): Promise<ResolvedPhysicalMediaItem | null> {
    return this.resolvePhysicalMediaFromPlugins(params, "resolvePhysicalMediaItem")
  }

  /**
   * Resolve a client `mediaKey` for preview authz (held item or current shop offer).
   * First plugin that returns a source wins.
   */
  async resolvePreviewableMediaItem(params: {
    roomId: string
    userId: string
    mediaKey: string
  }): Promise<ResolvedPhysicalMediaItem | null> {
    return this.resolvePhysicalMediaFromPlugins(params, "resolvePreviewableMediaItem")
  }

  private async resolvePhysicalMediaFromPlugins(
    params: { roomId: string; userId: string; mediaKey: string },
    hook: "resolvePhysicalMediaItem" | "resolvePreviewableMediaItem",
  ): Promise<ResolvedPhysicalMediaItem | null> {
    const mediaKey = params.mediaKey.trim()
    if (!mediaKey) return null
    const roomPluginMap = this.roomPlugins.get(params.roomId)
    if (!roomPluginMap || roomPluginMap.size === 0) return null

    const pluginsWithHook = Array.from(roomPluginMap.entries()).filter(
      ([, { plugin }]) => typeof plugin[hook] === "function",
    )

    for (const [pluginName, { plugin }] of pluginsWithHook) {
      try {
        const result = await Promise.race([
          plugin[hook]!({ ...params, mediaKey }),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("timeout")), PluginRegistry.VALIDATION_TIMEOUT_MS),
          ),
        ])
        if (!result) continue
        const normalized = normalizeResolvedPhysicalMedia(result, mediaKey)
        if (normalized) return normalized
      } catch (error) {
        console.warn(`[PluginRegistry] ${hook} ${pluginName} failed:`, error)
      }
    }
    return null
  }

  /**
   * Run beforePlayQueuedTrack on all plugins that implement it.
   * Called immediately before app-controlled playTrack(uri).
   * Fail-open on errors/timeouts.
   */
  async runBeforePlayQueuedTrack(params: BeforePlayQueuedTrackParams): Promise<void> {
    const roomPluginMap = this.roomPlugins.get(params.roomId)

    if (!roomPluginMap || roomPluginMap.size === 0) {
      return
    }

    const pluginsWithHook = Array.from(roomPluginMap.entries()).filter(
      ([, { plugin }]) => typeof plugin.beforePlayQueuedTrack === "function",
    )

    if (pluginsWithHook.length === 0) {
      return
    }

    for (const [pluginName, { plugin }] of pluginsWithHook) {
      try {
        await Promise.race([
          plugin.beforePlayQueuedTrack!(params),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("timeout")), PluginRegistry.VALIDATION_TIMEOUT_MS),
          ),
        ])
      } catch (error) {
        console.warn(
          `[PluginRegistry] beforePlayQueuedTrack ${pluginName} failed (continuing):`,
          error,
        )
      }
    }
  }

  /**
   * Cancel a deferred queue pick (ADR 0101). First plugin returning
   * `{ cancelled: true }` wins. Errors/timeouts fail-open (`false`).
   */
  async cancelHeldQueue(params: {
    roomId: string
    userId: string
    trackId: string
  }): Promise<{ cancelled: boolean }> {
    const trackId = params.trackId.trim()
    if (!trackId) return { cancelled: false }
    const roomPluginMap = this.roomPlugins.get(params.roomId)
    if (!roomPluginMap || roomPluginMap.size === 0) return { cancelled: false }

    const pluginsWithHook = Array.from(roomPluginMap.entries()).filter(
      ([, { plugin }]) => typeof plugin.cancelHeldQueue === "function",
    )
    if (pluginsWithHook.length === 0) return { cancelled: false }

    for (const [pluginName, { plugin }] of pluginsWithHook) {
      try {
        const result = await Promise.race([
          plugin.cancelHeldQueue!({ ...params, trackId }),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("timeout")), PluginRegistry.VALIDATION_TIMEOUT_MS),
          ),
        ])
        if (result?.cancelled === true) return { cancelled: true }
      } catch (error) {
        console.warn(`[PluginRegistry] cancelHeldQueue ${pluginName} failed:`, error)
      }
    }
    return { cancelled: false }
  }

  /**
   * Notify plugins after a successful Redis queue removal (ADR 0101). Fail-open.
   */
  async notifyQueueItemRemoved(params: {
    roomId: string
    item: QueueItem
    remainingQueue: QueueItem[]
  }): Promise<void> {
    const roomPluginMap = this.roomPlugins.get(params.roomId)
    if (!roomPluginMap || roomPluginMap.size === 0) return

    const pluginsWithHook = Array.from(roomPluginMap.entries()).filter(
      ([, { plugin }]) => typeof plugin.onQueueItemRemoved === "function",
    )
    if (pluginsWithHook.length === 0) return

    for (const [pluginName, { plugin }] of pluginsWithHook) {
      try {
        await Promise.race([
          plugin.onQueueItemRemoved!(params),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("timeout")), PluginRegistry.VALIDATION_TIMEOUT_MS),
          ),
        ])
      } catch (error) {
        console.warn(
          `[PluginRegistry] onQueueItemRemoved ${pluginName} failed (continuing):`,
          error,
        )
      }
    }
  }

  // ============================================================================
  // Chat message transform
  // ============================================================================

  /**
   * Run `transformChatMessage` on plugins that override it (not BasePlugin's no-op).
   * Plugins are called in map iteration order; each receives the output of the
   * previous. Fail-open on errors and timeouts (same 500ms as queue validation).
   * When any plugin returns `{ drop: true }`, remaining plugins are skipped.
   */
  async transformChatMessage(
    roomId: string,
    message: ChatMessage,
  ): Promise<ChatMessage | ChatMessageTransformDrop> {
    const roomPluginMap = this.roomPlugins.get(roomId)

    if (!roomPluginMap || roomPluginMap.size === 0) {
      return message
    }

    const pluginsWithTransform = Array.from(roomPluginMap.entries()).filter(([, { plugin }]) =>
      pluginImplementsChatTransform(plugin),
    )

    if (pluginsWithTransform.length === 0) {
      return message
    }

    let current = message

    for (const [pluginName, { plugin }] of pluginsWithTransform) {
      try {
        const next = await Promise.race([
          plugin.transformChatMessage!(roomId, current),
          new Promise<ChatMessageTransformResult>((_, reject) =>
            setTimeout(() => reject(new Error("timeout")), PluginRegistry.VALIDATION_TIMEOUT_MS),
          ),
        ])

        if (isChatMessageTransformDrop(next)) {
          return next
        }

        if (next != null) {
          current = next
        }
      } catch (error) {
        console.warn(
          `[PluginRegistry] transformChatMessage ${pluginName} failed (fail-open):`,
          error,
        )
      }
    }

    return current
  }

  /**
   * Sync plugins for a room
   * Initializes all registered plugins for the room if not already initialized
   */
  async syncRoomPlugins(roomId: string, room: Room, previousRoom?: Room): Promise<void> {
    console.log(`[PluginRegistry] Syncing plugins for room ${roomId}`)
    console.log(`[PluginRegistry] Registered plugins:`, Array.from(this.pluginFactories.keys()))

    for (const pluginName of this.pluginFactories.keys()) {
      const isActive = this.roomPlugins.get(roomId)?.has(pluginName) ?? false

      console.log(`[PluginRegistry] Plugin ${pluginName}: isActive=${isActive}`)

      if (!isActive) {
        // Initialize the plugin - let it decide what to do based on its config
        console.log(`[PluginRegistry] Initializing plugin ${pluginName} for room ${roomId}`)
        await this.initializePluginForRoom(pluginName, roomId)
      }
    }
  }

  /**
   * Augment playlist items with plugin metadata
   * Calls augmentPlaylistBatch on all plugins that implement it
   *
   * @param roomId - The room to augment playlist for
   * @param items - Array of playlist items to augment
   * @returns Items with merged pluginData from all plugins
   */
  async augmentPlaylistItems(roomId: string, items: QueueItem[]): Promise<QueueItem[]> {
    return this.augmentItemsWithPluginBatch(roomId, items, "augmentPlaylistBatch")
  }

  /**
   * Augment queued tracks for INIT / QUEUE_CHANGED. Does not persist to Redis.
   * Calls augmentQueueBatch on plugins that implement it (not playlist-history hooks).
   */
  async augmentQueueItems(roomId: string, items: QueueItem[]): Promise<QueueItem[]> {
    return this.augmentItemsWithPluginBatch(roomId, items, "augmentQueueBatch")
  }

  private async augmentItemsWithPluginBatch(
    roomId: string,
    items: QueueItem[],
    method: "augmentPlaylistBatch" | "augmentQueueBatch",
  ): Promise<QueueItem[]> {
    if (items.length === 0) {
      return items
    }

    const roomPluginMap = this.roomPlugins.get(roomId)
    if (!roomPluginMap) {
      return items
    }

    const pluginsWithAugmentation = Array.from(roomPluginMap.entries()).filter(
      ([, { plugin }]) => typeof plugin[method] === "function",
    )

    if (pluginsWithAugmentation.length === 0) {
      return items
    }

    const augmentationResults = await Promise.all(
      pluginsWithAugmentation.map(async ([pluginName, { plugin }]) => {
        try {
          const augmentations = await plugin[method]!(items)
          return { pluginName, augmentations }
        } catch (error) {
          console.error(`[PluginRegistry] Error in ${method} for plugin ${pluginName}:`, error)
          return { pluginName, augmentations: items.map(() => ({})) }
        }
      }),
    )

    return items.map((item, index) => {
      const pluginData: Record<string, any> = { ...(item.pluginData || {}) }

      for (const { pluginName, augmentations } of augmentationResults) {
        const augmentation = augmentations[index]
        if (augmentation && Object.keys(augmentation).length > 0) {
          pluginData[pluginName] = augmentation
        }
      }

      if (Object.keys(pluginData).length > 0) {
        return { ...item, pluginData }
      }
      return item
    })
  }

  /**
   * Augment the now playing track with plugin metadata
   * Calls augmentNowPlaying on all plugins that implement it
   *
   * @param roomId - The room to augment now playing for
   * @param item - The currently playing track
   * @returns Item with merged pluginData from all plugins
   */
  async augmentNowPlaying(roomId: string, item: QueueItem | null): Promise<QueueItem | null> {
    if (!item) {
      return null
    }

    const roomPluginMap = this.roomPlugins.get(roomId)
    if (!roomPluginMap) {
      return item
    }

    // Get plugins for this room that have augmentation
    const pluginsWithAugmentation = Array.from(roomPluginMap.entries()).filter(
      ([, { plugin }]) => typeof plugin.augmentNowPlaying === "function",
    )

    if (pluginsWithAugmentation.length === 0) {
      return item
    }

    // Call all augmentation methods in parallel
    const augmentationResults = await Promise.all(
      pluginsWithAugmentation.map(async ([pluginName, { plugin }]) => {
        try {
          const augmentation = await plugin.augmentNowPlaying!(item)
          return { pluginName, augmentation }
        } catch (error) {
          console.error(
            `[PluginRegistry] Error in augmentNowPlaying for plugin ${pluginName}:`,
            error,
          )
          return { pluginName, augmentation: {} }
        }
      }),
    )

    // Merge augmentation data
    const pluginData: Record<string, any> = { ...(item.pluginData || {}) }

    for (const { pluginName, augmentation } of augmentationResults) {
      if (augmentation && Object.keys(augmentation).length > 0) {
        pluginData[pluginName] = augmentation
      }
    }

    // Only add pluginData if there's data to add
    if (Object.keys(pluginData).length > 0) {
      return { ...item, pluginData }
    }
    return item
  }

  /**
   * Augment a single playlist item with plugin metadata
   * Convenience method for single-item augmentation (e.g., PLAYLIST_TRACK_ADDED)
   */
  async augmentPlaylistItem(roomId: string, item: QueueItem): Promise<QueueItem> {
    const [augmented] = await this.augmentPlaylistItems(roomId, [item])
    return augmented
  }

  /**
   * Get debug info about registered plugins
   */
  getDebugInfo(): any {
    const info: any = {
      registeredPlugins: Array.from(this.pluginFactories.keys()),
      rooms: {},
    }

    for (const [roomId, pluginMap] of Array.from(this.roomPlugins.entries())) {
      info.rooms[roomId] = {
        activePlugins: Array.from(pluginMap.keys()),
        handlerCounts: {},
      }

      for (const [pluginName, { lifecycle }] of Array.from(pluginMap.entries())) {
        info.rooms[roomId].handlerCounts[pluginName] = lifecycle.getHandlerCounts()
      }
    }

    return info
  }

  /**
   * Get schema information for all registered plugins.
   * Used by the API endpoint to expose plugin schemas to the frontend.
   */
  getPluginSchemas(): PluginSchemaInfo[] {
    return Array.from(this.pluginFactories.values(), (factory) => toPluginSchemaInfo(factory()))
  }

  /**
   * Get schema information for a specific plugin.
   * Returns null if the plugin is not registered.
   */
  getPluginSchema(pluginName: string): PluginSchemaInfo | null {
    const factory = this.pluginFactories.get(pluginName)
    return factory ? toPluginSchemaInfo(factory()) : null
  }

  /**
   * Dry-run a `configImport` action (ADR 0075): parse + merge without writing Redis.
   * Uses a temporary plugin instance from the factory (no room context required).
   */
  previewConfigImport(
    pluginName: string,
    input: { action: string; rawText: string; mode: string; existingValue?: unknown },
  ): { success: boolean; value?: unknown; message?: string; count?: number } {
    const factory = this.pluginFactories.get(pluginName)
    if (!factory) {
      return { success: false, message: `Plugin ${pluginName} not found` }
    }
    const instance = factory()
    if (!instance.applyConfigImport) {
      return { success: false, message: `Plugin ${pluginName} does not support config import` }
    }
    return instance.applyConfigImport(input)
  }

  /**
   * Get component state for a plugin in a specific room.
   * Used to hydrate component stores when users join.
   */
  async getPluginComponentState(
    roomId: string,
    pluginName: string,
  ): Promise<Record<string, unknown> | null> {
    const roomPlugins = this.roomPlugins.get(roomId)
    if (!roomPlugins) return null

    const pluginInstance = roomPlugins.get(pluginName)
    if (!pluginInstance) return null

    return pluginInstance.plugin.getComponentState?.() ?? null
  }

  /**
   * Get component states for all plugins in a room.
   * Returns a map of pluginName -> componentState.
   */
  async getAllPluginComponentStates(
    roomId: string,
  ): Promise<Record<string, Record<string, unknown>>> {
    const roomPlugins = this.roomPlugins.get(roomId)
    if (!roomPlugins) return {}

    const states: Record<string, Record<string, unknown>> = {}

    for (const [pluginName, pluginInstance] of roomPlugins) {
      const state = await pluginInstance.plugin.getComponentState?.()
      if (state) {
        states[pluginName] = state
      }
    }

    return states
  }

  // ============================================================================
  // Room Export Methods
  // ============================================================================

  /**
   * Call a plugin's augmentRoomExport method if it exists.
   * @param roomId - The room being exported
   * @param pluginName - The plugin to call
   * @param exportData - The export data to augment
   * @returns The plugin's export augmentation, or null if not implemented
   */
  async callPluginExportAugmentation(
    roomId: string,
    pluginName: string,
    exportData: RoomExportData,
  ): Promise<PluginExportAugmentation | null> {
    const roomPlugins = this.roomPlugins.get(roomId)
    if (!roomPlugins) return null

    const pluginInstance = roomPlugins.get(pluginName)
    if (!pluginInstance) return null

    const { plugin } = pluginInstance
    if (typeof plugin.augmentRoomExport !== "function") return null

    try {
      return await plugin.augmentRoomExport(exportData)
    } catch (error) {
      console.error(`[PluginRegistry] Error in augmentRoomExport for plugin ${pluginName}:`, error)
      return null
    }
  }

  /**
   * Execute a plugin action.
   * Called when an admin triggers an action button from the plugin config UI.
   *
   * @param roomId - The room where the plugin is active
   * @param pluginName - The plugin to execute the action on
   * @param action - The action identifier
   * @param initiator - Acting admin user from the admin socket (optional)
   * @returns Result with success status and optional message
   */
  async executePluginAction(
    roomId: string,
    pluginName: string,
    action: string,
    initiator?: PluginActionInitiator,
    params?: Record<string, unknown>,
  ): Promise<{ success: boolean; message?: string; data?: unknown; configPatch?: Record<string, unknown> }> {
    const roomPlugins = this.roomPlugins.get(roomId)
    if (!roomPlugins) {
      return { success: false, message: "Room not found" }
    }

    const pluginInstance = roomPlugins.get(pluginName)
    if (!pluginInstance) {
      return { success: false, message: `Plugin ${pluginName} not found in room` }
    }

    const { plugin } = pluginInstance
    if (typeof plugin.executeAction !== "function") {
      return { success: false, message: `Plugin ${pluginName} does not support actions` }
    }

    try {
      return await plugin.executeAction(action, initiator, params)
    } catch (error) {
      console.error(
        `[PluginRegistry] Error executing action ${action} for plugin ${pluginName}:`,
        error,
      )
      return { success: false, message: `Error executing action: ${error}` }
    }
  }

  /**
   * Dispatch an inventory item use to the source plugin's `onItemUsed` handler.
   *
   * Called by `InventoryService.useItem`. Returns `null` when the plugin is not
   * loaded for the room or doesn't implement the handler — `InventoryService`
   * surfaces a default "not usable" result in that case.
   */
  async invokeOnItemUsed(
    roomId: string,
    pluginName: string,
    userId: string,
    item: InventoryItem,
    definition: ItemDefinition,
    callContext: unknown,
  ): Promise<ItemUseResult | null> {
    const roomPlugins = this.roomPlugins.get(roomId)
    if (!roomPlugins) return null

    const instance = roomPlugins.get(pluginName)
    if (!instance) return null

    const { plugin } = instance
    if (typeof plugin.onItemUsed !== "function") return null

    try {
      return await plugin.onItemUsed(userId, item, definition, callContext)
    } catch (error) {
      console.error(`[PluginRegistry] Error in onItemUsed for plugin ${pluginName}:`, error)
      return { success: false, consumed: false, message: `Error using item: ${error}` }
    }
  }

  /**
   * After core consumed a matching passive defense, dispatch to the owning
   * plugin's `onDefenseTriggered` (side effects / message overrides). Returns
   * `null` when unimplemented or the plugin is not loaded.
   */
  async invokeOnDefenseTriggered(
    roomId: string,
    pluginName: string,
    payload: DefenseTriggeredPayload,
  ): Promise<DefenseTriggeredResult | null> {
    const roomPlugins = this.roomPlugins.get(roomId)
    if (!roomPlugins) return null

    const instance = roomPlugins.get(pluginName)
    if (!instance) return null

    const { plugin } = instance
    if (typeof plugin.onDefenseTriggered !== "function") return null

    try {
      return await plugin.onDefenseTriggered(payload)
    } catch (error) {
      console.error(`[PluginRegistry] Error in onDefenseTriggered for plugin ${pluginName}:`, error)
      return { attackerMessage: `Error: ${error}` }
    }
  }

  /**
   * Dispatch an inventory sell-back to the source plugin's `onItemSold`
   * handler. Returns `null` when the plugin is not loaded for the room or
   * doesn't implement the handler -- the inventory controller surfaces a
   * "can't be sold" message in that case.
   */
  async invokeOnItemSold(
    roomId: string,
    pluginName: string,
    userId: string,
    item: InventoryItem,
    definition: ItemDefinition,
    callContext: unknown,
  ): Promise<ItemSellResult | null> {
    const roomPlugins = this.roomPlugins.get(roomId)
    if (!roomPlugins) return null

    const instance = roomPlugins.get(pluginName)
    if (!instance) return null

    const { plugin } = instance
    if (typeof plugin.onItemSold !== "function") return null

    try {
      return await plugin.onItemSold(userId, item, definition, callContext)
    } catch (error) {
      console.error(`[PluginRegistry] Error in onItemSold for plugin ${pluginName}:`, error)
      return { success: false, message: `Error selling item: ${error}` }
    }
  }

  /**
   * Collect per-item sellback values from plugins that implement `getSellbackValues`.
   */
  async invokeGetSellbackValues(
    roomId: string,
    items: InventoryItem[],
    definitionById: Map<string, ItemDefinition>,
  ): Promise<Record<string, number>> {
    const roomPlugins = this.roomPlugins.get(roomId)
    if (!roomPlugins) return {}

    const merged: Record<string, number> = {}
    for (const instance of Array.from(roomPlugins.values())) {
      const { plugin } = instance
      if (typeof plugin.getSellbackValues !== "function") continue
      try {
        const partial = await plugin.getSellbackValues(items, definitionById)
        for (const [itemId, value] of Object.entries(partial)) {
          if (typeof value === "number" && Number.isFinite(value)) {
            merged[itemId] = value
          }
        }
      } catch (error) {
        console.error(`[PluginRegistry] Error in getSellbackValues for ${plugin.name}:`, error)
      }
    }
    return merged
  }

  /**
   * Extra ItemDefinition ids plugins need on `USER_GAME_STATE` for this user
   * (e.g. shop offers). Fail-open; duplicates removed by the caller.
   */
  async invokeReferencedItemDefinitionIdsForUser(
    roomId: string,
    userId: string,
  ): Promise<string[]> {
    const roomPlugins = this.roomPlugins.get(roomId)
    if (!roomPlugins) return []

    const entries = Array.from(roomPlugins.values()).filter(
      ({ plugin }) => typeof plugin.referencedItemDefinitionIdsForUser === "function",
    )

    const chunks = await Promise.all(
      entries.map(async ({ plugin }) => {
        try {
          const ids = await plugin.referencedItemDefinitionIdsForUser!(userId)
          if (!Array.isArray(ids)) return [] as string[]
          return ids.map((id) => String(id).trim()).filter(Boolean)
        } catch (error) {
          console.error(
            `[PluginRegistry] Error in referencedItemDefinitionIdsForUser for ${plugin.name}:`,
            error,
          )
          return [] as string[]
        }
      }),
    )
    return chunks.flat()
  }

  /**
   * Collect private per-user game-state contributions from plugins that
   * implement `contributeToUserGameState`. Merged by plugin name; fail-open.
   */
  async invokeContributeToUserGameState(
    roomId: string,
    userId: string,
    ctx: { itemDefinitions: ItemDefinition[] },
  ): Promise<Record<string, Record<string, unknown>>> {
    const roomPlugins = this.roomPlugins.get(roomId)
    if (!roomPlugins) return {}

    const entries = Array.from(roomPlugins.entries()).filter(
      ([, { plugin }]) => typeof plugin.contributeToUserGameState === "function",
    )

    const results = await Promise.all(
      entries.map(async ([pluginName, { plugin }]) => {
        try {
          const bag = await plugin.contributeToUserGameState!(userId, ctx)
          if (!bag || typeof bag !== "object" || Object.keys(bag).length === 0) {
            return null
          }
          return [pluginName, bag] as const
        } catch (error) {
          console.error(
            `[PluginRegistry] Error in contributeToUserGameState for ${pluginName}:`,
            error,
          )
          return null
        }
      }),
    )

    const merged: Record<string, Record<string, unknown>> = {}
    for (const entry of results) {
      if (!entry) continue
      merged[entry[0]] = entry[1]
    }
    return merged
  }

  /**
   * Format plugin data as markdown for an individual item.
   * Calls formatPluginDataMarkdown on all plugins that have data for the item.
   *
   * @param roomId - The room being exported
   * @param pluginData - The item's pluginData object (keyed by plugin name)
   * @param context - The markdown context (type of item)
   * @returns Array of formatted markdown strings from each plugin
   */
  formatPluginDataAsMarkdown(
    roomId: string,
    pluginData: Record<string, unknown> | undefined,
    context: PluginMarkdownContext,
  ): string[] {
    if (!pluginData) return []

    const roomPlugins = this.roomPlugins.get(roomId)
    if (!roomPlugins) return []

    const results: string[] = []

    for (const [pluginName, data] of Object.entries(pluginData)) {
      const pluginInstance = roomPlugins.get(pluginName)
      if (!pluginInstance) continue

      const { plugin } = pluginInstance
      if (typeof plugin.formatPluginDataMarkdown !== "function") continue

      try {
        const formatted = plugin.formatPluginDataMarkdown(data, context)
        if (formatted) {
          results.push(formatted)
        }
      } catch (error) {
        console.error(
          `[PluginRegistry] Error in formatPluginDataMarkdown for plugin ${pluginName}:`,
          error,
        )
      }
    }

    return results
  }
}
