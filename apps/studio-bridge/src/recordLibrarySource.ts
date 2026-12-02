import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import {
  NAVIDROME_LOGIN_MISSING,
  parseNavidromeLogin,
  resolveNavidromeLogin,
  type NavidromeConfig,
  type NavidromeConfigSource,
} from "./recordSourceCredentials.js"
import { NavidromeLibraryFile } from "./navidromeLibraryFile.js"

/**
 * Which Navidrome catalog Game Studio's record routes use (ADR 0230 / 0243):
 * live Subsonic, or a read-only `navidrome.db` pointer.
 * Live keeps one saved login in this same file.
 */

export type RecordLibraryMode = "live" | "file"

export type RecordLibraryLiveInput = {
  url: string
  user: string
  /** Omitted or blank keeps the password already saved. */
  password?: string
}

/** What the studio may see. The password stays in the config file. */
export type RecordLibraryLivePublic = {
  url: string | null
  user: string | null
  saved: boolean
  source: NavidromeConfigSource | null
}

export type RecordLibrarySourceState = {
  mode: RecordLibraryMode
  /** Remembered file path; kept when switching back to live. */
  path: string | null
  /** One saved live login. Null uses env, then the daemon config. */
  live: NavidromeConfig | null
}

export type RecordLibrarySourceStatus = {
  mode: RecordLibraryMode
  path: string | null
  ok: boolean
  albumCount?: number
  error?: string
  /** URL and user only. The password stays in studio-library.json. */
  connection: RecordLibraryLivePublic
}

export const STUDIO_LIBRARY_CONFIG_PATH = join(
  homedir(),
  ".config",
  "listening-room-bridge",
  "studio-library.json",
)

let state: RecordLibrarySourceState = { mode: "live", path: null, live: null }
let openFile: NavidromeLibraryFile | null = null
let loaded = false

function readPersisted(configPath: string): RecordLibrarySourceState {
  try {
    const raw = JSON.parse(readFileSync(configPath, "utf8")) as {
      mode?: string
      path?: string | null
      live?: { url?: unknown; user?: unknown; password?: unknown } | null
    }
    const mode: RecordLibraryMode = raw.mode === "file" ? "file" : "live"
    const path = typeof raw.path === "string" && raw.path.trim() ? raw.path.trim() : null
    const saved = raw.live
    const live =
      saved && typeof saved === "object"
        ? parseNavidromeLogin(
            typeof saved.url === "string" ? saved.url : undefined,
            typeof saved.user === "string" ? saved.user : undefined,
            typeof saved.password === "string" ? saved.password : undefined,
          )
        : null
    return { mode, path, live }
  } catch {
    return { mode: "live", path: null, live: null }
  }
}

function writePersisted(configPath: string, next: RecordLibrarySourceState): void {
  mkdirSync(dirname(configPath), { recursive: true })
  writeFileSync(configPath, `${JSON.stringify(next, null, 2)}\n`, "utf8")
}

function closeOpenFile(): void {
  if (!openFile) return
  try {
    openFile.close()
  } catch {
    /* ignore */
  }
  openFile = null
}

function ensureLoaded(configPath: string = STUDIO_LIBRARY_CONFIG_PATH): void {
  if (loaded) return
  loaded = true
  state = readPersisted(configPath)
  if (state.mode === "file" && state.path) {
    try {
      openFile = NavidromeLibraryFile.open(state.path)
    } catch (error) {
      // Keep the remembered path; status will report the error until the designer fixes it.
      openFile = null
      void error
    }
  }
}

/** Reset in-memory state (tests). */
export function resetRecordLibrarySourceForTests(): void {
  closeOpenFile()
  state = { mode: "live", path: null, live: null }
  loaded = false
}

export function getRecordLibrarySourceState(
  configPath: string = STUDIO_LIBRARY_CONFIG_PATH,
): RecordLibrarySourceState {
  ensureLoaded(configPath)
  return { ...state }
}

export function getOpenNavidromeLibraryFile(
  configPath: string = STUDIO_LIBRARY_CONFIG_PATH,
): NavidromeLibraryFile | null {
  ensureLoaded(configPath)
  return state.mode === "file" ? openFile : null
}

export function isFileLibraryMode(configPath: string = STUDIO_LIBRARY_CONFIG_PATH): boolean {
  ensureLoaded(configPath)
  return state.mode === "file"
}

