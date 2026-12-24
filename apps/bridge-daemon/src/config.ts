import { randomUUID } from "node:crypto"
import { z } from "zod"
import { readFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { isAbsolute, join } from "node:path"
import {
  DEFAULT_PUBLIC_URL_TAG_PRIORITY,
  PUBLIC_URL_TAG_TOKENS,
} from "./drivers/publicUrlTagPriority"

/** Default localhost control UI (distinct from StaticHost :18765 and local-remote :9876). */
export const DEFAULT_HTTP_LISTEN = "127.0.0.1:18766"

export const bridgeDaemonConfigSchema = z.object({
  /** Platform API origin. The daemon does not open Redis. */
  apiBaseUrl: z.string().default("http://127.0.0.1:3000"),
  /** Pack secret. Standby socket auth until a device token is minted. */
  deviceIngressSecret: z.string().default(""),
  /** Returned by the API after link or join. Not a Redis key. */
  deviceToken: z.string().optional(),
  defaultRoomId: z.string().optional(),
  /** Stable id for link ACK (generated once). */
  daemonId: z.string().optional(),
  /** Local HTTP control UI bind address (`host:port`). */
  httpListen: z.string().default(DEFAULT_HTTP_LISTEN),
  services: z
    .array(z.enum(["youtube", "tidal", "local", "spotify"]))
    .default(["spotify", "local"]),
  chrome: z
    .object({
      executablePath: z
        .string()
        .default("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"),
      userDataDir: z.string().optional(),
      debuggingPort: z.number().int().default(9222),
    })
    .default({
      executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      debuggingPort: 9222,
    }),
  tidal: z
    .object({
      executablePath: z
        .string()
        .default("/Applications/TIDAL.app/Contents/MacOS/TIDAL"),
      debuggingPort: z.number().int().default(9223),
    })
    .default({
      executablePath: "/Applications/TIDAL.app/Contents/MacOS/TIDAL",
      debuggingPort: 9223,
    }),
  navidrome: z
    .object({
      url: z.string().default("http://127.0.0.1:4533"),
      username: z.string().default(""),
      password: z.string().default(""),
      /**
       * Absolute path to the same MusicFolder Navidrome scans.
       * Required to read purchase/source URLs from audio file tags.
       */
      musicFolder: z.string().optional(),
      /**
       * Order of tag sources when choosing a guest-facing track URL.
       * See docs/BRIDGE_LOCAL_TESTING.md.
       */
      publicUrlTagPriority: z
        .array(z.enum(PUBLIC_URL_TAG_TOKENS))
        .default([...DEFAULT_PUBLIC_URL_TAG_PRIORITY]),
    })
    .default({
      url: "http://127.0.0.1:4533",
      username: "",
      password: "",
      publicUrlTagPriority: [...DEFAULT_PUBLIC_URL_TAG_PRIORITY],
    }),
  mpv: z
    .object({
      path: z.string().default("mpv"),
      socketPath: z.string().optional(),
    })
    .default({ path: "mpv" }),
  /**
   * Burner Phone / Media Bridge TTS (ADR 0178).
   * `audioDevice` is an mpv CoreAudio name (e.g. coreaudio/BlackHole2ch_UID).
   */
  tts: z
    .object({
      audioDevice: z.string().optional(),
    })
    .default({}),
  /**
   * The Mac app's audio engine (ADR 0282). Speech, voicemail, and themes then play through it and
   * `tts.audioDevice` is not used. Only the environment sets it (ADR 0288), never the file: a Bridge
   * that something else starts must not send its clips to an engine that is not there.
   */
  audioEngine: z.object({ url: z.string(), tokenFile: z.string() }).optional(),
  /**
   * The Mac app's own Spotify player (ADR 0290). Spotify then needs no Chrome. Only the environment sets
   * it, like `audioEngine`.
   */
  spotifyPlayer: z.string().optional(),
  nowPlayingPath: z.string().optional(),
  /** @deprecated File always uses Audio Hijack Title:/Artist:/Album: lines. */
  nowPlayingFormat: z.string().default("{title} | {artist} | {album}"),
})

export type BridgeDaemonConfig = z.infer<typeof bridgeDaemonConfigSchema>

export function configDir(): string {
  return join(homedir(), ".config", "listening-room-bridge")
}

export function configPath(): string {
  return join(configDir(), "config.json")
}

/** Expand `~` / `~/…` the way local-remote's Now Playing watcher does. */
export function expandUserPath(path: string, home: string = homedir()): string {
  if (path === "~") return home
  if (path.startsWith("~/")) return join(home, path.slice(2))
  return path
}

/**
 * Audio Hijack on the DJ Mac historically reads `~/Now Playing.txt` (local-remote default).
 * Relative paths resolve against home so a configured `Now Playing.txt` still hits that file
 * even when the packed daemon's cwd is the zip's `bridge-daemon/` folder.
 */
export function defaultNowPlayingPath(home: string = homedir()): string {
  return join(home, "Now Playing.txt")
}

export function resolveNowPlayingPath(
  configured?: string | null,
  home: string = homedir(),
): string {
  const raw = configured?.trim()
  if (!raw) return defaultNowPlayingPath(home)
  const expanded = expandUserPath(raw, home)
  return isAbsolute(expanded) ? expanded : join(home, expanded)
}

/** Env overrides from the program that starts Bridge: the Mac app or local-remote. */
export function applyEnvOverrides(config: BridgeDaemonConfig): BridgeDaemonConfig {
  const next = {
    ...config,
    audioEngine: audioEngineFromEnv(),
    spotifyPlayer: process.env.BRIDGE_SPOTIFY_PLAYER?.trim() || undefined,
  }
  const api = process.env.BRIDGE_API_BASE_URL?.trim()
  if (api) next.apiBaseUrl = api
  const secret = process.env.DEVICE_INGRESS_SECRET?.trim()
  if (secret) next.deviceIngressSecret = secret
  const room = process.env.BRIDGE_DEFAULT_ROOM_ID?.trim()
  if (room) next.defaultRoomId = room
  const mpv = process.env.BRIDGE_MPV_PATH?.trim()
  if (mpv) next.mpv = { ...next.mpv, path: mpv }
  // Fill only when the bridge config has no path — explicit UI value wins.
  const nowPlaying = process.env.BRIDGE_NOW_PLAYING_PATH?.trim()
  if (nowPlaying && !next.nowPlayingPath?.trim()) next.nowPlayingPath = nowPlaying
  return next
}

function audioEngineFromEnv(): BridgeDaemonConfig["audioEngine"] {
  const url = process.env.BRIDGE_AUDIO_ENGINE_URL?.trim()
  const tokenFile = process.env.BRIDGE_AUDIO_ENGINE_TOKEN_FILE?.trim()
  return url && tokenFile ? { url, tokenFile } : undefined
}

export function loadConfig(): BridgeDaemonConfig {
  const path = configPath()
  if (!existsSync(path)) {
    return applyEnvOverrides(bridgeDaemonConfigSchema.parse({}))
  }
  const raw = JSON.parse(readFileSync(path, "utf8"))
  return applyEnvOverrides(bridgeDaemonConfigSchema.parse(raw))
}

/** Ensure daemonId exists and is persisted for standby presence. */
export function ensureDaemonId(config: BridgeDaemonConfig): BridgeDaemonConfig {
  if (config.daemonId) return config
  const next = { ...config, daemonId: randomUUID() }
  saveConfig(next)
  return next
}

/** What the config file holds. The Mac app's programs belong to this run of Bridge, so they are left out. */
export function serializeConfig({
  audioEngine: _engine,
  spotifyPlayer: _player,
  ...saved
}: BridgeDaemonConfig): string {
  return JSON.stringify(saved, null, 2) + "\n"
}

export function saveConfig(config: BridgeDaemonConfig): void {
  const dir = configDir()
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  writeFileSync(configPath(), serializeConfig(config))
}

