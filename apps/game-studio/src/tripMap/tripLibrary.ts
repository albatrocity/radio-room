import { libraryFromMap, tripMapSchema, type TripLibrary } from "@repo/road-trip-map"
import { listSavedTripMapInfo, loadSavedTripMap } from "./tripMapFiles"

/**
 * The library is the saved maps themselves (ADR 0296). A curated store would be
 * another source returning the same groups.
 */
export type TripLibraryGroup = TripLibrary & { mapId: string; title: string }

export type TripLibraryResult =
  | {
      ok: true
      /** One per saved map, last changed first. */
      groups: TripLibraryGroup[]
      /** Ids of maps in an older format, or that couldn't be read. */
      skipped: string[]
    }
  | { ok: false }

/** Read every saved map but the one being edited. Lint errors don't matter: only the shape does. */
export async function loadTripLibrary(excludeMapId: string): Promise<TripLibraryResult> {
  const maps = await listSavedTripMapInfo()
  if (!maps) return { ok: false }
  const newestFirst = maps
    .filter((map) => map.id !== excludeMapId)
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
  const loaded = await Promise.all(
    newestFirst.map(async ({ id }) => ({ id, group: readGroup(id, await loadSavedTripMap(id)) })),
  )
  return {
    ok: true,
    groups: loaded.flatMap(({ group }) => (group ? [group] : [])),
    skipped: loaded.flatMap(({ id, group }) => (group ? [] : [id])),
  }
}

function readGroup(mapId: string, json: string | null): TripLibraryGroup | null {
  if (!json) return null
  try {
    const parsed = tripMapSchema.safeParse(JSON.parse(json))
    if (!parsed.success) return null
    return { mapId, title: parsed.data.title, ...libraryFromMap(parsed.data) }
  } catch {
    return null
  }
}
