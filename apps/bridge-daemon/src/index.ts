import { createSerialQueue } from "./serialQueue"
import { Command } from "commander"
import {
  loadConfig,
  saveConfig,
  configPath,
  defaultNowPlayingPath,
  ensureDaemonId,
  type BridgeDaemonConfig,
} from "./config"
import { ChromeManager } from "./chrome"
import { YoutubeDriver } from "./drivers/youtube"
import { LocalDriver } from "./drivers/local"
import { TidalDriver } from "./drivers/tidal"
import type { Driver } from "./drivers/Driver"
import { HandStartedTracks, NowPlayingPublisher, postNowPlaying } from "./nowPlaying"
import { DeviceClient } from "./deviceClient"
import { Presence } from "./presence"
import { Router } from "./router"
import { RpcServer } from "./rpcServer"
import { StaticHost } from "./staticHost"
import { SpotifyDeviceHost } from "./spotifyDevice"
import { SpotifyPlayerApp } from "./spotifyPlayerApp"
import { startConfigServer } from "./configServer"
import { StandbyControl } from "./standbyControl"
import { TtsService } from "./tts"
import { UrlSidechain } from "./drivers/urlPlayback"
import { normalizeTtsAudioDevice } from "./tts"
import { resolveMacBinary } from "./resolveMacBinary"

type Session = {
  roomId: string
  presence: Presence
  rpc: RpcServer
  router: Router
  drivers: Map<string, Driver>
  chrome: ChromeManager | null
  staticHost: StaticHost | null
  spotifyDevice: SpotifyDeviceHost | null
  spotifyPlayer: SpotifyPlayerApp | null
  localDriver: LocalDriver | null
  tidal: TidalDriver | null
  nowPlaying: NowPlayingPublisher
}

let session: Session | null = null
/** Latest config used for connect (updated when UI saves). */
let activeConfig: BridgeDaemonConfig = loadConfig()
let deviceClient: DeviceClient | null = null
let standby: StandbyControl | null = null
const ttsService = new TtsService(() => ({
  audioDevice: activeConfig.tts?.audioDevice,
  mpvPath: activeConfig.mpv?.path,
  engine: activeConfig.audioEngine,
}))

/**
 * Generic URL sidechain for `playUrl` (ADR 0212). Two mpv processes start
 * lazily on the first `playUrl` call — not at connect — so the daemon stays
 * lightweight until voicemail (or a future plugin caller) uses it.
 *
 * Reuses the ADR 0178 TTS device as the ducked destination. When
 * `tts.audioDevice` is unset, the ducked player rejects RPCs and the admin
 * deck falls back to `<audio>`. The Mac app's audio engine plays both
 * instead when there is one (ADR 0282).
 */
const urlSidechain = new UrlSidechain({
  getMpvPath: () => resolveMacBinary("mpv", activeConfig.mpv?.path ?? "mpv"),
  getDuckedAudioDevice: () => normalizeTtsAudioDevice(activeConfig.tts?.audioDevice),
  getEngine: () => activeConfig.audioEngine,
})

function getStatus() {
  return {
    connected: !!session,
    roomId: session?.roomId ?? null,
    drivers: session ? Array.from(session.drivers.keys()) : [],
    spotifyDeviceId: session?.spotifyDevice?.getDeviceId() ?? null,
    daemonId: activeConfig.daemonId ?? null,
    standby: !!standby,
    nowPlaying: session?.nowPlaying.current() ?? null,
    playingSource: session?.router.playingSource() ?? null,
    playerProcesses: {
      chrome: session?.chrome?.pid() ?? null,
      spotify: session?.spotifyPlayer?.pid() ?? null,
      mpv: session?.localDriver?.playerPid() ?? null,
      tidal: session?.tidal?.pid() ?? null,
    },
  }
}

function rememberDeviceToken(token: string, roomId: string) {
  if (activeConfig.deviceToken === token && activeConfig.defaultRoomId === roomId) return
  const next = { ...activeConfig, deviceToken: token, defaultRoomId: roomId }
  saveConfig(next)
  activeConfig = next
}

