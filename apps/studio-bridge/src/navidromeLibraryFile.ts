/**
 * Compatibility facade for the shared Navidrome file queries (ADR 0230 / 0264).
 * Prefer `@repo/navidrome-db` / `@repo/navidrome-db/node` for new code.
 */
export {
  NAVIDROME_FILE_LIBRARY_CAP,
  type NavidromeFileAlbum,
} from "@repo/navidrome-db"
export {
  openNavidromeLibraryFile,
  NavidromeLibraryQueries,
} from "@repo/navidrome-db/node"
import { openNavidromeLibraryFile } from "@repo/navidrome-db/node"
import type { NavidromeLibraryQueries as Queries } from "@repo/navidrome-db/node"

/** @deprecated Use `openNavidromeLibraryFile` from `@repo/navidrome-db/node`. */
export const NavidromeLibraryFile = {
  open: openNavidromeLibraryFile,
}

export type NavidromeLibraryFile = Queries
