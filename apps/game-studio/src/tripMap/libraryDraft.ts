import {
  TRIP_CHARACTERS_MAX,
  type LibraryCharacter,
  type LibrarySite,
  type TripMapInput,
} from "@repo/road-trip-map"
import { addCharacter, updateCharacter } from "./branchesDraft"
import { addSiteCopy, type InsertPlacement } from "./tripMapDraft"

/**
 * Copying library entries into a draft (ADR 0296). Every copy gets a new id:
 * generated ids like `character-7` name different people in different maps.
 */

export function isSameName(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase()
}

export function addCharacterFromLibrary(
  draft: TripMapInput,
  entry: LibraryCharacter,
): { draft: TripMapInput; characterId: string } {
  return addCharacter(draft, { ...entry })
}

export type AddedLibrarySite = {
  draft: TripMapInput
  siteId: string
  /** Names of the people added with it. */
  added: string[]
  /** Names left out because the map is at its character limit. */
  skipped: string[]
}

/**
 * Copy a site and its people. Someone already in the draft by name stays as
 * they are, and moves in here only if they have no home.
 */
export function addSiteFromLibrary(
  draft: TripMapInput,
  entry: LibrarySite,
  placement?: InsertPlacement,
): AddedLibrarySite {
  const placed = addSiteCopy(draft, entry.site, placement)
  const { siteId } = placed
  let next = placed.draft
  const added: string[] = []
  const skipped: string[] = []
  for (const { isHome, ...character } of entry.characters) {
    const existing = next.characters?.find((c) => isSameName(c.name, character.name))
    if (existing) {
      if (isHome && !existing.homeSiteId) {
        next = updateCharacter(next, existing.id, { homeSiteId: siteId })
      }
    } else if ((next.characters?.length ?? 0) >= TRIP_CHARACTERS_MAX) {
      skipped.push(character.name)
    } else {
      next = addCharacter(next, { ...character, ...(isHome ? { homeSiteId: siteId } : {}) }).draft
      added.push(character.name)
    }
  }
  return { draft: next, siteId, added, skipped }
}

/** Toast copy: what came along, and what didn't. */
export function describeAddedSite(
  entry: LibrarySite,
  result: Pick<AddedLibrarySite, "added" | "skipped">,
): { title: string; description?: string } {
  const notes: string[] = []
  if (entry.droppedOffers > 0) {
    notes.push(
      entry.droppedOffers === 1
        ? "1 trip-specific offer was left out."
        : `${entry.droppedOffers} trip-specific offers were left out.`,
    )
  }
  if (result.skipped.length > 0) {
    notes.push(
      `Not added, because a map holds ${TRIP_CHARACTERS_MAX} characters: ${result.skipped.join(", ")}.`,
    )
  }
  const people = result.added.length > 0 ? ` with ${result.added.join(", ")}` : ""
  return {
    title: `Added ${entry.site.name}${people}`,
    ...(notes.length > 0 ? { description: notes.join(" ") } : {}),
  }
}
