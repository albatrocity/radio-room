import type { z } from "zod"
import type {
  ChatMessage,
  ChatMessageTransformResult,
  GameSessionPluginAPI,
  InventoryItem,
  InventoryPluginAPI,
  PersonasPluginAPI,
  ItemDefinition,
  ItemUseResult,
  Plugin,
  PluginActionElement,
  PluginActionInitiator,
  PluginActionResult,
  PluginContext,
  PluginAugmentationData,
  PluginLifecycleEvents,
  PluginConfigSchema,
  PluginComponentSchema,
  PluginComponentState,
  ConfigImportMode,
  PluginConfigImportResponse,
  PluginScheduleAnchor,
  PluginScheduleRevision,
  QueueFollowUp,
  QueueFollowUpResult,
  QueueItem,
  SystemEventPayload,
} from "@repo/types"

// ============================================================================
// Timer Types
// ============================================================================

/**
 * Configuration for starting a timer.
 * @template T - Type of optional metadata attached to the timer
 */
export interface TimerConfig<T = unknown> {
  /** Duration in milliseconds */
  duration: number
  /** Function to call when timer expires */
  callback: () => Promise<void> | void
  /** Optional metadata to attach to the timer */
  data?: T
}

/**
 * Timer information returned by getTimer/getAllTimers.
 * Does not include the internal timeout handle.
 * @template T - Type of optional metadata attached to the timer
 */
export interface Timer<T = unknown> {
  id: string
  /** Timestamp (Date.now()) when the timer was started */
  startTime: number
  /** Duration in milliseconds */
  duration: number
  /** Optional metadata attached to the timer */
  data?: T
}

/** Internal timer entry that includes the timeout handle and callback */
interface InternalTimer<T = unknown> extends Timer<T> {
  timeout: NodeJS.Timeout
  callback: () => Promise<void> | void
}

/**
 * Base class for plugins that provides automatic storage cleanup,
 * typed config access, schema support, and a hook for custom cleanup logic.
 *
 * ARCHITECTURE: Each plugin instance handles exactly ONE room.
 * The PluginRegistry creates a new instance from the factory for each room.
 * This means you can safely use `this.context` in all handlers.
 *
 * Plugins can extend this class to get:
 * - Protected `context` property (set automatically by register())
 * - Typed `getConfig()` helper method with default config merging
 * - Automatic storage cleanup when cleanup() is called
 * - Optional `onCleanup()` hook for custom cleanup
 * - Schema support for dynamic form generation
 *
 * @example
 * ```typescript
 * import { z } from "zod"
 *
 * const myConfigSchema = z.object({
 *   enabled: z.boolean(),
 *   setting: z.string(),
 * })
 *
 * type MyPluginConfig = z.infer<typeof myConfigSchema>
 *
 * class MyPlugin extends BasePlugin<MyPluginConfig> {
 *   name = "my-plugin"
 *   version = "1.0.0"
 *   description = "A sample plugin"
 *
 *   // Define the Zod schema for validation
 *   static configSchema = myConfigSchema
 *
 *   // Define default configuration values
 *   static defaultConfig: MyPluginConfig = {
 *     enabled: false,
 *     setting: "default",
 *   }
 *
 *   // Optional: Define UI schema for form generation
 *   getConfigSchema(): PluginConfigSchema {
 *     return {
 *       jsonSchema: z.toJSONSchema(myConfigSchema),
 *       layout: ["enabled", "setting"],
 *       fieldMeta: {
 *         enabled: { type: "boolean", label: "Enable Plugin" },
 *         setting: { type: "string", label: "Setting Value" },
 *       },
 *     }
 *   }
 *
 *   async register(context: PluginContext) {
 *     await super.register(context)
 *
 *     this.on("TRACK_CHANGED", async (data) => {
 *       const config = await this.getConfig()
 *       if (!config?.enabled) return
 *       console.log(`Track changed to: ${data.track.title}`)
 *     })
 *   }
 * }
 *
 * // Export a factory function that accepts optional config overrides
 * export function createMyPlugin(configOverrides?: Partial<MyPluginConfig>): Plugin {
 *   return new MyPlugin(configOverrides)
 * }
 * ```
 */
export abstract class BasePlugin<TConfig = any> implements Plugin {
  abstract name: string
  abstract version: string
  description?: string

  /**
   * Zod schema for config validation.
   * Override in subclass as a static property.
   */
  static readonly configSchema?: z.ZodType<any>

