import type { LibraryAlbumRow } from "@repo/types"
import { rankAlbumsByRelevance } from "@repo/utils"
import { escapeLike, mapRow } from "./mapRow"
import {
  NAVIDROME_FILE_LIBRARY_CAP,
  NAVIDROME_FILE_SEARCH_LIMIT,
  type AlbumColumns,
  type NavidromeFileAlbum,
  type NavidromeFileSong,
  type SqliteExecutor,
} from "./types"

/**
 * Read-only album queries against an open Navidrome SQLite snapshot (ADR 0230 / 0264).
 * Album search touches `album` and `annotation`. Song search for track picks
 * also reads `media_file` when that table is present (ADR 0274).
 */
export class NavidromeLibraryQueries {
  private constructor(
    private readonly db: SqliteExecutor,
    private readonly columns: AlbumColumns,
  ) {}

  /** Inspect columns and return queries, or throw if the DB is not a Navidrome library. */
  static fromExecutor(db: SqliteExecutor): NavidromeLibraryQueries {
    const columns = inspectAlbumColumns(db)
    if (!columns) {
      db.close()
      throw new Error("Database is missing album.id (not a Navidrome library?)")
    }
    return new NavidromeLibraryQueries(db, columns)
  }

  close(): void {
    this.db.close()
  }

  albumCount(): number {
    const sql = this.columns.hasMissing
      ? "SELECT COUNT(*) AS n FROM album WHERE NOT missing"
      : "SELECT COUNT(*) AS n FROM album"
    const row = this.db.prepare(sql).get()
    return Number(row?.n ?? 0)
  }

  getAlbum(id: string): NavidromeFileAlbum | null {
    const trimmed = id.trim()
    if (!trimmed) return null
    const sql = `${this.selectSql()} WHERE album.id = ?${this.missingClause(" AND")} LIMIT 1`
    const row = this.db.prepare(sql).get(trimmed)
    return row ? mapRow(row) : null
  }

  searchAlbums(query: string): NavidromeFileAlbum[] {
    const trimmed = query.trim()
    if (!trimmed) return []
    const like = `%${escapeLike(trimmed)}%`
    const parts = ["album.name LIKE ? ESCAPE '\\'"]
    const params: unknown[] = [like]
    if (this.columns.hasAlbumArtist) {
      parts.push("album.album_artist LIKE ? ESCAPE '\\'")
      params.push(like)
    }
    if (this.columns.hasSearchNormalized) {
      parts.push("album.search_normalized LIKE ? ESCAPE '\\'")
      params.push(like)
    }
    const sql = `${this.selectSql()} WHERE (${parts.join(" OR ")})${this.missingClause(" AND")} LIMIT 200`
    const rows = this.db.prepare(sql).all(...params)
    const mapped = rows.map(mapRow).filter((a): a is NavidromeFileAlbum => a != null)
    const ranked = rankAlbumsByRelevance(
      trimmed,
      mapped.map((a) => ({ album: a, title: a.name, artist: a.artist, source: "local" })),
    )
    return ranked.slice(0, NAVIDROME_FILE_SEARCH_LIMIT).map((hit) => hit.album)
  }

  /** Title/artist search against `media_file`. Empty when that table is missing. */
  searchSongs(query: string): NavidromeFileSong[] {
    const trimmed = query.trim()
    if (!trimmed) return []
    let columns: Set<string>
    try {
      columns = new Set(
        this.db
          .prepare("PRAGMA table_info(media_file)")
          .all()
          .map((c) => String(c.name ?? "")),
      )
    } catch {
      return []
    }
    if (!columns.has("id") || !columns.has("title")) return []
    const like = `%${escapeLike(trimmed)}%`
    const artistCol = columns.has("artist") ? "artist" : "''"
    const missing = columns.has("missing") ? " AND NOT missing" : ""
    const sql = `SELECT id, title, ${artistCol} AS artist FROM media_file
      WHERE (title LIKE ? ESCAPE '\\' OR ${artistCol} LIKE ? ESCAPE '\\')${missing}
      LIMIT ?`
    try {
      return this.db
        .prepare(sql)
        .all(like, like, NAVIDROME_FILE_SEARCH_LIMIT)
        .flatMap((row) => {
          const id = String(row.id ?? "").trim()
          const title = String(row.title ?? "").trim()
          if (!id || !title) return []
          return [{ id, title, artist: String(row.artist ?? "").trim() || "Unknown artist" }]
        })
    } catch {
      return []
    }
  }

  listAlbums(cap: number = NAVIDROME_FILE_LIBRARY_CAP): LibraryAlbumRow[] {
    const limit = Math.max(0, Math.min(cap, NAVIDROME_FILE_LIBRARY_CAP))
    const sql = `${this.selectSql()}${this.missingClause(" WHERE")} ORDER BY album.name COLLATE NOCASE ASC LIMIT ?`
    const rows = this.db.prepare(sql).all(limit)
    const out: LibraryAlbumRow[] = []
    for (const row of rows) {
      const album = mapRow(row)
      if (!album) continue
      out.push({
        id: album.id,
        name: album.name,
        ...(album.artist ? { artist: album.artist } : {}),
        ...(album.year ? { year: album.year } : {}),
        ...(album.songCount ? { songCount: album.songCount } : {}),
        ...(album.userRating ? { userRating: album.userRating } : {}),
        ...(album.genres?.length ? { genres: album.genres } : {}),
      })
    }
    return out
  }

  private selectSql(): string {
    const cols = [
      "album.id AS id",
      "album.name AS name",
      this.columns.hasAlbumArtist ? "album.album_artist AS album_artist" : "'' AS album_artist",
      this.columns.hasSongCount ? "album.song_count AS song_count" : "0 AS song_count",
      this.columns.hasGenre ? "album.genre AS genre" : "'' AS genre",
      this.columns.hasTags ? "album.tags AS tags" : "'{}' AS tags",
      this.columns.hasMaxOriginalYear
        ? "album.max_original_year AS max_original_year"
        : "0 AS max_original_year",
      this.columns.hasMaxYear
        ? "album.max_year AS max_year"
        : this.columns.hasYear
          ? "album.year AS max_year"
          : "0 AS max_year",
      `(SELECT MAX(a.rating) FROM annotation a
          WHERE a.item_type = 'album' AND a.item_id = album.id AND a.rating > 0)
         AS user_rating`,
    ]
    return `SELECT ${cols.join(", ")} FROM album`
  }

  private missingClause(prefix: " WHERE" | " AND"): string {
    return this.columns.hasMissing ? `${prefix} NOT album.missing` : ""
  }
}

export function inspectAlbumColumns(db: SqliteExecutor): AlbumColumns | null {
  let info: Record<string, unknown>[]
  try {
    info = db.prepare("PRAGMA table_info(album)").all()
  } catch {
    return null
  }
  const names = new Set(info.map((c) => String(c.name ?? "")))
  if (!names.has("id") || !names.has("name")) return null
  return {
    hasMissing: names.has("missing"),
    hasMaxYear: names.has("max_year"),
    hasMaxOriginalYear: names.has("max_original_year"),
    hasYear: names.has("year"),
    hasSearchNormalized: names.has("search_normalized"),
    hasTags: names.has("tags"),
    hasGenre: names.has("genre"),
    hasAlbumArtist: names.has("album_artist"),
    hasSongCount: names.has("song_count"),
  }
}
