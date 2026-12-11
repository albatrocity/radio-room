import initSqlJs, { type Database, type SqlJsStatic } from "sql.js"
import type { SqliteExecutor, SqliteStatement } from "@repo/navidrome-db"
import wasmUrl from "sql.js/dist/sql-wasm.wasm?url"

let sqlPromise: Promise<SqlJsStatic> | null = null

function loadSqlJs(): Promise<SqlJsStatic> {
  sqlPromise ??= initSqlJs({ locateFile: () => wasmUrl })
  return sqlPromise
}

/**
 * Wrap a sql.js Database as the shared SqliteExecutor (ADR 0264).
 * Callers must not use the Database after `close()`.
 */
export function wrapSqlJsDatabase(db: Database): SqliteExecutor {
  return {
    prepare(sql: string): SqliteStatement {
      const stmt = db.prepare(sql)
      return {
        get: (...params: unknown[]) => {
          stmt.bind(params as (string | number | null | Uint8Array)[])
          const row = stmt.step() ? (stmt.getAsObject() as Record<string, unknown>) : undefined
          stmt.reset()
          return row
        },
        all: (...params: unknown[]) => {
          stmt.bind(params as (string | number | null | Uint8Array)[])
          const rows: Record<string, unknown>[] = []
          while (stmt.step()) {
            rows.push(stmt.getAsObject() as Record<string, unknown>)
          }
          stmt.reset()
          return rows
        },
      }
    },
    close: () => {
      db.close()
    },
  }
}

/** Open a Navidrome snapshot from raw SQLite bytes in the browser. */
export async function openSqlJsDatabase(bytes: Uint8Array): Promise<Database> {
  const SQL = await loadSqlJs()
  return new SQL.Database(bytes)
}
