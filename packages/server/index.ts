import { createAdapter } from "@socket.io/redis-adapter"
import cookieParser from "cookie-parser"
import session from "express-session"
import { RedisStore } from "connect-redis"
import cors from "cors"
import express from "express"
import { createServer as createHttpServer } from "http"
import { Server as SocketIoServer } from "socket.io"
import {
  AppContext,
  CreateServerConfig,
  PlaybackControllerAdapterConfig,
  SimpleCache,
  User,
  Plugin,
} from "@repo/types"
import { createAppContext, initializeRedisContext } from "./lib/context"
import { createContextMiddleware } from "./lib/contextMiddleware"
import { createRedisSimpleCache } from "./lib/redisSimpleCache"
import { JobService } from "./services/JobService"
import { SESSION_MAX_AGE } from "./lib/constants"

import { bindPubSubHandlers } from "./pubSub/handlers"
import {
  createRoomsController,
  create,
  deleteRoom,
  findRoom,
  findRooms,
  findAllRooms,
} from "./controllers/roomsController"

import { createActivityController } from "./controllers/activityController"
import { createAdminController } from "./controllers/adminController"
import { createAuthController, me, logout } from "./controllers/authController"
import { createDJController } from "./controllers/djController"
import { createPollController } from "./controllers/pollController"
import { createFeedbackController } from "./controllers/feedbackController"
import { createLobbyController } from "./controllers/lobbyController"
import { createMessageController } from "./controllers/messageController"
import {
  getPluginSchemas,
  getPluginSchema,
  previewPluginConfigImport,
  getPluginComponentStates,
  getPluginComponentState,
} from "./controllers/pluginsController"
import { controlPlayback, getPlaybackControls } from "./controllers/playbackControlController"
import { exportRoom } from "./controllers/exportController"
import { streamHealth } from "./controllers/streamHealthController"
import { deviceActiveSegment, deviceNowPlaying, deviceRooms } from "./controllers/deviceIngressController"
import { getImage } from "./operations/data"
import { getTrackPreviewByPreviewId, PREVIEW_TTL_SEC } from "./operations/data/trackPreviews"
import { upload, uploadImages, uploadArtwork, chatImagesUploadMiddleware, artworkUploadMiddleware } from "./controllers/imageController"
import {
  presignMusicUploadHandler,
  completeMusicUploadHandler,
  failMusicUploadHandler,
} from "./controllers/musicUploadController"
import {
  presignVoicemailHandler,
  completeVoicemailHandler,
} from "./controllers/voicemailController"
import { createConsoleAuthHandlers } from "./controllers/consoleAuthController"
import { getTrackStatsHandler } from "./controllers/trackStatsController"
import { getPublicReadyShowById, getPublicReadyShows } from "./routes/publicSchedulingRoutes"
import { createSchedulingRouter, getSchedulingShowByIdHandler } from "./routes/schedulingRouter"
import { createMapsRouter } from "./routes/mapsRouter"
import {
  mapAssetStatusHandler,
  publishMapAssetHandler,
} from "./controllers/mapAssetsController"
import {
  confirmNewsletterHandler,
  confirmNewsletterPageHandler,
  createNewsletterRouter,
  handleSesSnsWebhook,
  newsletterFormTokenHandler,
  subscribeNewsletterHandler,
  unsubscribeNewsletterHandler,
} from "./routes/newsletterRouter"
import { schedulingShowReadAuth } from "./middleware/schedulingShowReadAuth"
import { clearRoomOnlineUsers } from "./operations/data"
import { SocketWithContext } from "./lib/socketWithContext"
import { PluginArtifactsAPI, PluginRegistry } from "./lib/plugins"
import { GameSessionService } from "./services/GameSessionService"
import { InventoryService } from "./services/InventoryService"

declare module "express-session" {
  interface Session {
    user?: User
    roomId?: string
  }
}

const PORT = Number(process.env.PORT ?? 3000)

/** Comma-separated extra browser origins (e.g. local-remote on a custom bind). */
function parseCorsOriginList(envVal: string | undefined): string[] {
  if (!envVal?.trim()) return []
  return envVal
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
}