function ensureDevice(config: BridgeDaemonConfig = activeConfig): DeviceClient {
  const withId = ensureDaemonId(config)
  activeConfig = withId
  if (!withId.daemonId) throw new Error("daemonId missing after ensureDaemonId")
  if (deviceClient) return deviceClient

  const client = new DeviceClient({
    apiBaseUrl: withId.apiBaseUrl,
    daemonId: withId.daemonId,
    getSecret: () => activeConfig.deviceIngressSecret,
    getToken: () => activeConfig.deviceToken,
    onToken: rememberDeviceToken,
    onLink: (message) => {
      void standby?.handleMessage(message)
    },
    onConnect: () => {
      if (!session) return
      client.join(session.roomId)
      session.presence.announce()
    },
  })
  deviceClient = client
  standby = new StandbyControl(
    withId.daemonId,
    {
      getConnectedRoomId: () => session?.roomId ?? null,
      connect: async (roomId) => {
        const cfg = loadConfig()
        activeConfig = ensureDaemonId(cfg)
        await connect(roomId, activeConfig)
      },
    },
    (msg) => client.emitLink(msg),
  )
  client.start()
  return client
}

function stopDevice() {
  deviceClient?.stop()
  deviceClient = null
  standby = null
}

/**
 * Connects and disconnects run one at a time. On startup the default room and local-remote's
 * auto-connect both ask to connect; running together, the first one's drivers (and their mpv
 * and Chrome processes) were never stopped.
 */
const runSessionChange = createSerialQueue()

function connect(roomId: string, config: BridgeDaemonConfig = activeConfig) {
  return runSessionChange(() => connectNow(roomId, config))
}

function disconnect() {
  return runSessionChange(disconnectNow)
}

async function connectNow(roomId: string, config: BridgeDaemonConfig) {
  if (session?.roomId === roomId) {
    console.log(`Already connected to room ${roomId}; nothing to do`)
    ensureDevice(config).join(roomId)
    return
  }

  if (session) {
    console.log(`Already connected to room ${session.roomId}; disconnecting first…`)
    await disconnectNow()
  }

  activeConfig = ensureDaemonId(config)
  const device = ensureDevice(activeConfig)

  const drivers = new Map<string, Driver>()
  let chrome: ChromeManager | null = null
  let staticHost: StaticHost | null = null
  let localDriver: LocalDriver | null = null
  let tidalDriver: TidalDriver | null = null
  let spotifyDevice: SpotifyDeviceHost | null = null
  let spotifyPlayer: SpotifyPlayerApp | null = null

  const needsChrome =
    activeConfig.services.includes("youtube") || activeConfig.services.includes("spotify")

  if (needsChrome) {
    // Chrome opens with its first page, so Spotify in the app's own player does not open it.
    chrome = new ChromeManager(activeConfig.chrome)
    staticHost = new StaticHost()
    await staticHost.start()
  }

  if (activeConfig.services.includes("youtube")) {
    if (!chrome || !staticHost) throw new Error("Chrome/StaticHost required for youtube")
    const yt = new YoutubeDriver(chrome, staticHost)
    await yt.start()
    drivers.set("youtube", yt)
  }

  if (activeConfig.services.includes("local")) {
    localDriver = new LocalDriver(activeConfig.navidrome, activeConfig.mpv)
    try {
      await localDriver.start()
      drivers.set("local", localDriver)
    } catch (e) {
      console.warn("[local] mpv/Navidrome start failed — local playback unavailable:", e)
      localDriver = null
    }
  }

  if (activeConfig.services.includes("tidal")) {
    const tidal = new TidalDriver(activeConfig.tidal)
    try {
      await tidal.start()
      drivers.set("tidal", tidal)
      tidalDriver = tidal
    } catch (e) {
      console.warn("[tidal] start failed — Tidal unavailable:", e)
    }
  }

  const nowPlaying = new NowPlayingPublisher(
    async (id, meta) => {
      const bearer = activeConfig.deviceToken || activeConfig.deviceIngressSecret
      if (!bearer) {
        console.warn("[now-playing] no device token or ingress secret; skipped platform publish")
        return
      }
      await postNowPlaying(activeConfig.apiBaseUrl, bearer, id, meta)
    },
    () => activeConfig.nowPlayingPath ?? defaultNowPlayingPath(),
    activeConfig.nowPlayingFormat,
  )
  const nowPlayingPath = nowPlaying.resolvedPath()
  const handStarted = new HandStartedTracks(nowPlaying, ({ trackId, ...meta }) => {
    nowPlaying
      .publish(roomId, { ...meta, mediaSource: { type: "spotify", trackId } })
      .catch((e) => console.warn("[now-playing] publish failed:", e))
  })
  const presence = new Presence((event) => device.emitEvent(event), roomId)

  // Spotify SDK device is opt-in via services; not a Driver / not in CAPABILITIES
  if (activeConfig.services.includes("spotify")) {
    if (!chrome || !staticHost) throw new Error("Chrome/StaticHost required for spotify")
    if (activeConfig.spotifyPlayer) spotifyPlayer = new SpotifyPlayerApp(activeConfig.spotifyPlayer)
    spotifyDevice = new SpotifyDeviceHost(
      spotifyPlayer ?? chrome,
      staticHost,
      {
        requestAccessToken: () => device.requestAccessToken(),
        advertiseDeviceId: (id) => device.advertiseDeviceId(id),
      },
      roomId,
      presence,
      (track) => handStarted.observe(track),
      spotifyPlayer ? chrome : null,
    )
  }
  const router = new Router(drivers, presence, nowPlaying, roomId, spotifyDevice)
  const rpc = new RpcServer(
    (handler) => device.bindRequests(handler),
    (response) => device.emitResponse(response),
    router,
    localDriver,
    ttsService,
    urlSidechain,
  )

  await rpc.start()
  device.join(roomId)
  await presence.start(Array.from(drivers.keys()))
  if (spotifyDevice) {
    try {
      await spotifyDevice.start()
    } catch (e) {
      console.warn("[spotify-device] start failed — SDK device unavailable:", e)
      await spotifyDevice.stop().catch(() => {})
      spotifyDevice = null
    }
  }

  session = {
    roomId,
    presence,
    rpc,
    router,
    drivers,
    chrome,
    staticHost,
    spotifyDevice,
    spotifyPlayer,
    localDriver,
    tidal: tidalDriver,
    nowPlaying,
  }

  if (roomId !== activeConfig.defaultRoomId) {
    const next = { ...activeConfig, defaultRoomId: roomId }
    saveConfig(next)
    activeConfig = next
  }

  console.log(`Connected to room ${roomId}`)
  console.log(`  drivers: ${Array.from(drivers.keys()).join(", ") || "(none)"}`)
  if (spotifyDevice) {
    console.log(`  spotify SDK device: starting (see [spotify-device] logs)`)
  }
  console.log(`  Now Playing file: ${nowPlayingPath}`)
  console.log(`  Config: ${configPath()}`)
}

