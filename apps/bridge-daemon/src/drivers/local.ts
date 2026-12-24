import { createHash } from "node:crypto"
import type {
  MetadataBrowseAlbum,
  MetadataBrowseArtist,
  MetadataGetAlbumResult,
  MetadataGetArtistResult,
  MetadataListAlbumsParams,
  MetadataListAlbumsResult,
  MetadataListArtistsParams,
  MetadataListArtistsResult,
  MetadataSourceTrack,
  MetadataSourceUrl,
} from "@repo/types"
import { normalizeRecordGenres } from "@repo/types"
import type { BridgeDaemonConfig } from "../config"
import type { Driver, DriverState } from "./Driver"
import {
  COVER_ART_BROWSE_SIZE,
  coverArtDataUriImages,
  mapNavidromeAlbumListWithCoverKeys,
  mapNavidromeArtistsWithCoverKeys,
  mapNavidromeBrowseAlbum,
} from "./localBrowse"
import { MpvPlayback } from "./localPlayback"
import {
  emptyAlbum,
  isPlaceholderArtist,
  isPlaceholderTitle,
  resolveLocalDisplayTitle,
} from "./localTags"
import type { NavidromeAlbum, NavidromeArtist, NavidromeSong } from "./localTypes"
import {
  AlbumMembershipCache,
  ALBUM_UNION_FETCH_CONCURRENCY,
  albumsFromMembership,
  artistCoverKeyFromMembership,
  artistsFromMembership,
  PlaylistMembershipCache,
  unionMembership,
  type PlaylistMembership,
} from "./localPlaylistCache"
import { CoverArtCache, coverCacheKey, mapWithConcurrency } from "./localCoverCache"
import {
  collectPublicUrlCandidates,
  pickPublicUrl,
  readPublicUrlCandidatesFromFile,
  resolveSongFilePath,
} from "./publicUrlTags"
import { assertFfmpegAvailable, encodeTrackPreviewClip } from "./trackPreviewClip"

const MAP_SONG_CONCURRENCY = 4
const COVER_ART_CONCURRENCY = 4
/** Max artists/albums per CatalogBrowse page (client infinite-scroll). */
export const LOCAL_BROWSE_PAGE_SIZE = 50
/**
 * Per-track / search thumbs on `album.images` (`mapSong`).
 * Was briefly tied to browse size (128) to shrink Redis RPC payloads; restored
 * now that covers live on S3 (ADR 0186) and only URL pointers hit Redis.
 */
export const COVER_ART_TRACK_SIZE = 640
export type CoverArtVariant = "sm" | "lg"
/** Playlist-sleeve sizes requested from Navidrome when the server asks for variants. */
export const COVER_ART_VARIANTS: Record<CoverArtVariant, number> = { sm: 384, lg: 1200 }
/** Flat `getPlaylistCoverArt` (no `variants` param) keeps the historical 640px size. */
export const COVER_ART_LEGACY_PLAYLIST_SIZE = 640

// Re-export pure helpers so existing tests keep importing from `./local`.
export {
  COVER_ART_BROWSE_SIZE,
  coverArtDataUriImages,
  coverArtImages,
  mapNavidromeAlbumList,
  mapNavidromeAlbumListWithCoverKeys,
  mapNavidromeArtists,
  mapNavidromeArtistsWithCoverKeys,
  mapNavidromeBrowseAlbum,
  type CoverArtUrlFn,
} from "./localBrowse"
export { resolveLocalDisplayTitle, titleFromFilename } from "./localTags"

function md5(s: string) {
  return createHash("md5").update(s).digest("hex")
}

/** Coerce Subsonic JSON numbers that may arrive as strings. */
export function parseSubsonicNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value.trim())
    if (Number.isFinite(n)) return n
  }
  return undefined
}

/** Subsonic `genre` plus OpenSubsonic `genres[].name`, deduped and capped. */
export function navidromeAlbumGenres(album: Pick<NavidromeAlbum, "genre" | "genres">): string[] {
  const named = Array.isArray(album.genres) ? album.genres.map((g) => g?.name) : []
  return normalizeRecordGenres([album.genre, ...named])
}

function normalizeAlbumUserRating(value: unknown): number | undefined {
  const n = parseSubsonicNumber(value)
  if (n == null) return undefined
  if (n < 1 || n > 5) return undefined
  return Math.round(n)
}

/**
 * Navidrome's album comment rule (`allOrNothing` in `model/mediafile.go`): the
 * comment only counts when every track carries the same one.
 */
export function rollupAlbumComment(songs: readonly { comment?: unknown }[]): string | undefined {
  if (songs.length === 0) return undefined
  const distinct = new Set(
    songs.map((s) => (typeof s.comment === "string" ? s.comment.trim() : "")),
  )
  if (distinct.size !== 1) return undefined
  const [only] = distinct
  return only || undefined
}

function normalizeIdList(ids?: string[]): string[] {
  if (!ids?.length) return []
  return Array.from(new Set(ids.map((p) => p.trim()).filter(Boolean)))
}

/** @deprecated Prefer {@link normalizeIdList}. */
function normalizePlaylistIds(playlistIds?: string[]): string[] {
  return normalizeIdList(playlistIds)
}

export type LocalCatalogFilter = {
  playlistIds?: string[]
  albumIds?: string[]
}

export type LibraryAlbumListItem = {
  id: string
  name: string
  artist?: string
  year?: number
  songCount?: number
  /** Subsonic coverArt key only — never a data URI. */
  coverArt?: string
  /** Navidrome userRating (1–5) when present; drives Physical Media rarity (ADR 0111). */
  userRating?: number
  /** Navidrome album genres; filters record bins (ADR 0222). */
  genres?: string[]
}

const LIBRARY_ALBUM_PAGE_SIZE = 500

/** Sleeve batches and catalog refresh share one pair of Subsonic walks. */
export const LIBRARY_ALBUM_LIST_TTL_MS = 3 * 60 * 1000

/** search3 album hits for a local pick. Artist + title stays well under this. */
const LIBRARY_ALBUM_SEARCH_COUNT = 50

export function normalizeCoverVariants(raw: unknown): CoverArtVariant[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined
  const out: CoverArtVariant[] = []
  for (const value of raw) {
    if ((value === "sm" || value === "lg") && !out.includes(value)) out.push(value)
  }
  return out.length > 0 ? out : undefined
}