  /**
   * Default configuration values.
   * Override in subclass as a static property.
   */
  static readonly defaultConfig?: Record<string, unknown>

  /**
   * Config overrides passed to the factory function.
   * These are merged with defaults when getDefaultConfig() is called.
   */
  protected configOverrides?: Partial<TConfig>

  /**
   * The plugin context for this room.
   * Set automatically when register() is called.
   */
  protected context: PluginContext | null = null

  /**
   * Internal storage for active timers.
   * Maps timer ID to timer data and handle.
   */
  private readonly timers = new Map<string, InternalTimer<any>>()

  /**
   * Tail of serialized async work started via {@link serialize}.
   * Always settles so a rejection does not stall later work.
   */
  private serializeTail: Promise<void> = Promise.resolve()

  /**
   * Create a new plugin instance with optional config overrides.
   * @param configOverrides - Partial config to merge with defaults
   */
  constructor(configOverrides?: Partial<TConfig>) {
    this.configOverrides = configOverrides
  }

  /**
   * In-memory merged config. `undefined` = not loaded; invalidated on CONFIG_CHANGED.
   * Avoids Redis getPluginConfig on every chat/track hot-path call to getConfig().
   */
  private configCache: TConfig | null | undefined = undefined

  /**
   * Register the plugin for a room.
   * Call super.register(context) first to set up the context.
   */
  async register(context: PluginContext): Promise<void> {
    this.context = context
    this.configCache = undefined
    // Invalidate cache when this plugin's config changes (subclasses may also onConfigChange)
    this.on("CONFIG_CHANGED", (data) => {
      if (data.pluginName === this.name) {
        this.configCache = undefined
      }
    })
    console.log(`[${this.name}] Registered for room ${context.roomId}`)
  }

  /**
   * Run `fn` after any previously serialized work on this instance, including
   * when the previous run rejected. Use this when overlapping event handlers
   * (e.g. `TRACK_CHANGED` plus `POLL_VOTE_CAST`) must not interleave.
   */
  protected serialize<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.serializeTail.then(fn, fn)
    this.serializeTail = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  /**
   * Register an event handler with automatic type inference.
   *
   * This is a convenience method that provides full type safety for event payloads.
   * The handler is automatically bound to `this`.
   *
   * @example
   * ```typescript
   * async register(context: PluginContext) {
   *   await super.register(context)
   *
   *   // Type of 'data' is automatically inferred!
   *   this.on("TRACK_CHANGED", async (data) => {
   *     console.log(data.track.title) // ✓ typed correctly
   *   })
   *
   *   this.on("MESSAGE_RECEIVED", async (data) => {
   *     console.log(data.message.content) // ✓ typed correctly
   *   })
   * }
   * ```
   */
  protected on<K extends keyof PluginLifecycleEvents>(
    event: K,
    handler: (data: SystemEventPayload<K>) => Promise<void> | void,
  ): void {
    if (!this.context) {
      console.warn(`[${this.name}] Cannot register handler for ${event}: context not initialized`)
      return
    }
    // Cast is needed because the handler signature doesn't include `this` binding
    this.context.lifecycle.on(event, handler.bind(this) as PluginLifecycleEvents[K])
  }

  /**
   * Unregister an event handler.
   */
  protected off<K extends keyof PluginLifecycleEvents>(
    event: K,
    handler: (data: SystemEventPayload<K>) => Promise<void> | void,
  ): void {
    if (!this.context) return
    this.context.lifecycle.off(event, handler.bind(this) as PluginLifecycleEvents[K])
  }

  /**
   * Register a handler for when THIS plugin's config changes.
   * Automatically filters CONFIG_CHANGED events to only this plugin's changes.
   *
   * @example
   * ```typescript
   * this.onConfigChange(async (data) => {
   *   const wasEnabled = data.previousConfig?.enabled === true
   *   const isEnabled = data.config?.enabled === true
   *   if (!wasEnabled && isEnabled) {
   *     console.log("Plugin was just enabled!")
   *   }
   * })
   * ```
   */
  protected onConfigChange(
    handler: (data: {
      roomId: string
      pluginName: string
      config: Record<string, unknown>
      previousConfig: Record<string, unknown>
    }) => Promise<void> | void,
  ): void {
    this.on("CONFIG_CHANGED", async (data) => {
      // Only handle config changes for this plugin
      if (data.pluginName === this.name) {
        await handler(data)
      }
    })
  }