const LOCAL_REMOTE_CORS_ORIGINS = [
  "http://127.0.0.1:9876",
  "http://localhost:9876",
  ...parseCorsOriginList(process.env.LOCAL_REMOTE_URL),
]

export class RadioRoomServer {
  private readonly io: SocketIoServer
  sessionStore: RedisStore
  private readonly app: express.Express
  private readonly sessionMiddleware: express.RequestHandler
  private readonly httpServer: ReturnType<typeof createHttpServer>
  private readonly _onStart: () => void = () => {}
  private readonly playbackControllers: CreateServerConfig["playbackControllers"]
  readonly cache: SimpleCache
  private readonly context: AppContext
  private readonly jobService: JobService
  private pluginRegistry: PluginRegistry
  private pendingPlugins: (() => Plugin)[] = []

  constructor(
    config: CreateServerConfig = {
      cacheImplementation: undefined,
      playbackControllers: [],
      REDIS_URL: process.env.REDIS_URL ?? "redis://localhost:6379",
      ENVIRONMENT: process.env.ENVIRONMENT as "production" | "development",
      DOMAIN: "localhost",
    },
  ) {
    this.playbackControllers = config.playbackControllers ?? []

    // Create context with adapters and jobs
    this.context = createAppContext({
      redisUrl: config.REDIS_URL ?? "redis://localhost:6379",
      apiUrl: config.API_URL,
    })

    this.cache =
      config.cacheImplementation ?? createRedisSimpleCache(this.context.redis.pubClient)
    this.context.cache = this.cache

    // Initialize JobService
    this.jobService = new JobService(this.context)

    // Add jobService to context so it's accessible everywhere
    this.context.jobService = this.jobService

    // PluginRegistry will be initialized in start() after io is created

    this.sessionStore = new RedisStore({ client: this.context.redis.pubClient, prefix: "s:" })

    this.sessionMiddleware = session({
      store: this.sessionStore,
      resave: true, // required: force lightweight session keep alive (touch)
      saveUninitialized: false, // recommended: only save session when data exists
      proxy: true,
      cookie: {
        maxAge: SESSION_MAX_AGE, // 90 days — Redis memory; guest userId lives in localStorage (ADR 0058)
        secure: config.ENVIRONMENT === "production",
        httpOnly: false,
        // Don't set domain for loopback addresses (127.0.0.1) - let browser handle it
        domain: config.ENVIRONMENT === "production" ? config.DOMAIN : undefined,
        path: "/",
        // SameSite=Lax allows cookies on top-level navigations (like OAuth redirects)
        sameSite: "lax",
      },
      secret: process.env.SESSION_SECRET ?? "secret",
    })

    const requireAdmin = config.requireAdmin
    const noopMiddleware: express.RequestHandler = (_req, _res, next) => next()

    this.app = express()
      .set("trust proxy", 1)
      .use(express.static(__dirname + "/public"))
      .use(
        cors({
          origin: [
            "http://127.0.0.1:8000",
            "http://localhost:8000",
            "http://127.0.0.1:8001",
            "http://localhost:8001",
            "http://ross.local:8000",
            "https://listen.show",
            "https://www.listen.show",
            "https://listeningroom.club",
            "https://www.listeningroom.club",
            ...(process.env.NEWSLETTER_SUBSCRIBE_ORIGINS
              ? process.env.NEWSLETTER_SUBSCRIBE_ORIGINS.split(",")
                  .map((s) => s.trim())
                  .filter(Boolean)
              : []),
            ...(process.env.SCHEDULER_URL ? [process.env.SCHEDULER_URL] : []),
            ...(process.env.MAPS_URL ? [process.env.MAPS_URL] : []),
            ...LOCAL_REMOTE_CORS_ORIGINS,
          ],
          credentials: true,
        }),
      )

    if (config.platformAuthHandler) {
      this.app.all(config.platformAuthHandler.path, config.platformAuthHandler.handler)
    }

    // SES bounce/complaint notifications arrive via SNS, which uses
    // Content-Type: text/plain; parse the raw body in the handler.
    this.app.post(
      "/api/newsletter/webhooks/ses",
      express.text({ type: "*/*" }),
      handleSesSnsWebhook,
    )

    this.app
      .use(cookieParser())
      .use(this.sessionMiddleware)
      .use(createContextMiddleware(this.context))
      // Map art publish needs a raw body before express.json (ADR 0263).
      .get("/api/maps/assets", requireAdmin ?? noopMiddleware, mapAssetStatusHandler)
      .post(
        "/api/maps/assets",
        requireAdmin ?? noopMiddleware,
        express.raw({ type: "*/*", limit: "20mb" }),
        publishMapAssetHandler,
      )
      // 1 MB so an 800 KB trip map JSON body is accepted (ADR 0215 / 0263).
      .use(express.json({ limit: "1mb" }))
    const consoleAuth = createConsoleAuthHandlers(this.context)
    this.app.post("/api/console-auth/handoff", requireAdmin ?? noopMiddleware, consoleAuth.handoff)
    this.app.post("/api/console-auth/redeem", consoleAuth.redeem)
    this.app.get("/api/console-auth/services", requireAdmin ?? noopMiddleware, consoleAuth.services)
    this.app
      .get("/me", me)
      .get("/rooms/", requireAdmin ?? noopMiddleware, findRooms)
      .get("/rooms/all", findAllRooms)
      .get("/rooms/:id", findRoom)
      .post("/rooms", requireAdmin ?? noopMiddleware, create)
      .delete("/rooms/:id", requireAdmin ?? noopMiddleware, deleteRoom)
      .get("/rooms/:id/playback", requireAdmin ?? noopMiddleware, getPlaybackControls)
      .post("/rooms/:id/playback", requireAdmin ?? noopMiddleware, controlPlayback)
      .post("/logout", logout)
      .get("/debug/jobs", (req, res) => {
        const status = this.jobService.getJobStatus()
        res.json({
          totalJobs: status.length,
          jobs: status,
        })
      })
      // Plugin schema endpoints
      .get("/api/plugins", getPluginSchemas)
      .get("/api/plugins/:pluginName/schema", getPluginSchema)
      .post(
        "/api/plugins/:pluginName/config-import",
        requireAdmin ?? noopMiddleware,
        previewPluginConfigImport,
      )
      // Plugin component state endpoints
      .get("/api/rooms/:roomId/plugins/components", getPluginComponentStates)
      .get("/api/rooms/:roomId/plugins/:pluginName/components", getPluginComponentState)
      // Room export endpoint
      .get("/api/rooms/:roomId/export", exportRoom)
      // Published-show track history stats
      .get("/api/rooms/:roomId/track-stats", getTrackStatsHandler)
      // Room image upload endpoint (HTTP multipart)
      .post("/api/rooms/:roomId/images", chatImagesUploadMiddleware, uploadImages)
      // Room artwork upload endpoint (admin-only, single file)
      .post("/api/rooms/:roomId/artwork", artworkUploadMiddleware, uploadArtwork)
      // Music upload presign + lifecycle (Uploader persona required)
      .post("/api/rooms/:roomId/music-uploads/presign", presignMusicUploadHandler)
      .post("/api/rooms/:roomId/music-uploads/complete", completeMusicUploadHandler)
      .post("/api/rooms/:roomId/music-uploads/fail", failMusicUploadHandler)
      // Public voicemail upload (ADR 0212): presign + HeadObject-confirmed complete.
      .post("/api/voicemails/presign", presignVoicemailHandler)
      .post("/api/voicemails/complete", completeVoicemailHandler)
      // Room image retrieval endpoint
      .get("/api/rooms/:roomId/images/:imageId", async (req, res) => {
        const { roomId, imageId } = req.params
        const context = (req as any).context as AppContext

        const imageData = await getImage({ roomId, imageId, context })

        if (!imageData) {
          return res.status(404).json({ error: "Image not found" })
        }

        // ADR 0186: prefer CDN redirect; serve legacy Redis blobs during cutover
        if (imageData.url) {
          return res.redirect(302, imageData.url)
        }
        if (!imageData.data) {
          return res.status(404).json({ error: "Image not found" })
        }

        const buffer = Buffer.from(imageData.data, "base64")

        res.set({
          "Content-Type": imageData.mimeType,
          "Content-Length": buffer.length,
          "Cache-Control": "public, max-age=31536000",
        })

        return res.send(buffer)
      })
      .get("/api/rooms/:roomId/track-previews/:previewId", async (req, res) => {
        const { roomId, previewId } = req.params
        const context = (req as any).context as AppContext

        const previewData = await getTrackPreviewByPreviewId({ roomId, previewId, context })

        if (!previewData) {
          return res.status(404).json({ error: "Preview not found" })
        }

        if (previewData.url) {
          return res.redirect(302, previewData.url)
        }
        if (!previewData.data) {
          return res.status(404).json({ error: "Preview not found" })
        }

        const buffer = Buffer.from(previewData.data, "base64")

        res.set({
          "Content-Type": previewData.mimeType,
          "Content-Length": buffer.length,
          "Cache-Control": `private, max-age=${PREVIEW_TTL_SEC}`,
        })

        return res.send(buffer)
      })
      .post("/api/stream-health", streamHealth)
      .post("/api/device/now-playing", deviceNowPlaying)
      .get("/api/device/active-segment", deviceActiveSegment)
      .get("/api/device/rooms", deviceRooms)
      .get("/api/public/scheduling/ready-shows", getPublicReadyShows)
      .get("/api/public/scheduling/shows/:id", getPublicReadyShowById)
      .get("/api/scheduling/shows/:id", schedulingShowReadAuth, getSchedulingShowByIdHandler)
      // Scheduling API (admin-only)
      .use("/api/scheduling", requireAdmin ?? noopMiddleware, createSchedulingRouter())
      // Hosted trip maps (admin-only, ADR 0263)
      .use("/api/maps", requireAdmin ?? noopMiddleware, createMapsRouter())
      // Newsletter public routes
      .get("/api/newsletter/form-token", newsletterFormTokenHandler)
      .post("/api/newsletter/subscribe", subscribeNewsletterHandler)
      .get("/api/newsletter/confirm", confirmNewsletterPageHandler)
      .post(
        "/api/newsletter/confirm",
        express.urlencoded({ extended: false }),
        confirmNewsletterHandler,
      )
      .get("/api/newsletter/unsubscribe", unsubscribeNewsletterHandler)
      .post("/api/newsletter/unsubscribe", unsubscribeNewsletterHandler)
      // Newsletter API (admin-only)
      .use("/api/newsletter", requireAdmin ?? noopMiddleware, createNewsletterRouter())

    // Create HTTP server from Express app, but don't start listening yet
    this.httpServer = createHttpServer(this.app)

    // Initialize Socket.IO with the HTTP server
    this.io = new SocketIoServer(this.httpServer, {
      connectTimeout: 45000,
      pingTimeout: 60000,
      pingInterval: 25000,
      allowEIO3: false,
      // Local album RPC still carries cover data URIs (S3 rewrite happens later,
      // ADR 0186). Engine.IO's 1MB default closes /device mid-response, which
      // looks like the bridge going offline.
      maxHttpBufferSize: 16 * 1024 * 1024,
      cors: {
        origin: [
          "http://127.0.0.1:8000",
          "http://localhost:8000",
          "http://ross.local:8000",
        ],
        credentials: true,
      },
    })
  }

