export const NAVIDROME_FILE_LIBRARY_CAP = 2000
export const NAVIDROME_FILE_SEARCH_LIMIT = 10

/** Soft UI warning threshold for loading a full DB into tab RAM (ADR 0264). */
export const NAVIDROME_BROWSER_WARN_BYTES = 150 * 1024 * 1024

export type NavidromeFileAlbum = {
  id: string
  name: string
  artist: string
  year?: number
  songCount: number
  userRating?: number
  genres?: string[]
}

/** A playable song from `media_file`, for Game Studio track picks (ADR 0274). */
export type NavidromeFileSong = {
  id: string
  title: string
  artist: string
}

export type AlbumColumns = {
  hasMissing: boolean
  hasMaxYear: boolean
  hasMaxOriginalYear: boolean
  hasYear: boolean
  hasSearchNormalized: boolean
  hasTags: boolean
  hasGenre: boolean
  hasAlbumArtist: boolean
  hasSongCount: boolean
}

export type SqliteStatement = {
  get: (...params: unknown[]) => Record<string, unknown> | undefined
  all: (...params: unknown[]) => Record<string, unknown>[]
}

export type SqliteExecutor = {
  prepare: (sql: string) => SqliteStatement
  close: () => void
}
