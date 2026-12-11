import { normalizeRecordGenres } from "@repo/types"
import type { NavidromeFileAlbum } from "./types"

export function mapRow(row: Record<string, unknown>): NavidromeFileAlbum | null {
  const id = String(row.id ?? "").trim()
  if (!id) return null
  const name = String(row.name ?? id).trim() || id
  const artist = String(row.album_artist ?? "").trim() || "Unknown artist"
  const maxOriginal = Number(row.max_original_year ?? 0)
  const maxYear = Number(row.max_year ?? 0)
  const year = maxOriginal > 0 ? maxOriginal : maxYear > 0 ? maxYear : undefined
  const songCount = Math.max(0, Number(row.song_count ?? 0))
  const rating = Number(row.user_rating ?? 0)
  const genres = genresFromRow(row)
  return {
    id,
    name,
    artist,
    ...(year ? { year } : {}),
    songCount,
    ...(rating > 0 ? { userRating: rating } : {}),
    ...(genres.length > 0 ? { genres } : {}),
  }
}

function genresFromRow(row: Record<string, unknown>): string[] {
  const values: unknown[] = []
  const genre = String(row.genre ?? "").trim()
  if (genre) values.push(genre)
  const tagsRaw = row.tags
  if (typeof tagsRaw === "string" && tagsRaw.trim()) {
    try {
      const tags = JSON.parse(tagsRaw) as Record<string, { value?: string }[] | undefined>
      for (const entry of tags.genre ?? []) {
        if (entry?.value) values.push(entry.value)
      }
    } catch {
      /* ignore malformed tags JSON */
    }
  }
  return normalizeRecordGenres(values)
}

export function escapeLike(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_")
}