  getIO() {
    return this.io
  }

  getHttpServer(): any {
    return this.httpServer
  }

  getContext(): AppContext {
    return this.context
  }

  mountRoutes(path: string, router: any) {
    this.app.use(path, router)
  }

  async start() {
    await initializeRedisContext(this.context.redis)
    const { attachDeviceNamespace } = await import("./lib/deviceNamespace")
    attachDeviceNamespace(this.io, this.context)
    this.io.adapter(createAdapter(this.context.redis.pubClient, this.context.redis.subClient))
    this.io.use((socket, next) => {
      // Handle session for socket connections
      /** @ts-ignore */
      this.sessionMiddleware(socket.request, socket.request.res || {}, next)
    })

    // Initialize PluginRegistry now that io is available
    this.pluginRegistry = new PluginRegistry(this.context, this.io)
    this.context.pluginRegistry = this.pluginRegistry
    console.log("PluginRegistry initialized")

    // Initialize game session + inventory services. These must be on the
    // context BEFORE plugins register so PluginContext.game/inventory work.
    const gameSessions = new GameSessionService(this.context)
    this.context.gameSessions = gameSessions
    this.context.inventory = new InventoryService(this.context)
    const { GiftService } = await import("./services/GiftService")
    const { TradeService } = await import("./services/TradeService")
    this.context.gifts = new GiftService(this.context)
    this.context.trades = new TradeService(this.context)
    this.context.artifacts = new PluginArtifactsAPI(this.context)
    const { PersonaService } = await import("./services/PersonaService")
    this.context.personas = new PersonaService(this.context)
    const { MetadataSourceAccessService } = await import(
      "./services/MetadataSourceAccessService"
    )
    this.context.metadataSourceAccess = new MetadataSourceAccessService(this.context)
    gameSessions.start()
    console.log(
      "GameSessionService, InventoryService, GiftService, TradeService, PluginArtifactsAPI, PersonaService, and MetadataSourceAccessService initialized",
    )

    // Register any plugins that were queued via registerAdapters()
    // We pass the factory function so PluginRegistry can create new instances per room
    for (const pluginFactory of this.pendingPlugins) {
      this.pluginRegistry.registerPlugin(pluginFactory)
    }
    this.pendingPlugins = [] // Clear after registration

    // Initialize BroadcasterRegistry and register broadcasters
    const { BroadcasterRegistry, RoomBroadcaster, LobbyBroadcaster, DeviceSegmentBroadcaster } =
      await import("./lib/broadcasters")
    const broadcasterRegistry = new BroadcasterRegistry()
    broadcasterRegistry.register(new RoomBroadcaster(this.io))
    broadcasterRegistry.register(new LobbyBroadcaster(this.io, this.context))
    broadcasterRegistry.register(new DeviceSegmentBroadcaster())
    console.log("BroadcasterRegistry initialized")

    // Initialize SystemEvents (unified event emission layer)
    // Broadcasts to: Redis PubSub, Plugin System, and Broadcasters
    const { SystemEvents } = await import("./lib/SystemEvents")
    this.context.systemEvents = new SystemEvents(
      this.context.redis,
      this.pluginRegistry,
      broadcasterRegistry,
    )
    console.log("SystemEvents initialized")

    this.io.on("connection", (socket) => {
      // Pass context to controllers
      const socketWithContext: SocketWithContext = Object.assign(socket, { context: this.context })

      // All controllers now use the improved HOF pattern with closure
      createAuthController(socketWithContext, this.io)
      createMessageController(socketWithContext, this.io)
      createActivityController(socketWithContext, this.io)
      createDJController(socketWithContext, this.io)
      createAdminController(socketWithContext, this.io)
      createPollController(socketWithContext, this.io)
      createFeedbackController(socketWithContext, this.io)
      createRoomsController(socketWithContext, this.io)
      createLobbyController(socketWithContext)
    })

    // Start the HTTP server listening
    this.httpServer.listen(PORT, "0.0.0.0", () => console.log(`Listening on ${PORT}`))
    bindPubSubHandlers(this.io, this.context)

    // Note: Plugins are now registered via registerAdapters() in the API entry point

    // Register initial system jobs
    await this.registerSystemJobs()

    // Restore adapter jobs for existing rooms
    await this.restoreAdapterJobs()

    // Restore plugin state for existing rooms
    await this.restorePluginState()

    // Start job service
    await this.jobService.start()

    this.onStart()
  }

