import { existsSync } from "node:fs"
import { DatabaseSync } from "node:sqlite"
import { NavidromeLibraryQueries } from "./queries"
import type { SqliteExecutor, SqliteStatement } from "./types"

export { NavidromeLibraryQueries }

/**
 * Wrap Node's `DatabaseSync` so shared queries can run against a filesystem
 * `navidrome.db` (studio-bridge, ADR 0230).
 */
export function wrapNodeSqlite(db: DatabaseSync): SqliteExecutor {
  return {
    prepare(sql: string): SqliteStatement {
      const stmt = db.prepare(sql)
      return {
        get: (...params: unknown[]) =>
          stmt.get(...(params as never[])) as Record<string, unknown> | undefined,
        all: (...params: unknown[]) =>
          stmt.all(...(params as never[])) as Record<string, unknown>[],
      }
    },
    close: () => db.close(),
  }
}

/** Open a read-only Navidrome library file and return shared queries. */
export function openNavidromeLibraryFile(path: string): NavidromeLibraryQueries {
  const trimmed = path.trim()
  if (!trimmed) throw new Error("Database path is empty")
  if (!existsSync(trimmed)) throw new Error(`Database not found: ${trimmed}`)

  let db: DatabaseSync
  try {
    db = new DatabaseSync(trimmed, { readOnly: true })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new Error(
      `Could not open Navidrome database (${message}). Copy navidrome.db with its -wal/-shm, or copy after a checkpoint.`,
    )
  }

  try {
    return NavidromeLibraryQueries.fromExecutor(wrapNodeSqlite(db))
  } catch (error) {
    try {
      db.close()
    } catch {
      /* already closed or unusable */
    }
    throw error
  }
}