export class LocalDriver implements Driver {
  readonly source = "local" as const
  private readonly playback: MpvPlayback
  private readonly playlistCache: PlaylistMembershipCache
  private readonly albumCache: AlbumMembershipCache
  private readonly coverCache: CoverArtCache
  /** coverArt keys discovered via listLibraryAlbums (albumId → coverArt). */
  private readonly albumCoverKeys = new Map<string, string>()
  /** Full album list from the last complete crawl. */
  private libraryAlbumList: { at: number; albums: LibraryAlbumListItem[] } | null = null
  private libraryAlbumListInflight: Promise<LibraryAlbumListItem[]> | null = null
  /** Bumped on invalidate so an in-flight crawl cannot refill the memo. */
  private libraryAlbumListGeneration = 0

  constructor(
    private readonly navidrome: BridgeDaemonConfig["navidrome"],
    mpvConfig: BridgeDaemonConfig["mpv"],
  ) {
    this.playback = new MpvPlayback(mpvConfig)
    this.playlistCache = new PlaylistMembershipCache((playlistId) =>
      this.fetchPlaylistEntries(playlistId),
    )
    this.albumCache = new AlbumMembershipCache((albumId) => this.fetchAlbumMembership(albumId))
    this.coverCache = new CoverArtCache((coverKey, sizePx) =>
      this.fetchCoverDataUri(coverKey, sizePx),
    )
  }

  async start(): Promise<void> {
    await this.playback.start()
  }

  async stop(): Promise<void> {
    this.invalidateLocalLibraryCache()
    await this.playback.stop()
  }

  /** Drop playlist/album membership and cover-art caches (admin refresh / reconnect). */
  invalidateLocalLibraryCache(): void {
    this.playlistCache.invalidate()
    this.albumCache.invalidate()
    this.albumCoverKeys.clear()
    this.coverCache.invalidate()
    this.libraryAlbumList = null
    this.libraryAlbumListInflight = null
    this.libraryAlbumListGeneration++
  }

  async healthy(): Promise<boolean> {
    return this.playback.healthy()
  }

  playerPid(): number | null {
    return this.playback.pid()
  }

  private authParams(): string {
    const { username, password } = this.navidrome
    const salt = Math.random().toString(36).slice(2)
    const token = md5(password + salt)
    return `u=${encodeURIComponent(username)}&t=${token}&s=${salt}&v=1.16.1&c=bridge&f=json`
  }

  /**
   * Fetch cover bytes into a data-URI `images` entry. CatalogBrowse runs in
   * listeners' browsers; Navidrome LAN URLs are unreachable off the DJ Mac.
   */
  private async resolveBrowseCoverImages(
    coverArt: string | undefined,
  ): Promise<import("@repo/types").MetadataSourceUrl[] | undefined> {
    const key = coverArt?.trim()
    if (!key) return undefined
    const dataUri = await this.coverCache.get(key, COVER_ART_BROWSE_SIZE)
    return coverArtDataUriImages(key, dataUri)
  }

  private async withBrowseCoverDataUris<
    T extends { images?: import("@repo/types").MetadataSourceUrl[] },
  >(items: T[], coverKeys: (string | undefined)[]): Promise<T[]> {
    const pairs = items.map((item, i) => ({ item, coverKey: coverKeys[i] }))
    return mapWithConcurrency(pairs, COVER_ART_CONCURRENCY, async ({ item, coverKey }) => ({
      ...item,
      images: await this.resolveBrowseCoverImages(coverKey),
    }))
  }

  streamUrl(id: string): string {
    return `${this.navidrome.url}/rest/stream.view?id=${encodeURIComponent(id)}&${this.authParams()}`
  }

  private async fetchPlaylistEntries(playlistId: string) {
    if (!this.navidrome.username || !playlistId) return []
    const url = `${this.navidrome.url}/rest/getPlaylist.view?id=${encodeURIComponent(playlistId)}&${this.authParams()}`
    const res = await fetch(url)
    if (!res.ok) {
      console.warn(`[LocalDriver] getPlaylist ${playlistId} failed: ${res.status}`)
      return []
    }
    const data = (await res.json()) as any
    const entry = data?.["subsonic-response"]?.playlist?.entry
    return Array.isArray(entry) ? entry : entry ? [entry] : []
  }

  private async fetchAlbumMembership(albumId: string) {
    if (!this.navidrome.username || !albumId) return { songs: [] }
    const url = `${this.navidrome.url}/rest/getAlbum.view?id=${encodeURIComponent(albumId)}&${this.authParams()}`
    const res = await fetch(url)
    if (!res.ok) {
      console.warn(`[LocalDriver] getAlbum ${albumId} failed: ${res.status}`)
      return { songs: [] }
    }
    const data = (await res.json()) as any
    const album = data?.["subsonic-response"]?.album as
      | (NavidromeAlbum & { song?: NavidromeSong | NavidromeSong[] })
      | undefined
    if (!album?.id) return { songs: [] }
    const songRaw = album.song
    const songs = Array.isArray(songRaw) ? songRaw : songRaw ? [songRaw] : []
    const coverArt = album.coverArt?.trim()
    if (coverArt) this.albumCoverKeys.set(String(album.id), coverArt)
    return {
      songs,
      album: {
        name: album.name,
        artist: album.artist,
        artistId: album.artistId,
        coverArt: album.coverArt,
      },
    }
  }

  /**
   * Restricted catalog membership when either playlistIds or albumIds is non-empty.
   * Both empty → null (full library).
   */
  private async membershipFor(filter?: LocalCatalogFilter): Promise<PlaylistMembership | null> {
    const playlistIds = normalizeIdList(filter?.playlistIds)
    const albumIds = normalizeIdList(filter?.albumIds)
    if (playlistIds.length === 0 && albumIds.length === 0) return null
    const parts: PlaylistMembership[] = []
    if (playlistIds.length > 0) parts.push(await this.playlistCache.getUnion(playlistIds))
    if (albumIds.length > 0) parts.push(await this.albumCache.getUnion(albumIds))
    return parts.length === 1 ? parts[0]! : unionMembership(parts)
  }

  /** Album-id shelf with no playlists — filter by song.albumId instead of getUnion. */
  private isAlbumOnlyShelf(playlistIds?: string[], albumIds?: string[]): boolean {
    return normalizeIdList(playlistIds).length === 0 && normalizeIdList(albumIds).length > 0
  }

  private albumIdAllowSet(albumIds?: string[]): Set<string> {
    return new Set(normalizeIdList(albumIds))
  }