  /**
   * @deprecated Plugins should now be registered via registerAdapters() in the API entry point
   */
  initializePlugins() {
    // No-op: plugins are now registered via registerAdapters()
    console.log("initializePlugins() is deprecated - use registerAdapters({ plugins: [...] })")
  }

  getPluginRegistry() {
    return this.pluginRegistry
  }

  /**
   * Queue plugins to be registered after start() initializes the PluginRegistry
   */
  setPendingPlugins(plugins: (() => Plugin)[]) {
    this.pendingPlugins = plugins
  }

  async registerSystemJobs() {
    // Register rooms cleanup job
    const roomsJobHandler = (await import("./jobs/rooms/index")).default
    const roomsJob = {
      name: "rooms",
      description: "Maintains rooms - cleanup and token refresh",
      cron: "0 * * * * *", // Every minute
      enabled: true,
      runAt: Date.now(),
      handler: roomsJobHandler,
    }
    this.context.jobs.push(roomsJob)
    console.log("Registered system job: rooms")

    const newsletterJobHandler = (await import("./jobs/newsletter/index")).default
    const newsletterJob = {
      name: "newsletter-scheduled",
      description: "Sends newsletter issues scheduled beyond Resend's 30-day window",
      cron: "0 * * * * *",
      enabled: true,
      runAt: Date.now(),
      handler: newsletterJobHandler,
    }
    this.context.jobs.push(newsletterJob)
    console.log("Registered system job: newsletter-scheduled")

    const redisMemoryJobHandler = (await import("./jobs/redisMemory/index")).default
    const redisMemoryJob = {
      name: "redis-memory",
      description: "Warns when Redis used_memory approaches maxmemory",
      cron: "0 */5 * * * *", // Every 5 minutes
      enabled: true,
      runAt: Date.now(),
      handler: redisMemoryJobHandler,
    }
    this.context.jobs.push(redisMemoryJob)
    console.log("Registered system job: redis-memory")

    const pollAutoCloseJobHandler = (await import("./jobs/pollAutoClose/index")).default
    const pollAutoCloseJob = {
      name: "poll-autoclose",
      description: "Closes polls whose closesAt deadline has elapsed",
      cron: "* * * * * *", // Every second
      enabled: true,
      runAt: Date.now(),
      quiet: true,
      handler: pollAutoCloseJobHandler,
    }
    this.context.jobs.push(pollAutoCloseJob)
    console.log("Registered system job: poll-autoclose")

    const pluginScheduleSweepJobHandler = (await import("./jobs/pluginScheduleSweep/index"))
      .default
    const pluginScheduleSweepJob = {
      name: "plugin-schedule-sweep",
      description: "Fires due durable plugin schedules (ADR 0190)",
      cron: "* * * * * *", // Every second
      enabled: true,
      runAt: Date.now(),
      quiet: true,
      handler: pluginScheduleSweepJobHandler,
    }
    this.context.jobs.push(pluginScheduleSweepJob)
    console.log("Registered system job: plugin-schedule-sweep")

    const modifierExpirySweepJobHandler = (await import("./jobs/modifierExpirySweep/index"))
      .default
    const modifierExpirySweepJob = {
      name: "modifier-expiry-sweep",
      description: "Removes expired game modifiers and emits GAME_MODIFIER_REMOVED (ADR 0191)",
      cron: "* * * * * *", // Every second
      enabled: true,
      runAt: Date.now(),
      quiet: true,
      handler: modifierExpirySweepJobHandler,
    }
    this.context.jobs.push(modifierExpirySweepJob)
    console.log("Registered system job: modifier-expiry-sweep")
  }