  /**
   * Emit a custom plugin event to the frontend.
   *
   * Events are automatically namespaced as `PLUGIN:{pluginName}:{eventName}`
   * and broadcast to all clients in the room via Socket.IO.
   *
   * @example
   * ```typescript
   * // Define your event types for type safety
   * interface MyPluginEvents {
   *   WORD_DETECTED: { word: string; userId: string }
   * }
   *
   * // Emit with full type safety
   * await this.emit<MyPluginEvents["WORD_DETECTED"]>("WORD_DETECTED", {
   *   word: "hello",
   *   userId: "user123",
   * })
   *
   * // Frontend receives: PLUGIN:my-plugin:WORD_DETECTED
   * ```
   *
   * Contributors may pass `{ invalidatesUserState: false }` to skip the
   * room-wide `USER_GAME_STATE_INVALIDATED` refetch (ADR 0154).
   */
  protected async emit<T extends Record<string, unknown>>(
    eventName: string,
    data: T,
    options?: { invalidatesUserState?: boolean },
  ): Promise<void> {
    if (!this.context) {
      console.warn(`[${this.name}] Cannot emit event: context not initialized`)
      return
    }
    await this.context.api.emit(eventName, data, options)
  }

  // ============================================================================
  // Game Session / Inventory accessors
  // ============================================================================

  /**
   * Convenience accessor for the game session API. Throws if the plugin has
   * not yet been registered.
   */
  protected get game(): GameSessionPluginAPI {
    if (!this.context) {
      throw new Error(`[${this.name}] context not initialised; call super.register first`)
    }
    return this.context.game
  }

  /**
   * Convenience accessor for the inventory API. Throws if the plugin has not
   * yet been registered.
   */
  protected get inventory(): InventoryPluginAPI {
    if (!this.context) {
      throw new Error(`[${this.name}] context not initialised; call super.register first`)
    }
    return this.context.inventory
  }

  /**
   * Convenience accessor for the personas API.
   */
  protected get personas(): PersonasPluginAPI {
    if (!this.context) {
      throw new Error(`[${this.name}] context not initialised; call super.register first`)
    }
    return this.context.personas
  }

  /**
   * Optional handler invoked when a user uses an inventory item whose
   * `definition.sourcePlugin` matches this plugin. Override to apply effects.
   *
   * Returning `{ consumed: true }` causes the core to decrement the item's
   * quantity (and remove the stack when it reaches zero).
   *
   * The base implementation returns a "not handled" result so that subclasses
   * which don't define items can leave it untouched.
   */
  async onItemUsed(
    _userId: string,
    _item: InventoryItem,
    _definition: ItemDefinition,
    _context?: unknown,
  ): Promise<ItemUseResult> {
    return { success: false, consumed: false, message: `${this.name} has no item handler` }
  }

  /**
   * Optional chat transform. Default: no change (return `null`).
   * @see `PluginRegistry.transformChatMessage`
   */
  async transformChatMessage(
    _roomId: string,
    _message: ChatMessage,
  ): Promise<ChatMessageTransformResult> {
    return null
  }

  /**
   * Queue writes to commit before `QUEUE_CHANGED`. Default: none.
   * Override to return enqueues; do not call `addToTrackQueue` from here.
   */
  async collectQueueFollowUps(_roomId: string): Promise<QueueFollowUp[]> {
    return []
  }

  /** Owner finished applying a follow-up this plugin proposed. Default: no-op. */
  async onQueueFollowUpResult(_result: QueueFollowUpResult): Promise<void> {}

  // ============================================================================
  // Timer Management
  // ============================================================================

  /** Durable schedule handlers keyed by kind (ADR 0190). */
  private scheduledHandlers: Map<
    string,
    (payload: unknown, scheduleId: string) => Promise<void> | void
  > = new Map()

  /**
   * Register a handler for durable schedules of a given kind (ADR 0190).
   * Prefer this over `startTimer` for anything that must survive restarts.
   *
   * @example
   * ```typescript
   * this.onScheduled("auto-advance", async (payload) => {
   *   await this.advanceRound()
   * })
   * await this.schedule({ id: "round-advance", kind: "auto-advance", durationMs: 30_000 })
   * ```
   */
  protected onScheduled(
    kind: string,
    handler: (payload: unknown, scheduleId: string) => Promise<void> | void,
  ): void {
    this.scheduledHandlers.set(kind, handler)
  }

  /** Playback-anchored schedule revision handler (ADR 0196). */
  private scheduleRevisedHandler:
    | ((revision: PluginScheduleRevision) => Promise<void> | void)
    | null = null

