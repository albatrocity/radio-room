import { createHash, randomBytes } from "node:crypto"
import {
  getSpotifyAlbumPick,
  parseSpotifyAlbumId,
  searchSpotifyAlbums,
  searchSpotifyCatalog,
  SpotifyAppCredentialsError,
} from "@repo/spotify-catalog"
import { inferPhysicalMediaFormat } from "@repo/plugin-item-shops"
import { rankAlbumsByRelevance } from "@repo/utils"
import {
  normalizeRecordGenres,
  type LibraryAlbumRow,
  type PhysicalMediaPick,
  type PickableRecordSource,
} from "@repo/types"
import {
  loadSpotifyCredentials,
  NAVIDROME_LOGIN_MISSING,
  type NavidromeConfig,
} from "./recordSourceCredentials.js"
import {
  getOpenNavidromeLibraryFile,
  isFileLibraryMode,
  resolveLiveNavidrome,
} from "./recordLibrarySource.js"
import type { NavidromeFileAlbum } from "./navidromeLibraryFile.js"

/**
 * Album lookups behind Game Studio's record picker (ADR 0224 / 0230). Spotify
 * uses app client credentials. Local albums come from live Subsonic or a
 * read-only `navidrome.db` pointer (`recordLibrarySource.ts`).
 */

/** A search row: what the picker lists before the designer adds it. */
export type RecordSearchHit = Omit<PhysicalMediaPick, "format" | "lore"> & {
  /** Preview cover; a local hit's is a bridge-relative path, never saved into a map. */
  coverUrl?: string
}

export type RecordSearchResult = {
  results: RecordSearchHit[]
  /** Sources that couldn't search, and why (shown in the picker). */
  unavailable: { source: PickableRecordSource; reason: string }[]
}

loadSpotifyCredentials()

function subsonicUrl(
  config: NavidromeConfig,
  method: string,
  params: Record<string, string>,
): string {
  const salt = randomBytes(6).toString("hex")
  const token = createHash("md5")
    .update(config.password + salt)
    .digest("hex")
  const query = new URLSearchParams({
    ...params,
    u: config.user,
    t: token,
    s: salt,
    v: "1.16.1",
    c: "game-studio",
    f: "json",
  })
  return `${config.url}/rest/${method}.view?${query}`
}

type SubsonicAlbum = {
  id: string
  name: string
  artist?: string
  year?: number
  songCount?: number
}

async function subsonic<T>(
  config: NavidromeConfig,
  method: string,
  params: Record<string, string>,
) {
  const response = await fetch(subsonicUrl(config, method, params))
  if (!response.ok) throw new Error(`Navidrome ${method} failed: ${response.status}`)
  const body = (await response.json()) as { "subsonic-response"?: { status?: string } & T }
  const payload = body["subsonic-response"]
  if (payload?.status !== "ok") throw new Error(`Navidrome ${method} returned an error`)
  return payload
}

function localHit(
  album: Pick<SubsonicAlbum, "id" | "name" | "artist" | "year" | "songCount">,
  opts: { cover: boolean } = { cover: true },
): RecordSearchHit {
  return {
    source: "local",
    id: album.id,
    title: album.name,
    artist: album.artist?.trim() || "Unknown artist",
    ...(album.year ? { year: album.year } : {}),
    trackCount: Math.max(1, album.songCount ?? 1),
    ...(opts.cover ? { coverUrl: `/records/local/${encodeURIComponent(album.id)}/cover` } : {}),
  }
}

function fileAlbumHit(album: NavidromeFileAlbum): RecordSearchHit {
  return localHit(
    {
      id: album.id,
      name: album.name,
      artist: album.artist,
      ...(album.year ? { year: album.year } : {}),
      songCount: album.songCount,
    },
    { cover: false },
  )
}

async function searchLocalLive(config: NavidromeConfig, query: string): Promise<RecordSearchHit[]> {
  const payload = await subsonic<{ searchResult3?: { album?: SubsonicAlbum[] } }>(
    config,
    "search3",
    {
      query,
      albumCount: "10",
      artistCount: "0",
      songCount: "0",
    },
  )
  return (payload.searchResult3?.album ?? []).map((album) => localHit(album))
}

function searchLocalFile(query: string): RecordSearchHit[] {
  const file = getOpenNavidromeLibraryFile()
  if (!file) {
    throw new Error("Choose a navidrome.db file in the Game Studio header")
  }
  return file.searchAlbums(query).map(fileAlbumHit)
}

async function searchLocal(query: string): Promise<RecordSearchHit[]> {
  if (isFileLibraryMode()) return searchLocalFile(query)
  const navidrome = resolveLiveNavidrome()?.config
  if (!navidrome) {
    throw new Error(NAVIDROME_LOGIN_MISSING)
  }
  return searchLocalLive(navidrome, query)
}

function credentialsMessage(error: unknown): string {
  return error instanceof SpotifyAppCredentialsError
    ? "Add SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET to the repo's .env"
    : error instanceof Error
      ? error.message
      : "Search failed"
}