  /**
   * Restore adapter jobs for existing rooms after server restart
   * This ensures jukebox polling and other adapter-specific jobs continue running
   */
  async restoreAdapterJobs() {
    try {
      console.log("Restoring adapter jobs for existing rooms...")
      const { findRoom } = await import("./operations/data")

      // Get all room IDs from Redis
      const roomIds = await this.context.redis.pubClient.sMembers("rooms")
      console.log(`Found ${roomIds.length} existing rooms`)

      // Restore jobs for each room
      for (const roomId of roomIds) {
        try {
          const room = await findRoom({ context: this.context, roomId })

          if (!room) {
            console.log(`Room ${roomId} not found, skipping`)
            continue
          }

          // If room has a playback controller, call its onRoomCreated hook
          if (room.playbackControllerId) {
            const adapter = this.context.adapters.playbackControllerModules.get(
              room.playbackControllerId,
            )

            if (adapter?.onRoomCreated) {
              console.log(
                `Restoring ${room.playbackControllerId} PlaybackController jobs for room ${roomId} (${room.type})`,
              )
              await adapter.onRoomCreated({
                roomId,
                userId: room.creator,
                roomType: room.type,
                context: this.context,
              })
            }
          }

          // If room has a media source, call its onRoomCreated hook
          if (room.mediaSourceId) {
            const adapter = this.context.adapters.mediaSourceModules.get(room.mediaSourceId)

            if (adapter?.onRoomCreated) {
              console.log(
                `Restoring ${room.mediaSourceId} MediaSource jobs for room ${roomId} (${room.type})`,
              )
              await adapter.onRoomCreated({
                roomId,
                userId: room.creator,
                roomType: room.type,
                context: this.context,
              })
            }
          }
        } catch (error) {
          console.error(`Error restoring jobs for room ${roomId}:`, error)
        }
      }

      console.log("Adapter jobs restoration complete")
    } catch (error) {
      console.error("Error restoring adapter jobs:", error)
    }
  }