  /**
   * Observe playback-anchored schedules pausing, resuming, moving, or being
   * cancelled (ADR 0196). Use it to keep countdown UI in step with playback.
   */
  protected onScheduleRevised(
    handler: (revision: PluginScheduleRevision) => Promise<void> | void,
  ): void {
    this.scheduleRevisedHandler = handler
  }

  /**
   * Schedule a durable callback via `context.schedule` (ADR 0190).
   * Survives process restarts; only one dyno claims each firing.
   * Pass `anchor` to count playback time instead of wall time (ADR 0196).
   */
  protected async schedule(params: {
    id: string
    kind: string
    at?: number | null
    durationMs?: number | null
    anchor?: PluginScheduleAnchor | null
    payload?: unknown
  }): Promise<
    | { ok: true; fireAt: number; anchored?: boolean; paused?: boolean }
    | { ok: false; message: string }
  > {
    if (!this.context) {
      return { ok: false, message: "Plugin context is not available" }
    }
    return this.context.schedule.schedule(params)
  }

  /**
   * Schedule many durable callbacks in one Redis pipeline (ADR 0190).
   */
  protected async scheduleMany(
    params: readonly {
      id: string
      kind: string
      at?: number | null
      durationMs?: number | null
      anchor?: PluginScheduleAnchor | null
      payload?: unknown
    }[],
  ): Promise<
    (
      | { ok: true; fireAt: number; anchored?: boolean; paused?: boolean }
      | { ok: false; message: string }
    )[]
  > {
    if (!this.context) {
      return params.map(() => ({ ok: false, message: "Plugin context is not available" }))
    }
    return this.context.schedule.scheduleMany(params)
  }

  /**
   * Cancel a durable schedule (ADR 0190).
   */
  protected async cancelSchedule(id: string): Promise<boolean> {
    if (!this.context) return false
    return this.context.schedule.cancelSchedule(id)
  }

  /**
   * Cancel many durable schedules in one Redis pipeline (ADR 0190).
   */
  protected async cancelMany(ids: readonly string[]): Promise<number> {
    if (!this.context || ids.length === 0) return 0
    return this.context.schedule.cancelMany(ids)
  }

  /**
   * Invoked by PluginRegistry when a claimed schedule fires (ADR 0190).
   */
  async handleScheduled(kind: string, payload: unknown, scheduleId: string): Promise<void> {
    const handler = this.scheduledHandlers.get(kind)
    if (!handler) {
      console.warn(`[${this.name}] No onScheduled handler for kind "${kind}"`)
      return
    }
    try {
      await handler(payload, scheduleId)
    } catch (error) {
      console.error(`[${this.name}] Scheduled handler error for "${kind}":`, error)
    }
  }

  /**
   * Invoked by PluginRegistry when an anchored schedule is revised (ADR 0196).
   */
  async handleScheduleRevised(revision: PluginScheduleRevision): Promise<void> {
    if (!this.scheduleRevisedHandler) return
    try {
      await this.scheduleRevisedHandler(revision)
    } catch (error) {
      console.error(`[${this.name}] Schedule revision handler error:`, error)
    }
  }

  /**
   * Start an **in-memory** timer. Prefer {@link schedule} for anything longer
   * than a few seconds or that must survive restarts / multi-dyno (ADR 0190).
   * `startTimer` is appropriate only for short, disposable UI timing.
   *
   * If a timer with the same ID already exists, it will be cleared first.
   *
   * @param id - Unique identifier for this timer
   * @param config - Timer configuration including duration, callback, and optional data
   *
   * @example
   * ```typescript
   * // Simple timer (prefer this.schedule for durable work)
   * this.startTimer("skip-countdown", {
   *   duration: 30000,
   *   callback: async () => {
   *     await this.skipTrack()
   *   }
   * })
   *
   * // Timer with metadata
   * this.startTimer<{ trackId: string }>("track-timer", {
   *   duration: 60000,
   *   callback: () => console.log("Timer expired"),
   *   data: { trackId: "abc123" }
   * })
   * ```
   */
  protected startTimer<T = unknown>(id: string, config: TimerConfig<T>): void {
    // Clear existing timer with same ID if present
    this.clearTimer(id)

    const startTime = Date.now()

    const timeout = setTimeout(async () => {
      try {
        await config.callback()
      } catch (error) {
        console.error(`[${this.name}] Timer callback error for "${id}":`, error)
      } finally {
        // Only remove our own entry. A callback that re-arms the same id via
        // startTimer must keep the new handle (otherwise clearTimer becomes a
        // no-op and the orphaned timeout still fires — e.g. auto-shop reset).
        const current = this.timers.get(id)
        if (current?.timeout === timeout) {
          this.timers.delete(id)
        }
      }
    }, config.duration)

    this.timers.set(id, {
      id,
      startTime,
      duration: config.duration,
      data: config.data,
      timeout,
      callback: config.callback,
    })

    console.log(`[${this.name}] Started timer "${id}" for ${config.duration}ms`)
  }