export type TrackSearchHit = {
  source: string
  id: string
  title: string
  artist: string
  imageUrl?: string
}

export type TrackSearchResult = {
  results: TrackSearchHit[]
  unavailable: { source: string; reason: string }[]
}

async function searchLocalLiveSongs(config: NavidromeConfig, query: string): Promise<TrackSearchHit[]> {
  const payload = await subsonic<{
    searchResult3?: { song?: { id: string; title?: string; artist?: string; coverArt?: string }[] }
  }>(config, "search3", {
    query,
    albumCount: "0",
    artistCount: "0",
    songCount: "10",
  })
  return (payload.searchResult3?.song ?? []).flatMap((song) => {
    const title = song.title?.trim()
    if (!song.id || !title) return []
    return [
      {
        source: "local",
        id: song.id,
        title,
        artist: song.artist?.trim() || "Unknown artist",
      },
    ]
  })
}

function searchLocalFileSongs(query: string): TrackSearchHit[] {
  const file = getOpenNavidromeLibraryFile()
  if (!file) throw new Error("Choose a navidrome.db file in the Game Studio header")
  return file.searchSongs(query).map((song) => ({
    source: "local",
    id: song.id,
    title: song.title,
    artist: song.artist,
  }))
}

async function searchLocalSongs(query: string): Promise<TrackSearchHit[]> {
  if (isFileLibraryMode()) return searchLocalFileSongs(query)
  const navidrome = resolveLiveNavidrome()?.config
  if (!navidrome) throw new Error(NAVIDROME_LOGIN_MISSING)
  return searchLocalLiveSongs(navidrome, query)
}

/** Spotify and local track search for enqueue picks (ADR 0274). */
export async function searchTracks(query: string): Promise<TrackSearchResult> {
  const trimmed = query.trim()
  const out: TrackSearchResult = { results: [], unavailable: [] }
  if (!trimmed) return out
  const [spotify, local] = await Promise.allSettled([
    searchSpotifyCatalog(trimmed, { limit: 10 }),
    searchLocalSongs(trimmed),
  ])
  if (spotify.status === "fulfilled") {
    out.results.push(
      ...spotify.value.map((track) => ({
        source: "spotify",
        id: track.id,
        title: track.title,
        artist: track.artists[0]?.title ?? "Unknown artist",
        ...(track.images[0]?.url ? { imageUrl: track.images[0].url } : {}),
      })),
    )
  } else {
    out.unavailable.push({ source: "spotify", reason: credentialsMessage(spotify.reason) })
  }
  if (local.status === "fulfilled") out.results.push(...local.value)
  else out.unavailable.push({ source: "local", reason: credentialsMessage(local.reason) })
  return out
}

/** Spotify and local results side by side; a source that fails says why. */
export async function searchRecords(query: string): Promise<RecordSearchResult> {
  const trimmed = query.trim()
  const out: RecordSearchResult = { results: [], unavailable: [] }
  if (!trimmed) return out

  const [spotify, local] = await Promise.allSettled([
    searchSpotifyAlbums(trimmed),
    searchLocal(trimmed),
  ])
  if (spotify.status === "fulfilled") {
    out.results.push(
      ...spotify.value.map((hit) => ({
        ...hit,
        ...(hit.imageUrl ? { coverUrl: hit.imageUrl } : {}),
      })),
    )
  } else {
    out.unavailable.push({ source: "spotify", reason: credentialsMessage(spotify.reason) })
  }
  if (local.status === "fulfilled") out.results.push(...local.value)
  else out.unavailable.push({ source: "local", reason: credentialsMessage(local.reason) })
  // Add to Queue's relevance order; a matching library album beats the stream's copy.
  out.results = rankAlbumsByRelevance(trimmed, out.results, { promoteSource: "local" })
  return out
}

/** The pick's format, inferred the same way rooms do when the designer hasn't chosen one. */
export function withPickFormat(pick: PhysicalMediaPick): PhysicalMediaPick {
  if (pick.format) return pick
  return { ...pick, format: inferPhysicalMediaFormat(pick.year, pick.trackCount, pick.id).token }
}

/**
 * A ready pick, format filled. Local picks carry no image: the room fills its
 * own sleeve and lore from its library.
 */
export async function getRecordPick(source: string, id: string): Promise<PhysicalMediaPick | null> {
  if (source === "spotify") {
    if (!parseSpotifyAlbumId(id)) return null
    const pick = await getSpotifyAlbumPick(id)
    return pick ? withPickFormat(pick) : null
  }
  if (source === "local") {
    if (isFileLibraryMode()) {
      const file = getOpenNavidromeLibraryFile()
      if (!file) return null
      const album = file.getAlbum(id)
      if (!album) return null
      const { coverUrl: _cover, ...pick } = fileAlbumHit(album)
      return withPickFormat(pick)
    }
    const navidrome = resolveLiveNavidrome()?.config
    if (!navidrome) return null
    const payload = await subsonic<{ album?: SubsonicAlbum }>(navidrome, "getAlbum", { id })
    if (!payload.album) return null
    const { coverUrl: _cover, ...pick } = localHit(payload.album)
    return withPickFormat(pick)
  }
  return null
}

