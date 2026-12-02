import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { afterEach, describe, expect, it } from "vitest"
import {
  getRecordLibrarySourceStatus,
  resetRecordLibrarySourceForTests,
  resolveLiveNavidrome,
  setRecordLibrarySource,
} from "./recordLibrarySource.js"
import { listLibraryAlbums, searchRecords } from "./recordPicks.js"

const ALBUM_ID = "2QImfOd6DtUtk6rQb7v3l4"
const dirs: string[] = []

afterEach(() => {
  resetRecordLibrarySourceForTests()
  while (dirs.length) {
    const dir = dirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

function makeDb(): { configPath: string; dbPath: string } {
  const dir = mkdtempSync(join(tmpdir(), "record-lib-src-"))
  dirs.push(dir)
  const dbPath = join(dir, "navidrome.db")
  const db = new DatabaseSync(dbPath)
  db.exec(`
    CREATE TABLE album (
      id varchar(255) NOT NULL PRIMARY KEY,
      name varchar(255) NOT NULL DEFAULT '',
      album_artist varchar(255) NOT NULL DEFAULT '',
      max_year INTEGER NOT NULL DEFAULT 0,
      max_original_year INT NOT NULL DEFAULT 0,
      song_count INTEGER NOT NULL DEFAULT 0,
      genre varchar(255) NOT NULL DEFAULT '',
      tags jsonb NOT NULL DEFAULT '{}',
      missing boolean NOT NULL DEFAULT false,
      search_normalized TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE annotation (
      user_id varchar(255) NOT NULL,
      item_id varchar(255) NOT NULL DEFAULT '',
      item_type varchar(255) NOT NULL,
      rating INTEGER DEFAULT 0
    );
  `)
  db.prepare(
    `INSERT INTO album
      (id, name, album_artist, max_year, max_original_year, song_count, genre, tags, missing, search_normalized)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(ALBUM_ID, "Playing It Safe", "Fullbloods", 2024, 0, 2, "", "{}", 0, "playing it safe")
  db.close()
  return { configPath: join(dir, "studio-library.json"), dbPath }
}

describe("recordLibrarySource", () => {
  it("defaults to live and remembers a file path across mode switches", () => {
    const { configPath, dbPath } = makeDb()
    const fileStatus = setRecordLibrarySource({ mode: "file", path: dbPath }, configPath)
    expect(fileStatus).toMatchObject({ mode: "file", path: dbPath, ok: true, albumCount: 1 })

    const liveStatus = setRecordLibrarySource({ mode: "live" }, configPath)
    expect(liveStatus.mode).toBe("live")
    expect(liveStatus.path).toBe(dbPath)

    const again = setRecordLibrarySource({ mode: "file" }, configPath)
    expect(again).toMatchObject({ mode: "file", path: dbPath, ok: true, albumCount: 1 })
  })

  it("leaves the previous source in place when a path is bad", () => {
    const { configPath, dbPath } = makeDb()
    setRecordLibrarySource({ mode: "file", path: dbPath }, configPath)
    expect(() =>
      setRecordLibrarySource({ mode: "file", path: join(tmpdir(), "missing-navidrome.db") }, configPath),
    ).toThrow(/not found/i)
    expect(getRecordLibrarySourceStatus(configPath)).toMatchObject({
      mode: "file",
      path: dbPath,
      ok: true,
      albumCount: 1,
    })
  })

  it("routes search and library through the open file", async () => {
    const { configPath, dbPath } = makeDb()
    setRecordLibrarySource({ mode: "file", path: dbPath }, configPath)
    const search = await searchRecords("Playing")
    const local = search.results.filter((r) => r.source === "local")
    expect(local).toHaveLength(1)
    expect(local[0]?.id).toBe(ALBUM_ID)
    expect(local[0]?.coverUrl).toBeUndefined()

    const albums = await listLibraryAlbums()
    expect(albums).toEqual([
      expect.objectContaining({ id: ALBUM_ID, name: "Playing It Safe", artist: "Fullbloods" }),
    ])
  })

  it("persists mode to disk", () => {
    const { configPath, dbPath } = makeDb()
    setRecordLibrarySource({ mode: "file", path: dbPath }, configPath)
    const saved = JSON.parse(readFileSync(configPath, "utf8")) as {
      mode: string
      path: string
      live: unknown
    }
    expect(saved).toEqual({ mode: "file", path: dbPath, live: null })
  })

  it("saves one live login and leaves the password out of the status", () => {
    const { configPath } = makeDb()
    const status = setRecordLibrarySource(
      { mode: "live", live: { url: "http://nd:4533/", user: "dj", password: "secret" } },
      configPath,
    )
    expect(status.connection).toEqual({
      url: "http://nd:4533",
      user: "dj",
      saved: true,
      source: "saved",
    })
    expect(JSON.stringify(status)).not.toContain("secret")
    const saved = JSON.parse(readFileSync(configPath, "utf8")) as {
      live: { url: string; user: string; password: string }
    }
    expect(saved.live).toEqual({ url: "http://nd:4533", user: "dj", password: "secret" })
  })

  it("keeps the saved password when a later save omits it", () => {
    const { configPath } = makeDb()
    setRecordLibrarySource(
      { mode: "live", live: { url: "http://nd:4533", user: "dj", password: "secret" } },
      configPath,
    )
    const status = setRecordLibrarySource(
      { mode: "live", live: { url: "http://other:4533/", user: "other" } },
      configPath,
    )
    expect(status.connection).toMatchObject({
      url: "http://other:4533",
      user: "other",
      saved: true,
      source: "saved",
    })
    const saved = JSON.parse(readFileSync(configPath, "utf8")) as { live: { password: string } }
    expect(saved.live.password).toBe("secret")
  })

  it("requires a password when none is saved", () => {
    const { configPath } = makeDb()
    expect(() =>
      setRecordLibrarySource({ mode: "live", live: { url: "http://nd", user: "dj" } }, configPath),
    ).toThrow(/password/i)
    expect(getRecordLibrarySourceStatus(configPath).connection.saved).toBe(false)
  })

  it("clears the saved login", () => {
    const { configPath } = makeDb()
    setRecordLibrarySource(
      { mode: "live", live: { url: "http://nd:4533", user: "dj", password: "secret" } },
      configPath,
    )
    const status = setRecordLibrarySource({ mode: "live", live: null }, configPath)
    expect(status.connection.saved).toBe(false)
    expect(JSON.stringify(status)).not.toContain("secret")
  })

  it("prefers the saved login over the environment", () => {
    const { configPath } = makeDb()
    const previous = {
      url: process.env.NAVIDROME_URL,
      user: process.env.NAVIDROME_USER,
      password: process.env.NAVIDROME_PASSWORD,
    }
    process.env.NAVIDROME_URL = "http://env"
    process.env.NAVIDROME_USER = "env-user"
    process.env.NAVIDROME_PASSWORD = "env-pw"
    try {
      setRecordLibrarySource(
        { mode: "live", live: { url: "http://saved", user: "s", password: "p" } },
        configPath,
      )
      expect(resolveLiveNavidrome(configPath)?.config).toEqual({
        url: "http://saved",
        user: "s",
        password: "p",
      })
    } finally {
      for (const [key, value] of [
        ["NAVIDROME_URL", previous.url],
        ["NAVIDROME_USER", previous.user],
        ["NAVIDROME_PASSWORD", previous.password],
      ] as const) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
    }
  })
})