async function disconnectNow() {
  if (!session) {
    console.log("Not connected")
    return
  }
  const s = session
  session = null
  await s.presence.disconnecting().catch((e) => console.warn("[disconnect] presence:", e))
  await s.rpc.stop().catch((e) => console.warn("[disconnect] rpc:", e))
  await s.spotifyDevice?.stop().catch(() => {})
  for (const d of Array.from(s.drivers.values())) {
    await d.stop().catch(() => {})
  }
  // Close Chrome pages before StaticHost — otherwise server.close() waits forever
  // on keep-alive connections from youtube.html / spotify.html.
  await s.chrome?.close().catch(() => {})
  await s.staticHost?.stop().catch(() => {})
  console.log(`Disconnected from room ${s.roomId}`)
}

async function status() {
  const s = getStatus()
  if (!s.connected) {
    console.log(`Status: disconnected${s.standby ? " (standby online)" : ""}`)
    if (s.daemonId) console.log(`  daemonId: ${s.daemonId}`)
    return
  }
  console.log(`Status: connected to room ${s.roomId}`)
  console.log(`  drivers: ${s.drivers.join(", ")}`)
  if (s.daemonId) console.log(`  daemonId: ${s.daemonId}`)
  if (s.spotifyDeviceId || activeConfig.services.includes("spotify")) {
    console.log(`  spotify SDK device: ${s.spotifyDeviceId ?? "(waiting for ready)"}`)
  }
}

function installSignalHandlers() {
  let stopping = false
  const shutdown = () => {
    if (stopping) return
    stopping = true
    // Still connecting: there is no room to leave, and players stop with the process.
    if (!session) process.exit(0)
    // local-remote kills Bridge after 6 seconds and the Mac app after 10, which would leave mpv running.
    setTimeout(() => process.exit(0), 5000)
    void disconnect()
      .then(() => stopDevice())
      .then(() => urlSidechain.shutdown().catch(() => {}))
      .then(() => process.exit(0))
  }
  process.on("SIGINT", shutdown)
  process.on("SIGTERM", shutdown)
}