  /**
   * Clear a specific timer by ID.
   *
   * @param id - The timer ID to clear
   * @returns `true` if a timer was found and cleared, `false` otherwise
   *
   * @example
   * ```typescript
   * if (this.clearTimer("skip-countdown")) {
   *   console.log("Countdown cancelled")
   * }
   * ```
   */
  protected clearTimer(id: string): boolean {
    const timer = this.timers.get(id)
    if (timer) {
      clearTimeout(timer.timeout)
      this.timers.delete(id)
      console.log(`[${this.name}] Cleared timer "${id}"`)
      return true
    }
    return false
  }

  /**
   * Clear all active timers for this plugin instance.
   *
   * @example
   * ```typescript
   * // In cleanup or when disabling plugin
   * this.clearAllTimers()
   * ```
   */
  protected clearAllTimers(): void {
    this.timers.forEach((timer, id) => {
      clearTimeout(timer.timeout)
      console.log(`[${this.name}] Cleared timer "${id}"`)
    })
    this.timers.clear()
  }

  /**
   * Get information about a specific timer.
   *
   * @param id - The timer ID to look up
   * @returns Timer information or `null` if not found
   *
   * @example
   * ```typescript
   * const timer = this.getTimer<{ trackId: string }>("track-timer")
   * if (timer) {
   *   console.log(`Timer for track ${timer.data?.trackId} started at ${timer.startTime}`)
   * }
   * ```
   */
  protected getTimer<T = unknown>(id: string): Timer<T> | null {
    const timer = this.timers.get(id)
    if (!timer) return null

    // Return timer info without the internal handle and callback
    return {
      id: timer.id,
      startTime: timer.startTime,
      duration: timer.duration,
      data: timer.data as T,
    }
  }

  /**
   * Get all active timers for this plugin instance.
   *
   * @returns Array of timer information objects
   *
   * @example
   * ```typescript
   * const timers = this.getAllTimers()
   * console.log(`${timers.length} active timers`)
   * ```
   */
  protected getAllTimers(): Timer[] {
    return Array.from(this.timers.values()).map((timer) => ({
      id: timer.id,
      startTime: timer.startTime,
      duration: timer.duration,
      data: timer.data,
    }))
  }

  /**
   * Reset a timer, restarting it from the beginning with its original configuration.
   *
   * @param id - The timer ID to reset
   * @returns `true` if the timer was found and reset, `false` otherwise
   *
   * @example
   * ```typescript
   * // User activity detected, reset the inactivity timer
   * this.resetTimer("inactivity-timeout")
   * ```
   */
  protected resetTimer(id: string): boolean {
    const timer = this.timers.get(id)
    if (!timer) return false

    // Clear the existing timeout
    clearTimeout(timer.timeout)

    // Restart with the same configuration
    this.startTimer(id, {
      duration: timer.duration,
      callback: timer.callback,
      data: timer.data,
    })

    return true
  }

  /**
   * Get the remaining time for a specific timer.
   *
   * @param id - The timer ID to check
   * @returns Remaining milliseconds, `0` if expired, or `null` if timer not found
   *
   * @example
   * ```typescript
   * const remaining = this.getTimerRemaining("skip-countdown")
   * if (remaining !== null) {
   *   console.log(`${Math.ceil(remaining / 1000)} seconds remaining`)
   * }
   * ```
   */
  protected getTimerRemaining(id: string): number | null {
    const timer = this.timers.get(id)
    if (!timer) return null

    const elapsed = Date.now() - timer.startTime
    const remaining = timer.duration - elapsed
    return Math.max(0, remaining)
  }

  /**
   * Immediately invoke a timer's callback (e.g. Game Studio / tests) and remove it
   * without waiting for `duration`. Does not affect other timers.
   *
   * @returns `true` if a timer with this id existed and was fired
   */
  fireTimer(id: string): boolean {
    const timer = this.timers.get(id)
    if (!timer) return false

    clearTimeout(timer.timeout)
    this.timers.delete(id)

    void (async () => {
      try {
        await timer.callback()
      } catch (error) {
        console.error(`[${this.name}] Timer callback error for "${id}" (fireTimer):`, error)
      }
    })()

    return true
  }