function connectionPublic(): RecordLibraryLivePublic {
  const resolved = resolveNavidromeLogin(state.live)
  return {
    url: state.live?.url ?? resolved?.config.url ?? null,
    user: state.live?.user ?? resolved?.config.user ?? null,
    saved: state.live != null,
    source: resolved?.source ?? null,
  }
}

function statusOf(
  fields: Omit<RecordLibrarySourceStatus, "mode" | "path" | "connection">,
): RecordLibrarySourceStatus {
  return { mode: state.mode, path: state.path, connection: connectionPublic(), ...fields }
}

/** The login live Subsonic calls use: saved, then env, then the daemon config. */
export function resolveLiveNavidrome(
  configPath: string = STUDIO_LIBRARY_CONFIG_PATH,
): { config: NavidromeConfig; source: NavidromeConfigSource } | null {
  ensureLoaded(configPath)
  return resolveNavidromeLogin(state.live)
}

export function getRecordLibrarySourceStatus(
  configPath: string = STUDIO_LIBRARY_CONFIG_PATH,
): RecordLibrarySourceStatus {
  ensureLoaded(configPath)
  if (state.mode === "live") {
    if (!resolveNavidromeLogin(state.live)) {
      return statusOf({ ok: false, error: NAVIDROME_LOGIN_MISSING })
    }
    return statusOf({ ok: true })
  }
  if (!state.path) {
    return statusOf({ ok: false, error: "Choose a navidrome.db file" })
  }
  if (!openFile) {
    if (!existsSync(state.path)) {
      return statusOf({ ok: false, error: `Database not found: ${state.path}` })
    }
    try {
      openFile = NavidromeLibraryFile.open(state.path)
    } catch (error) {
      return statusOf({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }
  try {
    return statusOf({ ok: true, albumCount: openFile.albumCount() })
  } catch (error) {
    return statusOf({
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}

/** `undefined` leaves the saved login, `null` clears it. */
export function parseRecordLibraryLiveBody(
  live: unknown,
): RecordLibraryLiveInput | null | undefined {
  if (live === undefined) return undefined
  if (live === null) return null
  if (typeof live !== "object" || Array.isArray(live)) {
    throw new Error("Expected a live login")
  }
  const rec = live as { url?: unknown; user?: unknown; password?: unknown }
  return {
    url: typeof rec.url === "string" ? rec.url : "",
    user: typeof rec.user === "string" ? rec.user : "",
    ...(typeof rec.password === "string" ? { password: rec.password } : {}),
  }
}

/**
 * The next saved login. `undefined` leaves it, `null` clears it, and a blank
 * password keeps the one already saved. Throws when the result is incomplete.
 */
function nextLiveLogin(
  incoming: RecordLibraryLiveInput | null | undefined,
  current: NavidromeConfig | null,
): NavidromeConfig | null {
  if (incoming === undefined) return current
  if (incoming === null) return null
  const password = incoming.password ? incoming.password : current?.password
  const parsed = parseNavidromeLogin(incoming.url, incoming.user, password)
  if (!parsed) throw new Error("URL, username, and password are required")
  return parsed
}

/**
 * Switch source. On failure, leaves the previous source in place and throws.
 */
export function setRecordLibrarySource(
  next: {
    mode: RecordLibraryMode
    path?: string | null
    live?: RecordLibraryLiveInput | null
  },
  configPath: string = STUDIO_LIBRARY_CONFIG_PATH,
): RecordLibrarySourceStatus {
  ensureLoaded(configPath)
  const previous = { state, openFile }
  const live = nextLiveLogin(next.live, state.live)

  if (next.mode === "live") {
    closeOpenFile()
    state = {
      mode: "live",
      path: next.path !== undefined ? (next.path?.trim() || null) : state.path,
      live,
    }
    writePersisted(configPath, state)
    return getRecordLibrarySourceStatus(configPath)
  }

  const path = (next.path ?? state.path)?.trim() || null
  if (!path) {
    throw new Error("Choose a navidrome.db file")
  }

  let candidate: NavidromeLibraryFile
  try {
    candidate = NavidromeLibraryFile.open(path)
  } catch (error) {
    // Leave previous source untouched.
    state = previous.state
    openFile = previous.openFile
    throw error instanceof Error ? error : new Error(String(error))
  }

  closeOpenFile()
  openFile = candidate
  state = { mode: "file", path, live }
  writePersisted(configPath, state)
  return getRecordLibrarySourceStatus(configPath)
}