  /**
   * Restore plugin state for existing rooms after server restart
   */
  async restorePluginState() {
    try {
      console.log("Restoring plugin state for existing rooms...")
      const { findRoom } = await import("./operations/data")

      // Get all room IDs from Redis
      const roomIds = await this.context.redis.pubClient.sMembers("rooms")
      console.log(`Found ${roomIds.length} existing rooms`)

      // Sync plugins for each room
      for (const roomId of roomIds) {
        try {
          const room = await findRoom({ context: this.context, roomId })

          if (!room) {
            console.log(`Room ${roomId} not found, skipping`)
            continue
          }

          await this.pluginRegistry.syncRoomPlugins(roomId, room)
        } catch (error) {
          console.error(`Error restoring plugins for room ${roomId}:`, error)
        }
      }

      console.log("Plugin state restoration complete")
    } catch (error) {
      console.error("Error restoring plugin state:", error)
    }
  }

  async stop() {
    // Cleanup all plugins for all rooms
    const roomIds = await this.context.redis.pubClient.sMembers("rooms")
    for (const roomId of roomIds) {
      await this.pluginRegistry.cleanupRoom(roomId)
    }

    // Stop the game session ticker (if started)
    const gameSessions = this.context.gameSessions as GameSessionService | undefined
    gameSessions?.stop()

    await this.jobService.stop()
    await this.context.redis.pubClient.quit()
    await this.context.redis.subClient.quit()
    this.io.close()

    // Close the HTTP server
    this.httpServer.close()
  }