  /**
   * Fire every pending timer once (ids snapshotted at call time). Useful for sandbox / tests.
   * Callbacks that reschedule will create new timers that are not fired in this pass.
   *
   * @returns How many timers were fired
   */
  fireAllTimers(): number {
    const ids = [...this.timers.keys()]
    let fired = 0
    for (const id of ids) {
      if (this.fireTimer(id)) fired += 1
    }
    return fired
  }

  /**
   * Get the merged default config (static defaults + factory overrides).
   * Override this if you need custom default config logic.
   */
  getDefaultConfig(): Record<string, unknown> | undefined {
    const ctor = this.constructor as typeof BasePlugin
    if (!ctor.defaultConfig) return undefined
    return { ...ctor.defaultConfig, ...this.configOverrides } as Record<string, unknown>
  }

  /**
   * Get the UI schema for form generation.
   * Override in subclass to enable dynamic form rendering.
   * Returns undefined by default (no dynamic form).
   */
  getConfigSchema?(): PluginConfigSchema

  /**
   * Get the component schema for UI rendering.
   * Override in subclass to define declarative UI components.
   * Returns undefined by default (no components).
   *
   * @example
   * ```typescript
   * getComponentSchema(): PluginComponentSchema {
   *   return {
   *     components: [
   *       {
   *         id: "leaderboard-button",
   *         type: "button",
   *         area: "userList",
   *         label: "Leaderboard",
   *         opensModal: "leaderboard-modal"
   *       },
   *       {
   *         id: "leaderboard-modal",
   *         type: "modal",
   *         area: "userList",
   *         title: "Word Leaderboard",
   *         children: [...]
   *       }
   *     ],
   *     storeKeys: ["usersLeaderboard"]
   *   }
   * }
   * ```
   */
  getComponentSchema?(): PluginComponentSchema

  /**
   * Get the current component state for hydration.
   * Called when a user joins a room to populate component stores.
   * Override in subclass if your plugin has UI components.
   *
   * @example
   * ```typescript
   * async getComponentState(): Promise<PluginComponentState> {
   *   if (!this.context) return {}
   *   return {
   *     usersLeaderboard: await this.context.storage.zrangeWithScores("leaderboard", 0, -1),
   *     totalCount: await this.context.storage.get("total-count")
   *   }
   * }
   * ```
   */
  async getComponentState(): Promise<PluginComponentState> {
    return {}
  }

  /**
   * Get the plugin's configuration for the current room.
   * Merges stored config with defaults: stored values take precedence.
   * Returns null if no context, or defaults if no stored config.
   * Results are cached in-memory until CONFIG_CHANGED for this plugin.
   */
  protected async getConfig(): Promise<TConfig | null> {
    if (!this.context) return null
    if (this.configCache !== undefined) return this.configCache

    const stored = await this.context.api.getPluginConfig(this.context.roomId, this.name)
    const defaults = this.getDefaultConfig() as TConfig | undefined

    // If no stored config and no defaults, return null
    if (!stored && !defaults) {
      this.configCache = null
      return null
    }

    // If no stored config, return defaults
    if (!stored) {
      this.configCache = defaults ?? null
      return this.configCache
    }

    // If no defaults, return stored
    if (!defaults) {
      this.configCache = stored as TConfig
      return this.configCache
    }

    // Merge: stored config takes precedence over defaults
    this.configCache = { ...defaults, ...stored } as TConfig
    return this.configCache
  }

  /** Seed the config cache after a direct `setPluginConfig`, which emits no CONFIG_CHANGED. */
  protected primeConfigCache(config: TConfig | null): void {
    this.configCache = config
  }

  /**
   * Cleanup plugin resources and storage.
   * Automatically clears all timers, cleans up plugin storage, and calls onCleanup() if defined.
   */
  async cleanup(): Promise<void> {
    if (!this.context) {
      return
    }

    console.log(`[${this.name}] Running cleanup for room ${this.context.roomId}`)

    // Clear all active timers
    this.clearAllTimers()
    this.configCache = undefined

    // Cleanup storage (removes all keys for this plugin in this room)
    if (this.context.storage) {
      await (this.context.storage as any).cleanup?.()
    }

    // Unregister plugin personas and strip assignments
    try {
      await this.context.personas.unregisterPersonas()
    } catch (err) {
      console.error(`[${this.name}] Failed to unregister personas:`, err)
    }

    // Call custom cleanup hook if defined
    await this.onCleanup?.()

    this.context = null
  }