  async listPlaylistTracks(playlistId: string): Promise<MetadataSourceTrack[]> {
    if (!this.navidrome.username || !playlistId.trim()) return []
    const membership = await this.playlistCache.get(playlistId)
    return mapWithConcurrency(membership.entries, MAP_SONG_CONCURRENCY, (song) =>
      this.mapSong(song),
    )
  }

  /**
   * Ordered track id (+ optional albumId) rows for a playlist — no mapSong / cover
   * fetches. Used for Physical Media playlist-over-album de-dup.
   */
  async listPlaylistTrackIds(playlistId: string): Promise<Array<{ id: string; albumId?: string }>> {
    if (!this.navidrome.username || !playlistId.trim()) return []
    const membership = await this.playlistCache.get(playlistId)
    const out: Array<{ id: string; albumId?: string }> = []
    for (const entry of membership.entries) {
      const id = entry.id != null ? String(entry.id).trim() : ""
      if (!id) continue
      const albumId = entry.albumId != null ? String(entry.albumId).trim() : ""
      out.push(albumId ? { id, albumId } : { id })
    }
    return out
  }

  /**
   * Ordered track ids for an album from membership cache — no mapSong.
   */
  async listAlbumTrackIds(albumId: string): Promise<string[]> {
    if (!this.navidrome.username || !albumId.trim()) return []
    const membership = await this.albumCache.get(albumId)
    const out: string[] = []
    for (const entry of membership.entries) {
      const id = entry.id != null ? String(entry.id).trim() : ""
      if (id) out.push(id)
    }
    return out
  }

  /**
   * Album-level comment per album id, rolled up like Navidrome's `album.comment`
   * (which `getAlbum` does not return). Albums without one are omitted.
   */
  async getAlbumComments(albumIds: string[]): Promise<Record<string, string>> {
    if (!this.navidrome.username) return {}
    const ids = normalizeIdList(albumIds)
    const out: Record<string, string> = {}
    await mapWithConcurrency(ids, ALBUM_UNION_FETCH_CONCURRENCY, async (id) => {
      const membership = await this.albumCache.get(id)
      const comment = rollupAlbumComment(membership.entries)
      if (comment) out[id] = comment
    })
    return out
  }

  async playlistsContainingTrack(
    trackId: string,
    playlistIds: string[],
    options?: { firstMatch?: boolean },
  ): Promise<string[]> {
    return this.playlistCache.playlistsContainingTrack(trackId, playlistIds, options)
  }

  /**
   * Navidrome album id for a track (one getSong). A song belongs to at most one
   * album — prefer this over scanning album membership caches.
   */
  async fetchSongAlbumId(trackId: string): Promise<string | undefined> {
    const id = trackId.trim()
    if (!this.navidrome.username || !id) return undefined
    const url = `${this.navidrome.url}/rest/getSong.view?id=${encodeURIComponent(id)}&${this.authParams()}`
    const res = await fetch(url)
    if (!res.ok) {
      console.warn(`[LocalDriver] getSong ${id} failed: ${res.status}`)
      return undefined
    }
    const data = (await res.json()) as any
    const song = data?.["subsonic-response"]?.song as NavidromeSong | undefined
    const albumId = song?.albumId != null ? String(song.albumId).trim() : ""
    return albumId || undefined
  }

  /**
   * Which of `albumIds` is this track's album. O(1) getSong — never fetches
   * every album in the filter (Physical Media catalog mode can be thousands).
   */
  async albumsContainingTrack(
    trackId: string,
    albumIds: string[],
    _options?: { firstMatch?: boolean },
  ): Promise<string[]> {
    const unique = [...new Set(albumIds.map((a) => a.trim()).filter(Boolean))]
    if (unique.length === 0) return []
    const albumId = await this.fetchSongAlbumId(trackId)
    if (!albumId) return []
    return unique.includes(albumId) ? [albumId] : []
  }

  /**
   * Which of the given playlists / albums contain `trackId`.
   * Always returns the object shape so album shelf grants fail closed on old
   * adapters that ignore albumIds (and vice versa).
   *
   * When `includeTrackAlbumId` is true, the track's Navidrome album id is
   * included in `albumIds` (callers filter against their derived SKU map).
   * That avoids shipping thousands of album ids on Now Playing / queue augment.
   */
  async checkPlaylistMembership(
    trackId: string,
    playlistIds: string[],
    albumIds: string[] = [],
    options?: { firstMatch?: boolean; includeTrackAlbumId?: boolean },
  ): Promise<{ playlistIds: string[]; albumIds: string[] }> {
    const albumFilter = [...new Set(albumIds.map((a) => a.trim()).filter(Boolean))]
    const wantTrackAlbum = options?.includeTrackAlbumId === true
    const needSongAlbum = wantTrackAlbum || albumFilter.length > 0

    const [matchedPlaylists, trackAlbumId] = await Promise.all([
      this.playlistsContainingTrack(trackId, playlistIds, options),
      needSongAlbum ? this.fetchSongAlbumId(trackId) : Promise.resolve(undefined),
    ])

    const albumOut: string[] = []
    if (trackAlbumId && albumFilter.includes(trackAlbumId)) {
      albumOut.push(trackAlbumId)
    }
    if (wantTrackAlbum && trackAlbumId && !albumOut.includes(trackAlbumId)) {
      albumOut.push(trackAlbumId)
    }
    return { playlistIds: matchedPlaylists, albumIds: albumOut }
  }

  /**
   * Batch of {@link checkPlaylistMembership} for queue/playlist sleeve augment.
   * Bounded concurrency so a long playlist does not stampede Navidrome getSong.
   */
  async checkPlaylistMembershipBatch(
    trackIds: string[],
    playlistIds: string[],
    albumIds: string[] = [],
    options?: { firstMatch?: boolean; includeTrackAlbumId?: boolean },
  ): Promise<Record<string, { playlistIds: string[]; albumIds: string[] }>> {
    const unique = [...new Set(trackIds.map((id) => id.trim()).filter(Boolean))]
    const out: Record<string, { playlistIds: string[]; albumIds: string[] }> = {}
    await mapWithConcurrency(unique, ALBUM_UNION_FETCH_CONCURRENCY, async (id) => {
      out[id] = await this.checkPlaylistMembership(id, playlistIds, albumIds, options)
    })
    return out
  }

