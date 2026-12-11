/**
 * Minimal types for Node's experimental `node:sqlite` (ADR 0230).
 * Installed `@types/node` may omit `DatabaseSync`.
 */
declare module "node:sqlite" {
  export type DatabaseSyncOptions = {
    readOnly?: boolean
  }

  export class DatabaseSync {
    constructor(path: string, options?: DatabaseSyncOptions)
    exec(sql: string): void
    prepare(sql: string): {
      get: (...params: unknown[]) => unknown
      all: (...params: unknown[]) => unknown[]
      run: (...params: unknown[]) => unknown
    }
    close(): void
  }
}