  /**
   * Optional hook for plugins to implement custom cleanup logic.
   * Called automatically by cleanup().
   */
  protected async onCleanup?(): Promise<void>

  /**
   * Optional method to augment playlist items with plugin-specific metadata.
   * Override this method to add custom data to playlist items at read-time.
   *
   * @param items - Array of playlist items to augment
   * @returns Array of augmentation data objects, one per item (in same order)
   *
   * @example
   * ```typescript
   * async augmentPlaylistBatch(items: QueueItem[]): Promise<PluginAugmentationData[]> {
   *   if (!this.context) return items.map(() => ({}))
   *   return new TrackAnnotations({
   *     storage: this.context.storage,
   *     api: this.context.queue,
   *     roomId: this.context.roomId,
   *     pluginName: this.name,
   *   }).enrichQueueItems(items)
   * }
   * ```
   */
  async augmentPlaylistBatch?(items: QueueItem[]): Promise<PluginAugmentationData[]>

  /**
   * Optional method to augment queued tracks at read-time (INIT / QUEUE_CHANGED).
   */
  async augmentQueueBatch?(items: QueueItem[]): Promise<PluginAugmentationData[]>

  /**
   * Optional method to augment now playing track with plugin-specific metadata and style hints.
   * Override this method to add custom data and style modifications to the now playing track.
   *
   * @param item - The currently playing track
   * @returns Augmentation data including optional style hints
   *
   * @example
   * ```typescript
   * async augmentNowPlaying(item: QueueItem): Promise<PluginAugmentationData> {
   *   if (!this.context) return {}
   *   const [data] = await new TrackAnnotations({
   *     storage: this.context.storage,
   *     api: this.context.queue,
   *     roomId: this.context.roomId,
   *     pluginName: this.name,
   *   }).enrichQueueItems([item])
   *   if (!data.skipped) return {}
   *   return {
   *     ...data,
   *     styles: { title: { textDecoration: 'line-through', opacity: 0.7 } },
   *   }
   * }
   * ```
   */
  async augmentNowPlaying?(item: QueueItem): Promise<PluginAugmentationData>

  /**
   * Look up a layout action by name when it declares `configImport` (ADR 0075).
   */
  protected findConfigImportAction(action: string): PluginActionElement | null {
    const layout = this.getConfigSchema?.()?.layout
    if (!layout) return null
    for (const item of layout) {
      if (typeof item === "string") continue
      if (item.type !== "action") continue
      const el = item as PluginActionElement
      if (el.action === action && el.configImport) return el
    }
    return null
  }

  /**
   * Parse pasted text into config rows for a `configImport` action.
   * Plugins that declare `configImport` must override this.
   */
  protected parseConfigImportRows(
    action: string,
    _rawText: string,
  ): { ok: true; rows: Record<string, unknown>[] } | { ok: false; message: string } {
    return { ok: false, message: `No config import parser for action: ${action}` }
  }

  /** Merge parsed rows onto an existing array field value. */
  protected mergeConfigImportRows(
    existing: unknown,
    rows: Record<string, unknown>[],
    mode: ConfigImportMode,
  ): Record<string, unknown>[] {
    const current = Array.isArray(existing) ? (existing as Record<string, unknown>[]) : []
    return mode === "replace" ? rows : [...current, ...rows]
  }

  /**
   * Parse + merge for a `configImport` action without touching Redis.
   * Used by the dry-run HTTP API and by {@link runConfigImportAction}.
   */
  applyConfigImport(input: {
    action: string
    rawText: string
    mode: string
    existingValue?: unknown
  }): PluginConfigImportResponse {
    const element = this.findConfigImportAction(input.action)
    if (!element?.configImport) {
      return { success: false, message: `Unknown config import action: ${input.action}` }
    }

    const allowed = element.configImport.modes?.length
      ? element.configImport.modes
      : (["append"] as ConfigImportMode[])
    const mode = input.mode as ConfigImportMode
    if (!allowed.includes(mode)) {
      return { success: false, message: `Invalid import mode: ${input.mode}` }
    }

    const rawText = typeof input.rawText === "string" ? input.rawText : ""
    if (!rawText.trim()) {
      return { success: false, message: "Paste is empty." }
    }

    const parsed = this.parseConfigImportRows(input.action, rawText)
    if (!parsed.ok) return { success: false, message: parsed.message }
    if (parsed.rows.length === 0) {
      return { success: false, message: "No items found in paste." }
    }

    const value = this.mergeConfigImportRows(input.existingValue, parsed.rows, mode)
    const count = parsed.rows.length
    const message =
      mode === "replace"
        ? `Replaced with ${count} item${count === 1 ? "" : "s"}`
        : `Appended ${count} item${count === 1 ? "" : "s"}`

    return { success: true, value, count, message }
  }