  /**
   * List Navidrome playlists (admin shelf picker / Physical Media derivation).
   * Returns id + name (+ songCount / comment when present).
   */
  async listPlaylists(): Promise<
    Array<{ id: string; name: string; songCount?: number; comment?: string }>
  > {
    if (!this.navidrome.username) return []
    const url = `${this.navidrome.url}/rest/getPlaylists.view?${this.authParams()}`
    const res = await fetch(url)
    if (!res.ok) {
      console.warn(`[LocalDriver] getPlaylists failed: ${res.status}`)
      return []
    }
    const data = (await res.json()) as any
    const raw = data?.["subsonic-response"]?.playlists?.playlist
    const list = Array.isArray(raw) ? raw : raw ? [raw] : []
    const out: Array<{ id: string; name: string; songCount?: number; comment?: string }> = []
    for (const p of list) {
      const id = p?.id != null ? String(p.id) : ""
      if (!id) continue
      const comment = typeof p.comment === "string" ? p.comment.trim() : ""
      out.push({
        id,
        name: String(p.name ?? id).trim() || id,
        ...(typeof p.songCount === "number" ? { songCount: p.songCount } : {}),
        ...(comment ? { comment } : {}),
      })
    }
    out.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }))
    return out
  }

  /**
   * Cover art (data URIs) for the given playlists, keyed by playlist id. Navidrome
   * exposes playlist art under a `pl-<id>` cover key; playlists without art are
   * omitted from the result.
   *
   * When `variants` is omitted, returns today's flat `Record<id, dataUri>` at 640px
   * so an old adapter talking to a new daemon still works. When `variants` is set,
   * returns `Record<id, { sm?, lg? }>`.
   */
  async getPlaylistCoverArt(
    playlistIds: string[],
    variants?: CoverArtVariant[],
  ): Promise<Record<string, string> | Record<string, { sm?: string; lg?: string }>> {
    if (!this.navidrome.username) return {}
    const ids = normalizePlaylistIds(playlistIds)
    if (ids.length === 0) return {}
    const requested = normalizeCoverVariants(variants)
    if (!requested) {
      const out: Record<string, string> = {}
      await mapWithConcurrency(ids, COVER_ART_CONCURRENCY, async (id) => {
        const dataUri = await this.coverCache.get(`pl-${id}`, COVER_ART_LEGACY_PLAYLIST_SIZE)
        if (dataUri) out[id] = dataUri
      })
      return out
    }
    const out: Record<string, { sm?: string; lg?: string }> = {}
    await mapWithConcurrency(ids, COVER_ART_CONCURRENCY, async (id) => {
      const bag: { sm?: string; lg?: string } = {}
      for (const variant of requested) {
        const dataUri = await this.coverCache.get(`pl-${id}`, COVER_ART_VARIANTS[variant])
        if (dataUri) bag[variant] = dataUri
      }
      if (bag.sm || bag.lg) out[id] = bag
    })
    return out
  }

  /**
   * Full Navidrome album catalog for Physical Media album-shelf SKU derivation.
   * Pages getAlbumList2 alphabeticalByName; returns coverArt keys only (no data URIs).
   * Overlay `userRating` from getAlbumList `type=highest` — Navidrome 0.63 puts stars on
   * the OpenSubsonic extension of AlbumID3, which some clients/configs omit, while
   * Child.userRating on getAlbumList stays on the album object (ADR 0111).
   */
  async listLibraryAlbums(): Promise<LibraryAlbumListItem[]> {
    if (!this.navidrome.username) return []
    const cached = this.libraryAlbumList
    if (cached && Date.now() - cached.at < LIBRARY_ALBUM_LIST_TTL_MS) return cached.albums
    const inflight = this.libraryAlbumListInflight
    if (inflight) return inflight
    const generation = this.libraryAlbumListGeneration
    const pending = this.fetchLibraryAlbums()
      .then((result) => {
        if (generation === this.libraryAlbumListGeneration && result.complete) {
          this.libraryAlbumList = { at: Date.now(), albums: result.albums }
        }
        return result.albums
      })
      .finally(() => {
        if (this.libraryAlbumListInflight === pending) this.libraryAlbumListInflight = null
      })
    this.libraryAlbumListInflight = pending
    return pending
  }

  /**
   * Id lookup (`getAlbum`) or album search (`search3`) for one local pick.
   * Does not page the catalog. An id hit wins over `query`.
   */
  async findLibraryAlbums(params: {
    id?: string
    query?: string
  }): Promise<LibraryAlbumListItem[]> {
    if (!this.navidrome.username) return []
    const id = params.id?.trim()
    if (id) {
      const album = await this.fetchLibraryAlbumById(id)
      return album ? [album] : []
    }
    const query = params.query?.trim()
    if (!query) return []
    return this.searchLibraryAlbums(query)
  }

  private async fetchLibraryAlbums(): Promise<{
    albums: LibraryAlbumListItem[]
    complete: boolean
  }> {
    const ratingsFromHighest = await this.fetchRatedAlbumUserRatings()
    const out: LibraryAlbumListItem[] = []
    let offset = 0
    for (;;) {
      const url =
        `${this.navidrome.url}/rest/getAlbumList2.view?type=alphabeticalByName` +
        `&size=${LIBRARY_ALBUM_PAGE_SIZE}&offset=${offset}&${this.authParams()}`
      const res = await fetch(url)
      if (!res.ok) {
        console.warn(`[LocalDriver] getAlbumList2 failed: ${res.status}`)
        return { albums: out, complete: false }
      }
      const data = (await res.json()) as any
      const raw = data?.["subsonic-response"]?.albumList2?.album
      const list: NavidromeAlbum[] = Array.isArray(raw) ? raw : raw ? [raw] : []
      if (list.length === 0) break
      for (const album of list) {
        const item = this.libraryAlbumItem(album, ratingsFromHighest)
        if (item) out.push(item)
      }
      if (list.length < LIBRARY_ALBUM_PAGE_SIZE) break
      offset += LIBRARY_ALBUM_PAGE_SIZE
    }
    return { albums: out, complete: true }
  }

  private libraryAlbumItem(
    album: NavidromeAlbum,
    ratings?: ReadonlyMap<string, number>,
  ): LibraryAlbumListItem | null {
    const id = album?.id != null ? String(album.id) : ""
    if (!id) return null
    const coverArt = album.coverArt?.trim() || undefined
    if (coverArt) this.albumCoverKeys.set(id, coverArt)
    const userRating = normalizeAlbumUserRating(album.userRating) ?? ratings?.get(id)
    const year = parseSubsonicNumber(album.year)
    const songCount = parseSubsonicNumber(album.songCount)
    const genres = navidromeAlbumGenres(album)
    return {
      id,
      name: String(album.name ?? id).trim() || id,
      ...(album.artist != null && String(album.artist).trim()
        ? { artist: String(album.artist).trim() }
        : {}),
      ...(year != null ? { year } : {}),
      ...(songCount != null ? { songCount } : {}),
      ...(coverArt ? { coverArt } : {}),
      ...(userRating != null ? { userRating } : {}),
      ...(genres.length > 0 ? { genres } : {}),
    }
  }

  private async fetchLibraryAlbumById(albumId: string): Promise<LibraryAlbumListItem | null> {
    const url = `${this.navidrome.url}/rest/getAlbum.view?id=${encodeURIComponent(albumId)}&${this.authParams()}`
    const res = await fetch(url)
    if (!res.ok) {
      console.warn(`[LocalDriver] getAlbum ${albumId} failed: ${res.status}`)
      return null
    }
    const data = (await res.json()) as any
    const album = data?.["subsonic-response"]?.album as NavidromeAlbum | undefined
    if (!album) return null
    return this.libraryAlbumItem(album)
  }

  private async searchLibraryAlbums(query: string): Promise<LibraryAlbumListItem[]> {
    const url =
      `${this.navidrome.url}/rest/search3.view?query=${encodeURIComponent(query)}` +
      `&artistCount=0&albumCount=${LIBRARY_ALBUM_SEARCH_COUNT}&songCount=0&${this.authParams()}`
    const res = await fetch(url)
    if (!res.ok) {
      console.warn(`[LocalDriver] search3 albums failed: ${res.status}`)
      return []
    }
    const data = (await res.json()) as any
    const raw = data?.["subsonic-response"]?.searchResult3?.album
    const list: NavidromeAlbum[] = Array.isArray(raw) ? raw : raw ? [raw] : []
    return list.flatMap((album) => {
      const item = this.libraryAlbumItem(album)
      return item ? [item] : []
    })
  }

  /**
   * Rated albums only (`type=highest`). Child.userRating lives on the album object
   * even when getAlbumList2 omits OpenSubsonic extensions.
   */
  private async fetchRatedAlbumUserRatings(): Promise<Map<string, number>> {
    const out = new Map<string, number>()
    if (!this.navidrome.username) return out
    let offset = 0
    for (;;) {
      const url =
        `${this.navidrome.url}/rest/getAlbumList.view?type=highest` +
        `&size=${LIBRARY_ALBUM_PAGE_SIZE}&offset=${offset}&${this.authParams()}`
      const res = await fetch(url)
      if (!res.ok) {
        console.warn(`[LocalDriver] getAlbumList type=highest failed: ${res.status}`)
        break
      }
      const data = (await res.json()) as any
      const raw = data?.["subsonic-response"]?.albumList?.album
      const list = Array.isArray(raw) ? raw : raw ? [raw] : []
      if (list.length === 0) break
      for (const a of list) {
        const id = a?.id != null ? String(a.id) : ""
        if (!id) continue
        const userRating = normalizeAlbumUserRating(a.userRating)
        if (userRating != null) out.set(id, userRating)
      }
      if (list.length < LIBRARY_ALBUM_PAGE_SIZE) break
      offset += LIBRARY_ALBUM_PAGE_SIZE
    }
    return out
  }

  private albumCoverKey(albumId: string): string {
    const id = albumId.trim()
    const fromList = this.albumCoverKeys.get(id)?.trim()
    if (fromList) return fromList
    const peeked = this.albumCache.peek(id)?.albums.get(id)?.coverArt?.trim()
    if (peeked) return peeked
    // Navidrome accepts album ids as getCoverArt ids.
    return id
  }

  /**
   * Cover art (data URIs) for the given albums, keyed by album id.
   * Cover key = prior list/cache `coverArt` or the album id (no `pl-` prefix).
   */
  async getAlbumCoverArt(
    albumIds: string[],
    variants?: CoverArtVariant[],
  ): Promise<Record<string, string> | Record<string, { sm?: string; lg?: string }>> {
    if (!this.navidrome.username) return {}
    const ids = normalizeIdList(albumIds)
    if (ids.length === 0) return {}
    const requested = normalizeCoverVariants(variants)
    if (!requested) {
      const out: Record<string, string> = {}
      await mapWithConcurrency(ids, COVER_ART_CONCURRENCY, async (id) => {
        const dataUri = await this.coverCache.get(
          this.albumCoverKey(id),
          COVER_ART_LEGACY_PLAYLIST_SIZE,
        )
        if (dataUri) out[id] = dataUri
      })
      return out
    }
    const out: Record<string, { sm?: string; lg?: string }> = {}
    await mapWithConcurrency(ids, COVER_ART_CONCURRENCY, async (id) => {
      const coverKey = this.albumCoverKey(id)
      const bag: { sm?: string; lg?: string } = {}
      for (const variant of requested) {
        const dataUri = await this.coverCache.get(coverKey, COVER_ART_VARIANTS[variant])
        if (dataUri) bag[variant] = dataUri
      }
      if (bag.sm || bag.lg) out[id] = bag
    })
    return out
  }

  private async fetchCoverDataUri(coverKey: string, sizePx: number): Promise<string | undefined> {
    try {
      const coverUrl = `${this.navidrome.url}/rest/getCoverArt.view?id=${encodeURIComponent(coverKey)}&size=${sizePx}&${this.authParams()}`
      const coverRes = await fetch(coverUrl)
      if (!coverRes.ok) return undefined
      const buf = Buffer.from(await coverRes.arrayBuffer())
      const ct = coverRes.headers.get("content-type") ?? "image/jpeg"
      return `data:${ct};base64,${buf.toString("base64")}`
    } catch {
      return undefined
    }
  }

  private async resolvePublicUrl(song: NavidromeSong): Promise<string | undefined> {
    const filePath = resolveSongFilePath(this.navidrome.musicFolder, song.path)
    const fromFile = filePath ? await readPublicUrlCandidatesFromFile(filePath) : {}
    // API comment/mbid fill gaps; file tags win for the same token.
    const candidates = {
      ...collectPublicUrlCandidates({
        comment: song.comment,
        musicBrainzId: song.musicBrainzId,
      }),
      ...fromFile,
    }
    return pickPublicUrl(candidates, this.navidrome.publicUrlTagPriority)
  }

  private async mapSong(
    song: NavidromeSong,
    options?: { albumImages?: MetadataSourceUrl[] },
  ): Promise<MetadataSourceTrack> {
    const id = String(song.id ?? "")
    // Album drill-in passes the record's one cover. Repeating a 640px data URI
    // on every track closes the /device socket (engine.io's 1MB default).
    let images = options?.albumImages
    if (!images) {
      const coverKey = coverCacheKey(song)
      const coverDataUri = coverKey
        ? await this.coverCache.get(coverKey, COVER_ART_TRACK_SIZE)
        : undefined
      images = coverDataUri ? [{ type: "image" as const, url: coverDataUri, id }] : []
    }
    const artistTitle = isPlaceholderArtist(song.artist) ? "" : String(song.artist).trim()
    const publicUrl = await this.resolvePublicUrl(song)

    return {
      id,
      title: resolveLocalDisplayTitle(song),
      urls: [
        { type: "resource", url: `local:${id}`, id },
        ...(publicUrl ? [{ type: "resource" as const, url: publicUrl, id: "external" }] : []),
      ],
      artists: artistTitle
        ? [{ id: String(song.artistId ?? ""), title: artistTitle, urls: [] }]
        : [],
      album: {
        ...emptyAlbum(images),
        id: String(song.albumId ?? ""),
        title: song.album ?? "",
      },
      duration: (song.duration ?? 0) * 1000,
      explicit: false,
      trackNumber: song.track ?? 0,
      discNumber: song.discNumber ?? 0,
      popularity: 0,
      // Row UIs read `album.images`; omit the duplicate  so search/browse RPC stays small.
      images: [],
    }
  }

  /**
   * Encode a ~15s mid-track MP3 preview (ADR 0103).
   * Prefers the file on disk via musicFolder + song path; falls back to authenticated
   * stream.view (same URL mpv uses) when the path cannot be resolved.
   */
  async getTrackPreview(trackId: string): Promise<{
    mimeType: "audio/mpeg"
    data: string
    durationMs: number
    title?: string
    artist?: string
    album?: string
    discNumber?: number
    trackNumber?: number
    trackDurationMs?: number
  }> {
    await assertFfmpegAvailable()
    const id = trackId.trim()
    if (!this.navidrome.username || !id) {
      throw new Error("Track id is required")
    }
    const url = `${this.navidrome.url}/rest/getSong.view?id=${encodeURIComponent(id)}&${this.authParams()}`
    const res = await fetch(url)
    if (!res.ok) throw new Error(`Navidrome getSong failed: ${res.status}`)
    const data = (await res.json()) as any
    const song = data?.["subsonic-response"]?.song as NavidromeSong | undefined
    if (!song?.id) throw new Error("Track not found")
    const diskPath = resolveSongFilePath(this.navidrome.musicFolder, song.path)
    const input = diskPath ?? this.streamUrl(id)
    if (!diskPath) {
      console.warn(
        `[local] preview ${id}: using stream.view (song.path=${song.path ?? "?"}, musicFolder=${this.navidrome.musicFolder ? "set" : "unset"})`,
      )
    }
    const durationSec = song.duration ?? 0
    const clip = await encodeTrackPreviewClip({
      trackId: id,
      input,
      durationSec: durationSec > 0 ? durationSec : 15,
    })
    const artistTitle = isPlaceholderArtist(song.artist) ? "" : String(song.artist ?? "").trim()
    return {
      ...clip,
      title: resolveLocalDisplayTitle(song),
      ...(artistTitle ? { artist: artistTitle } : {}),
      ...(song.album ? { album: String(song.album) } : {}),
      discNumber: song.discNumber ?? 0,
      trackNumber: song.track ?? 0,
      trackDurationMs: (song.duration ?? 0) * 1000,
    }
  }

  async findById(
    id: string,
    playlistIds?: string[],
    albumIds?: string[],
  ): Promise<MetadataSourceTrack | null> {
    if (!this.navidrome.username || !id) return null

    // Album-only shelf: one getSong + albumId ∈ allowlist (no getAlbum × N union).
    if (this.isAlbumOnlyShelf(playlistIds, albumIds)) {
      const allow = this.albumIdAllowSet(albumIds)
      const url = `${this.navidrome.url}/rest/getSong.view?id=${encodeURIComponent(id)}&${this.authParams()}`
      const res = await fetch(url)
      if (!res.ok) return null
      const data = (await res.json()) as any
      const song = data?.["subsonic-response"]?.song as NavidromeSong | undefined
      if (!song?.id) return null
      const songAlbum = song.albumId != null ? String(song.albumId).trim() : ""
      if (!songAlbum || !allow.has(songAlbum)) return null
      return this.mapSong(song)
    }

    const membership = await this.membershipFor({ playlistIds, albumIds })
    if (membership && !membership.trackIds.has(id)) return null
    const url = `${this.navidrome.url}/rest/getSong.view?id=${encodeURIComponent(id)}&${this.authParams()}`
    const res = await fetch(url)
    if (!res.ok) return null
    const data = (await res.json()) as any
    const song = data?.["subsonic-response"]?.song as NavidromeSong | undefined
    if (!song?.id) return null
    return this.mapSong(song)
  }

  /**
   * Fill gaps for Now Playing / playTrack when the platform sent id stubs
   * (title=id, artist=Local) or empty tags.
   */
  async resolvePlayMeta(
    trackId: string,
    incoming?: { title?: string; artist?: string; album?: string },
  ): Promise<{ title: string; artist: string; album: string }> {
    const track = await this.findById(trackId)
    const title = !isPlaceholderTitle(incoming?.title, trackId)
      ? String(incoming!.title).trim()
      : track?.title || trackId
    const artist = !isPlaceholderArtist(incoming?.artist)
      ? String(incoming!.artist).trim()
      : (track?.artists?.[0]?.title ?? "")
    const album = (incoming?.album ?? "").trim() || track?.album?.title || ""
    return { title, artist, album }
  }

  async search(
    query: string,
    playlistIds?: string[],
    albumIds?: string[],
  ): Promise<MetadataSourceTrack[]> {
    if (!this.navidrome.username) return []
    const url = `${this.navidrome.url}/rest/search3.view?query=${encodeURIComponent(query)}&songCount=20&${this.authParams()}`
    const res = await fetch(url)
    if (!res.ok) throw new Error(`Navidrome search failed: ${res.status}`)
    const data = (await res.json()) as any
    const songs = data?.["subsonic-response"]?.searchResult3?.song ?? []
    const list: NavidromeSong[] = Array.isArray(songs) ? songs : songs ? [songs] : []

    let filtered: NavidromeSong[]
    if (this.isAlbumOnlyShelf(playlistIds, albumIds)) {
      const allow = this.albumIdAllowSet(albumIds)
      filtered = list.filter((song) => {
        const albumId = song.albumId != null ? String(song.albumId).trim() : ""
        return Boolean(albumId && allow.has(albumId))
      })
    } else {
      const membership = await this.membershipFor({ playlistIds, albumIds })
      filtered = list.filter((song) => {
        const id = String(song.id ?? "")
        return !membership || membership.trackIds.has(id)
      })
    }
    return mapWithConcurrency(filtered, MAP_SONG_CONCURRENCY, (song) => this.mapSong(song))
  }

  async listArtists(params?: MetadataListArtistsParams): Promise<MetadataListArtistsResult> {
    if (!this.navidrome.username) return { items: [], total: 0 }
    if (this.isAlbumOnlyShelf(params?.playlistIds, params?.albumIds)) {
      return this.listArtistsForAlbumShelf(params)
    }
    const membership = await this.membershipFor({
      playlistIds: params?.playlistIds,
      albumIds: params?.albumIds,
    })
    let items: MetadataBrowseArtist[]
    let coverKeys: (string | undefined)[]
    if (membership) {
      items = artistsFromMembership(membership, params?.query)
      coverKeys = items.map((a) => artistCoverKeyFromMembership(membership, a.id))
    } else {
      const url = `${this.navidrome.url}/rest/getArtists.view?${this.authParams()}`
      const res = await fetch(url)
      if (!res.ok) throw new Error(`Navidrome getArtists failed: ${res.status}`)
      const data = (await res.json()) as any
      const indexes = data?.["subsonic-response"]?.artists?.index
      const mapped = mapNavidromeArtistsWithCoverKeys(
        Array.isArray(indexes) ? indexes : indexes ? [indexes] : [],
        params?.query,
      )
      items = mapped.items
      coverKeys = mapped.coverKeys
    }
    return this.pageBrowseArtists(items, coverKeys, params)
  }

  /**
   * Album-only shelf: never `getUnion` of every held album (catalog mode can be
   * thousands). Artist rows come from per-album membership (bounded concurrency);
   * covers hydrate only for the requested page.
   */
  private async listArtistsForAlbumShelf(
    params?: MetadataListArtistsParams,
  ): Promise<MetadataListArtistsResult> {
    const ids = [...this.albumIdAllowSet(params?.albumIds)]
    const parts = await mapWithConcurrency(ids, ALBUM_UNION_FETCH_CONCURRENCY, (id) =>
      this.albumCache.get(id),
    )
    const membership = unionMembership(parts)
    const items = artistsFromMembership(membership, params?.query)
    const coverKeys = items.map((a) => artistCoverKeyFromMembership(membership, a.id))
    return this.pageBrowseArtists(items, coverKeys, params)
  }

  private async pageBrowseArtists(
    items: MetadataBrowseArtist[],
    coverKeys: (string | undefined)[],
    params?: MetadataListArtistsParams,
  ): Promise<MetadataListArtistsResult> {
    const total = items.length
    const offset = Math.max(0, params?.offset ?? 0)
    const limit = Math.min(
      Math.max(params?.limit ?? LOCAL_BROWSE_PAGE_SIZE, 1),
      LOCAL_BROWSE_PAGE_SIZE,
    )
    const pageItems = items.slice(offset, offset + limit)
    const pageKeys = coverKeys.slice(offset, offset + limit)
    return {
      items: await this.withBrowseCoverDataUris(pageItems, pageKeys),
      total,
    }
  }

  async listAlbums(params?: MetadataListAlbumsParams): Promise<MetadataListAlbumsResult> {
    if (!this.navidrome.username) return { items: [], total: 0 }
    const query = params?.query?.trim()
    const offset = Math.max(0, params?.offset ?? 0)
    const limit = Math.min(
      Math.max(params?.limit ?? LOCAL_BROWSE_PAGE_SIZE, 1),
      LOCAL_BROWSE_PAGE_SIZE,
    )

    if (this.isAlbumOnlyShelf(params?.playlistIds, params?.albumIds)) {
      return this.listAlbumsForAlbumShelf(params, query, offset, limit)
    }

    const membership = await this.membershipFor({
      playlistIds: params?.playlistIds,
      albumIds: params?.albumIds,
    })

    if (membership) {
      let items = albumsFromMembership(membership, query)
      const total = items.length
      items = items.slice(offset, offset + limit)
      const coverKeys = items.map((a) => membership.albums.get(a.id)?.coverArt?.trim() || undefined)
      items = await this.withBrowseCoverDataUris(items, coverKeys)
      return { items, total }
    }

    if (query) {
      const url =
        `${this.navidrome.url}/rest/search3.view?query=${encodeURIComponent(query)}` +
        `&artistCount=0&albumCount=${limit}&songCount=0&${this.authParams()}`
      const res = await fetch(url)
      if (!res.ok) throw new Error(`Navidrome search3 albums failed: ${res.status}`)
      const data = (await res.json()) as any
      const albums = data?.["subsonic-response"]?.searchResult3?.album
      const { items: rawItems, coverKeys } = mapNavidromeAlbumListWithCoverKeys(albums)
      const items = await this.withBrowseCoverDataUris(rawItems, coverKeys)
      return { items, total: items.length }
    }

    const url =
      `${this.navidrome.url}/rest/getAlbumList2.view?type=alphabeticalByName` +
      `&size=${limit}&offset=${offset}&${this.authParams()}`
    const res = await fetch(url)
    if (!res.ok) throw new Error(`Navidrome getAlbumList2 failed: ${res.status}`)
    const data = (await res.json()) as any
    const albums = data?.["subsonic-response"]?.albumList2?.album
    const { items: rawItems, coverKeys } = mapNavidromeAlbumListWithCoverKeys(albums)
    const items = await this.withBrowseCoverDataUris(rawItems, coverKeys)
    return {
      items,
      ...(items.length < limit ? { total: offset + items.length } : {}),
    }
  }

  /**
   * Album-only shelf: fetch membership only for the requested page of album ids
   * (not a union of every held SKU).
   */
  private async listAlbumsForAlbumShelf(
    params: MetadataListAlbumsParams | undefined,
    query: string | undefined,
    offset: number,
    limit: number,
  ): Promise<MetadataListAlbumsResult> {
    const ids = [...this.albumIdAllowSet(params?.albumIds)].sort()
    if (query) {
      const parts = await mapWithConcurrency(ids, ALBUM_UNION_FETCH_CONCURRENCY, (id) =>
        this.albumCache.get(id),
      )
      const membership = unionMembership(parts)
      let items = albumsFromMembership(membership, query)
      const total = items.length
      items = items.slice(offset, offset + limit)
      const coverKeys = items.map((a) => membership.albums.get(a.id)?.coverArt?.trim() || undefined)
      return { items: await this.withBrowseCoverDataUris(items, coverKeys), total }
    }
    const total = ids.length
    const pageIds = ids.slice(offset, offset + limit)
    const parts = await mapWithConcurrency(pageIds, ALBUM_UNION_FETCH_CONCURRENCY, (id) =>
      this.albumCache.get(id),
    )
    const membership = unionMembership(parts)
    const byId = new Map(albumsFromMembership(membership).map((a) => [a.id, a]))
    const items = pageIds
      .map((id) => byId.get(id))
      .filter((a): a is NonNullable<typeof a> => a != null)
    const coverKeys = items.map((a) => membership.albums.get(a.id)?.coverArt?.trim() || undefined)
    return { items: await this.withBrowseCoverDataUris(items, coverKeys), total }
  }

  async getArtist(
    artistId: string,
    playlistIds?: string[],
    albumIds?: string[],
  ): Promise<MetadataGetArtistResult | null> {
    if (!this.navidrome.username || !artistId) return null
    const albumOnly = this.isAlbumOnlyShelf(playlistIds, albumIds)
    const allow = albumOnly ? this.albumIdAllowSet(albumIds) : null
    const membership = albumOnly ? null : await this.membershipFor({ playlistIds, albumIds })
    if (membership && !membership.artists.has(artistId)) return null

    const url = `${this.navidrome.url}/rest/getArtist.view?id=${encodeURIComponent(artistId)}&${this.authParams()}`
    const res = await fetch(url)
    if (!res.ok) return null
    const data = (await res.json()) as any
    const artist = data?.["subsonic-response"]?.artist as
      | (NavidromeArtist & { album?: NavidromeAlbum | NavidromeAlbum[] })
      | undefined
    if (!artist?.id) return null
    const albumRaw = artist.album
    const albumList = Array.isArray(albumRaw) ? albumRaw : albumRaw ? [albumRaw] : []
    let { items: albums, coverKeys: albumCoverKeys } = mapNavidromeAlbumListWithCoverKeys(albumList)
    if (membership || allow) {
      const filtered: MetadataBrowseAlbum[] = []
      const filteredKeys: (string | undefined)[] = []
      for (let i = 0; i < albums.length; i++) {
        const id = albums[i]!.id
        if (membership && !membership.albums.has(id)) continue
        if (allow && !allow.has(id)) continue
        filtered.push(albums[i]!)
        filteredKeys.push(albumCoverKeys[i])
      }
      albums = filtered
      albumCoverKeys = filteredKeys
    }
    if (allow && albums.length === 0) return null
    albums = await this.withBrowseCoverDataUris(albums, albumCoverKeys)
    const artistCoverKey =
      artist.coverArt?.trim() ||
      (membership ? artistCoverKeyFromMembership(membership, artistId) : undefined) ||
      albumCoverKeys[0]
    return {
      artist: {
        id: String(artist.id),
        title: String(artist.name ?? artist.id).trim() || String(artist.id),
        albumCount:
          membership || allow
            ? albums.length
            : typeof artist.albumCount === "number"
              ? artist.albumCount
              : albums.length,
        images: await this.resolveBrowseCoverImages(artistCoverKey),
      },
      albums,
    }
  }

  async getAlbum(
    albumId: string,
    playlistIds?: string[],
    albumIds?: string[],
  ): Promise<MetadataGetAlbumResult | null> {
    if (!this.navidrome.username || !albumId) return null

    let membership: PlaylistMembership | null = null
    if (this.isAlbumOnlyShelf(playlistIds, albumIds)) {
      if (!this.albumIdAllowSet(albumIds).has(albumId.trim())) return null
    } else {
      membership = await this.membershipFor({ playlistIds, albumIds })
      if (membership && !membership.albums.has(albumId)) return null
    }

    const url = `${this.navidrome.url}/rest/getAlbum.view?id=${encodeURIComponent(albumId)}&${this.authParams()}`
    const res = await fetch(url)
    if (!res.ok) return null
    const data = (await res.json()) as any
    const album = data?.["subsonic-response"]?.album as
      | (NavidromeAlbum & { song?: NavidromeSong | NavidromeSong[] })
      | undefined
    if (!album?.id) return null
    const mappedAlbum = mapNavidromeBrowseAlbum(album)
    if (!mappedAlbum) return null
    mappedAlbum.images = await this.resolveBrowseCoverImages(album.coverArt)
    const songRaw = album.song
    const songs = Array.isArray(songRaw) ? songRaw : songRaw ? [songRaw] : []
    const filtered = songs.filter((song) => {
      const id = String(song.id ?? "")
      return !membership || membership.trackIds.has(id)
    })
    const albumImages = mappedAlbum.images ?? []
    const tracks = await mapWithConcurrency(filtered, MAP_SONG_CONCURRENCY, (song) =>
      this.mapSong(song, { albumImages }),
    )
    mappedAlbum.trackCount = tracks.length
    return { album: mappedAlbum, tracks }
  }

  async load(trackId: string): Promise<void> {
    await this.playback.load(trackId, this.streamUrl(trackId), this.navidrome.url)
  }

  async play(): Promise<void> {
    await this.playback.play()
  }

  async pause(): Promise<void> {
    await this.playback.pause()
  }

  async seekTo(ms: number): Promise<void> {
    await this.playback.seekTo(ms)
  }

  async setVolume(percent: number): Promise<void> {
    await this.playback.setVolume(percent)
  }

  async getState(): Promise<DriverState> {
    return this.playback.getState()
  }

  onEnded(cb: (trackId: string, reason?: string) => void): void {
    this.playback.onEnded(cb)
  }

  onStateChange(cb: (state: DriverState) => void): void {
    this.playback.onStateChange(cb)
  }
}