  registerJob(job: any) {
    this.context.jobs.push(job)
    return Promise.resolve(job)
  }

  async onStart() {
    const roomIds = await this.context.redis.pubClient.sMembers("rooms")
    await Promise.all(
      roomIds.map(async (id) => {
        return clearRoomOnlineUsers({ roomId: id, context: this.context })
      }),
    )

    this._onStart()
  }

  async registerPlaybackController(playbackController: PlaybackControllerAdapterConfig) {
    playbackController.adapter.register({
      name: playbackController.name,
      authentication: playbackController.authentication,
      onPlay: () => {},
      onPause: () => {},
      onPlaybackQueueChange: () => {},
      onChangeTrack: () => {},
      onPlaybackPositionChange: () => {},
      onPlaybackStateChange: () => {},
      onError: (error) => {
        console.error(`Error in playback controller ${playbackController}`, error)
      },
      onAuthenticationCompleted: (response) => {
        console.log(`Authentication completed for ${playbackController.name}`, response)
      },
      onAuthenticationFailed: (error) => {
        console.error(`Authentication failed for ${playbackController.name}`, error)
      },
      onAuthorizationCompleted: () => {
        console.log(`Authorization completed for ${playbackController.name}`)
      },
      onAuthorizationFailed: (error) => {
        console.error(`Authorization failed for ${playbackController.name}`, error)
      },
      onRegistered: (params) => {
        console.log(`Playback controller registered: ${params.name}`)
        this.io.emit("playback:registered", {
          name: params.name,
          api: params.api,
        })
      },
    })
  }
}

export function createServer(config: CreateServerConfig) {
  const radioRoomServer = new RadioRoomServer(config)
  return radioRoomServer
}

export { registerAdapters, createOAuthPlaceholder, noAuth } from "./lib/registerAdapters"
export type { AdapterRegistrationConfig } from "./lib/registerAdapters"
