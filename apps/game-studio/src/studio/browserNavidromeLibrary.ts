import { useSyncExternalStore } from "react"
import {
  NAVIDROME_BROWSER_WARN_BYTES,
  NavidromeLibraryQueries,
  type NavidromeFileAlbum,
  type NavidromeFileSong,
} from "@repo/navidrome-db"
import type { LibraryAlbumRow, PhysicalMediaPick } from "@repo/types"
import { inferPhysicalMediaFormat } from "@repo/plugin-item-shops"
import { openSqlJsDatabase, wrapSqlJsDatabase } from "./sqlJsExecutor"

export type BrowserNavidromeStatus = {
  ok: boolean
  fileName: string | null
  albumCount?: number
  error?: string
  /** True when the chosen file is large enough to strain tab RAM. */
  largeFileWarning?: boolean
}

type State = {
  queries: NavidromeLibraryQueries | null
  status: BrowserNavidromeStatus
}

let state: State = {
  queries: null,
  status: { ok: false, fileName: null },
}
let version = 0
const listeners = new Set<() => void>()

function notify(): void {
  version++
  for (const listener of listeners) listener()
}

function setState(next: State): void {
  state = next
  notify()
}

export function getBrowserNavidromeStatus(): BrowserNavidromeStatus {
  return state.status
}

export function getBrowserNavidromeQueries(): NavidromeLibraryQueries | null {
  return state.queries
}

export function subscribeBrowserNavidrome(onChange: () => void): () => void {
  listeners.add(onChange)
  return () => listeners.delete(onChange)
}

export function useBrowserNavidromeStatus(): BrowserNavidromeStatus {
  return useSyncExternalStore(subscribeBrowserNavidrome, getBrowserNavidromeStatus)
}

export function clearBrowserNavidromeLibrary(): void {
  state.queries?.close()
  setState({
    queries: null,
    status: { ok: false, fileName: null },
  })
}

/**
 * Load a checkpointed `navidrome.db` into sql.js for this tab (ADR 0264).
 * Replaces any previous library. Does not upload bytes.
 */
export async function loadBrowserNavidromeFile(file: File): Promise<BrowserNavidromeStatus> {
  const largeFileWarning = file.size >= NAVIDROME_BROWSER_WARN_BYTES
  state.queries?.close()
  setState({
    queries: null,
    status: {
      ok: false,
      fileName: file.name,
      largeFileWarning,
      error: "Opening database…",
    },
  })

  try {
    const buffer = await file.arrayBuffer()
    const db = await openSqlJsDatabase(new Uint8Array(buffer))
    const queries = NavidromeLibraryQueries.fromExecutor(wrapSqlJsDatabase(db))
    const albumCount = queries.albumCount()
    const status: BrowserNavidromeStatus = {
      ok: true,
      fileName: file.name,
      albumCount,
      ...(largeFileWarning ? { largeFileWarning: true } : {}),
    }
    setState({ queries, status })
    return status
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Could not open that database. Copy navidrome.db after a checkpoint."
    const status: BrowserNavidromeStatus = {
      ok: false,
      fileName: file.name,
      error: message,
      ...(largeFileWarning ? { largeFileWarning: true } : {}),
    }
    setState({ queries: null, status })
    return status
  }
}

export function searchBrowserNavidromeAlbums(query: string): NavidromeFileAlbum[] {
  return state.queries?.searchAlbums(query) ?? []
}

export function searchBrowserNavidromeSongs(query: string): NavidromeFileSong[] {
  return state.queries?.searchSongs(query) ?? []
}

export function listBrowserNavidromeAlbums(): LibraryAlbumRow[] {
  return state.queries?.listAlbums() ?? []
}

/** Shape a file-mode album as a PhysicalMediaPick (no cover; same as studio-bridge). */
export function browserAlbumToPick(album: NavidromeFileAlbum): PhysicalMediaPick {
  const pick: PhysicalMediaPick = {
    source: "local",
    id: album.id,
    title: album.name,
    artist: album.artist,
    ...(album.year ? { year: album.year } : {}),
    trackCount: Math.max(1, album.songCount),
  }
  return {
    ...pick,
    format: inferPhysicalMediaFormat(pick.year, pick.trackCount, pick.id).token,
  }
}

export function fetchBrowserNavidromePick(id: string): PhysicalMediaPick | null {
  const album = state.queries?.getAlbum(id)
  return album ? browserAlbumToPick(album) : null
}