function startUiServer() {
  const config = loadConfig()
  activeConfig = ensureDaemonId(config)
  return startConfigServer(config.httpListen, {
    reconnectSpotify: async () => {
      const device = session?.spotifyDevice
      if (!device) throw new Error("Spotify is not one of Bridge's sources, or Bridge is not linked to a room.")
      await device.reconnect()
    },
    getStatus,
    connect: async (roomId) => {
      const cfg = loadConfig()
      activeConfig = ensureDaemonId(cfg)
      await connect(roomId, activeConfig)
    },
    disconnect: () => disconnect(),
    onConfigSaved: (cfg) => {
      activeConfig = ensureDaemonId({
        ...cfg,
        audioEngine: activeConfig.audioEngine,
        spotifyPlayer: activeConfig.spotifyPlayer,
      })
      console.log(`[config-ui] saved ${configPath()}`)
    },
    listAudioDevices: () => ttsService.listAudioDevices(),
  })
}

const program = new Command()
program.name("bridge-daemon").description("Listening Room media bridge daemon")

program
  .command("serve")
  .description("Start local config UI + device socket standby (link requests); optionally auto-connect")
  .option("-r, --room <roomId>", "Room id to connect on startup")
  .option("--no-open", "Do not print the UI URL prominently")
  .action(async (opts: { room?: string }) => {
    // First, because connecting takes seconds and whoever started Bridge may stop or restart it before it ends.
    installSignalHandlers()
    activeConfig = ensureDaemonId(loadConfig())
    // Bind HTTP first so health checks succeed even if the API is slow.
    startUiServer()
    try {
      ensureDevice(activeConfig)
    } catch (e) {
      console.error(
        "[serve] device socket failed to start — UI is up; set apiBaseUrl and deviceIngressSecret:",
        e,
      )
    }
    const roomId = opts.room ?? activeConfig.defaultRoomId
    if (roomId && deviceClient) {
      try {
        await connect(roomId, activeConfig)
      } catch (e) {
        console.warn("[serve] auto-connect failed:", e)
      }
    } else if (!roomId) {
      console.log("No default room — pick one in the UI or use Link to Media Bridge from the web app")
    }
  })

program
  .command("connect")
  .option("-r, --room <roomId>", "Room id to connect to")
  .option("--ui", "Also start the local config UI + device socket standby")
  .action(async (opts: { room?: string; ui?: boolean }) => {
    installSignalHandlers()
    activeConfig = ensureDaemonId(loadConfig())
    const roomId = opts.room ?? activeConfig.defaultRoomId
    if (!roomId) {
      console.error("Pass --room <id>, set defaultRoomId, or run: npm run serve -w bridge-daemon")
      process.exit(1)
    }
    if (opts.ui) {
      ensureDevice(activeConfig)
      startUiServer()
    } else {
      ensureDevice(activeConfig)
    }
    await connect(roomId, activeConfig)
  })

program.command("disconnect").action(async () => {
  await disconnect()
  process.exit(0)
})

program.command("status").action(async () => {
  await status()
  process.exit(0)
})

program.command("rooms").description("List rooms from the platform API").action(async () => {
  const { listRoomsFromApi } = await import("./listRooms")
  const config = loadConfig()
  const bearer = config.deviceToken || config.deviceIngressSecret
  if (!bearer) {
    console.error("Set deviceIngressSecret (or link once so a device token is stored)")
    process.exit(1)
  }
  try {
    const rooms = await listRoomsFromApi(config.apiBaseUrl, bearer)
    if (!rooms.length) {
      console.log("(no rooms)")
      return
    }
    for (const r of rooms) {
      const mark = r.bridgeReady ? "[bridge]" : `[${r.playbackControllerId || "?"}]`
      console.log(`${mark} ${r.title}  ${r.id}  (${r.type})`)
    }
  } catch (e) {
    console.error(e instanceof Error ? e.message : e)
    process.exit(1)
  }
  process.exit(0)
})

program.command("init-config").action(() => {
  const config = ensureDaemonId(loadConfig())
  saveConfig(config)
  console.log(`Wrote ${configPath()}`)
})

// Default: show help if no command
if (process.argv.length <= 2) {
  program.help()
} else {
  program.parse()
}