/** Most library albums the sandbox loads; a huge library still previews quickly. */
const LIBRARY_ALBUM_CAP = 2000
const LIBRARY_PAGE = 500

type SubsonicLibraryAlbum = SubsonicAlbum & {
  userRating?: number
  genre?: string
  genres?: { name?: string }[]
}

/** Navidrome stars are 1–5. Same rule as `LocalDriver` in the bridge daemon. */
function normalizeAlbumUserRating(value: unknown): number | undefined {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN
  if (!Number.isFinite(n) || n < 1 || n > 5) return undefined
  return Math.round(n)
}

/**
 * Fill ratings `getAlbumList2` omitted from `getAlbumList?type=highest`.
 * Matches `LocalDriver.listLibraryAlbums` (ADR 0111): a rating already on the
 * alphabetical page wins.
 */
export function mergeAlbumUserRatings<T extends { id: string; userRating?: number }>(
  rows: readonly T[],
  ratingsFromHighest: ReadonlyMap<string, number>,
): T[] {
  return rows.map((row) => {
    const userRating = normalizeAlbumUserRating(row.userRating) ?? ratingsFromHighest.get(row.id)
    if (userRating == null) return row.userRating == null ? row : { ...row, userRating: undefined }
    return userRating === row.userRating ? row : { ...row, userRating }
  })
}

/**
 * Rated albums only (`type=highest`). Child.userRating stays on the album
 * object when getAlbumList2 omits OpenSubsonic extensions. Same overlay as
 * `apps/bridge-daemon/src/drivers/local.ts` `LocalDriver.listLibraryAlbums`.
 */
async function fetchRatedAlbumUserRatings(config: NavidromeConfig): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  try {
    for (let offset = 0; offset < LIBRARY_ALBUM_CAP; offset += LIBRARY_PAGE) {
      const payload = await subsonic<{
        albumList?: {
          album?: { id?: string; userRating?: unknown } | { id?: string; userRating?: unknown }[]
        }
      }>(config, "getAlbumList", {
        type: "highest",
        size: String(LIBRARY_PAGE),
        offset: String(offset),
      })
      const raw = payload.albumList?.album
      const page = Array.isArray(raw) ? raw : raw ? [raw] : []
      if (page.length === 0) break
      for (const album of page) {
        const id = album.id?.trim()
        const userRating = normalizeAlbumUserRating(album.userRating)
        if (id && userRating != null) out.set(id, userRating)
      }
      if (page.length < LIBRARY_PAGE) break
    }
  } catch (error) {
    console.warn("[studio-bridge] getAlbumList type=highest failed", error)
  }
  return out
}

/**
 * The designer's Navidrome albums as `LibraryAlbumRow`s, so Game Studio's
 * sandbox can derive records like a bridge room does (ADR 0224 / 0230). Empty
 * when the active local source isn't configured or reachable.
 */
export async function listLibraryAlbums(): Promise<LibraryAlbumRow[]> {
  if (isFileLibraryMode()) {
    const file = getOpenNavidromeLibraryFile()
    return file ? file.listAlbums(LIBRARY_ALBUM_CAP) : []
  }
  const navidrome = resolveLiveNavidrome()?.config
  if (!navidrome) return []
  const ratingsFromHighest = await fetchRatedAlbumUserRatings(navidrome)
  const rows: LibraryAlbumRow[] = []
  for (let offset = 0; offset < LIBRARY_ALBUM_CAP; offset += LIBRARY_PAGE) {
    const payload = await subsonic<{ albumList2?: { album?: SubsonicLibraryAlbum[] } }>(
      navidrome,
      "getAlbumList2",
      { type: "alphabeticalByName", size: String(LIBRARY_PAGE), offset: String(offset) },
    )
    const page = payload.albumList2?.album ?? []
    for (const album of page) {
      const genres = normalizeRecordGenres([
        ...(album.genre ? [album.genre] : []),
        ...(album.genres ?? []).map((g) => g.name),
      ])
      rows.push({
        id: album.id,
        name: album.name,
        ...(album.artist ? { artist: album.artist } : {}),
        ...(album.year ? { year: album.year } : {}),
        ...(album.songCount ? { songCount: album.songCount } : {}),
        ...(album.userRating ? { userRating: album.userRating } : {}),
        ...(genres.length > 0 ? { genres } : {}),
      })
    }
    if (page.length < LIBRARY_PAGE) break
  }
  return mergeAlbumUserRatings(rows, ratingsFromHighest).slice(0, LIBRARY_ALBUM_CAP)
}

/**
 * A local album's cover, proxied so the designer's Navidrome password stays
 * server-side. File mode has no cover bytes (ADR 0230).
 */
export async function fetchLocalCover(id: string): Promise<Response | null> {
  if (isFileLibraryMode()) return null
  const navidrome = resolveLiveNavidrome()?.config
  if (!navidrome) return null
  const response = await fetch(subsonicUrl(navidrome, "getCoverArt", { id, size: "300" }))
  return response.ok ? response : null
}
