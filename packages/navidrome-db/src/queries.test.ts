import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { afterEach, describe, expect, it } from "vitest"
import { openNavidromeLibraryFile } from "./node"

let dir: string | null = null

afterEach(() => {
  if (dir) {
    rmSync(dir, { recursive: true, force: true })
    dir = null
  }
})

function makeFixture(): string {
  dir = mkdtempSync(join(tmpdir(), "navidrome-db-"))
  const dbPath = join(dir, "navidrome.db")
  const db = new DatabaseSync(dbPath)
  db.exec(`
    CREATE TABLE album (
      id varchar(255) PRIMARY KEY,
      name varchar(255) NOT NULL DEFAULT '',
      album_artist varchar(255) NOT NULL DEFAULT '',
      max_year integer DEFAULT 0,
      max_original_year integer DEFAULT 0,
      song_count integer DEFAULT 0,
      genre varchar(255) DEFAULT '',
      tags varchar(255) DEFAULT '{}',
      missing boolean DEFAULT false,
      search_normalized varchar(255) DEFAULT ''
    );
    CREATE TABLE annotation (
      item_type varchar(255),
      item_id varchar(255),
      rating integer
    );
  `)
  db.prepare(
    `INSERT INTO album
      (id, name, album_artist, max_year, max_original_year, song_count, genre, tags, missing, search_normalized)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    "a1",
    "Abbey Road",
    "The Beatles",
    1969,
    1969,
    17,
    "Rock",
    "{}",
    0,
    "abbey road the beatles",
  )
  db.prepare(`INSERT INTO annotation (item_type, item_id, rating) VALUES ('album', 'a1', 5)`).run()
  db.close()
  return dbPath
}

describe("NavidromeLibraryQueries via node adapter", () => {
  it("counts, gets, searches, and lists albums", () => {
    const path = makeFixture()
    const lib = openNavidromeLibraryFile(path)
    expect(lib.albumCount()).toBe(1)
    expect(lib.getAlbum("a1")).toMatchObject({
      id: "a1",
      name: "Abbey Road",
      artist: "The Beatles",
      year: 1969,
      songCount: 17,
      userRating: 5,
    })
    expect(lib.searchAlbums("abbey").map((a) => a.id)).toEqual(["a1"])
    expect(lib.listAlbums()).toEqual([
      expect.objectContaining({ id: "a1", name: "Abbey Road", userRating: 5 }),
    ])
    lib.close()
  })

  it("rejects a non-Navidrome database", () => {
    dir = mkdtempSync(join(tmpdir(), "navidrome-db-"))
    const dbPath = join(dir, "empty.db")
    const db = new DatabaseSync(dbPath)
    db.exec("CREATE TABLE other (id text)")
    db.close()
    expect(() => openNavidromeLibraryFile(dbPath)).toThrow(/album\.id/)
  })
})