  /**
   * Live room path: admin-gated parse + merge + `setPluginConfig` for a `configImport` action.
   */
  protected async runConfigImportAction(
    action: string,
    initiator?: PluginActionInitiator,
    params?: Record<string, unknown>,
  ): Promise<PluginActionResult> {
    const admin = await this.requireRoomAdminForAction(initiator)
    if (!admin.ok) return admin.result
    if (!this.context) {
      return { success: false, message: "Plugin not initialized" }
    }

    const element = this.findConfigImportAction(action)
    if (!element?.configImport) {
      return { success: false, message: `Unknown config import action: ${action}` }
    }

    const sourceParam = element.configImport.sourceParam ?? "rawText"
    const rawText = typeof params?.[sourceParam] === "string" ? (params[sourceParam] as string) : ""
    const mode = typeof params?.mode === "string" ? params.mode : ""

    const config = (await this.getConfig()) as Record<string, unknown> | null
    const existingValue = config?.[element.configImport.targetField]
    const applied = this.applyConfigImport({
      action,
      rawText,
      mode,
      existingValue,
    })
    if (!applied.success) {
      return { success: false, message: applied.message }
    }

    const nextConfig = { ...(config ?? {}), [element.configImport.targetField]: applied.value }
    await this.context.api.setPluginConfig(this.context.roomId, this.name, nextConfig)
    // Include configPatch so open admin forms can sync (ADR 0068 private fields
    // are not pushed via ROOM_SETTINGS_UPDATED).
    return {
      success: true,
      message: applied.message,
      configPatch: { [element.configImport.targetField]: applied.value },
    }
  }

  protected async requireRoomAdminForAction(
    initiator?: PluginActionInitiator,
  ): Promise<{ ok: true } | { ok: false; result: { success: false; message: string } }> {
    if (!this.context) {
      return { ok: false, result: { success: false, message: "Plugin not initialized" } }
    }
    const userId = initiator?.userId?.trim()
    if (!userId) {
      return { ok: false, result: { success: false, message: "Admin required" } }
    }
    const isAdmin = await this.context.api.isRoomAdmin(this.context.roomId, userId)
    if (!isAdmin) {
      return { ok: false, result: { success: false, message: "Admin required" } }
    }
    return { ok: true }
  }

  /**
   * Execute a plugin action triggered from the admin config UI.
   * Override this method to handle custom actions defined in getConfigSchema().
   * Default handles `configImport` actions via {@link runConfigImportAction}.
   *
   * @param action - The action identifier from PluginActionElement
   * @param initiator - When invoked from the admin room socket, the acting user (server-derived; not from the client payload)
   * @param params - Optional values from admin UI `formFields` (when defined on the action)
   * @returns Result with success status and optional message
   *
   * @example
   * ```typescript
   * async executeAction(action: string, initiator?: PluginActionInitiator, params?: Record<string, unknown>): Promise<{ success: boolean; message?: string }> {
   *   if (action === 'resetLeaderboards') {
   *     await this.clearAllLeaderboards()
   *     return { success: true, message: 'Leaderboards reset successfully' }
   *   }
   *   return super.executeAction(action, initiator, params)
   * }
   * ```
   */
  async executeAction(
    action: string,
    initiator?: PluginActionInitiator,
    params?: Record<string, unknown>,
  ): Promise<PluginActionResult> {
    if (this.findConfigImportAction(action)) {
      return this.runConfigImportAction(action, initiator, params)
    }
    return { success: false, message: `Unknown action: ${action}` }
  }
}

/**
 * True when a plugin provides a real chat transform (not BasePlugin's inherited no-op).
 * Plain objects / non-BasePlugin implementations with a transform method also qualify.
 */
export function pluginImplementsChatTransform(plugin: Plugin): boolean {
  if (typeof plugin.transformChatMessage !== "function") return false
  return plugin.transformChatMessage !== BasePlugin.prototype.transformChatMessage
}
