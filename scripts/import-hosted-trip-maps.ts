/**
 * One-time import of `apps/game-studio/maps/*.json` into Postgres `trip_map`
 * (ADR 0263). Run after the 0015 migration:
 *
 *   DATABASE_URL=… UPDATED_BY=<admin-user-id> npx tsx scripts/import-hosted-trip-maps.ts
 *
 * Re-running upserts by id. Rooms still load maps by pasting JSON.
 */
import fs from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { db, tripMap } from "@repo/db"
import { parseTripMap, siteIdSchema } from "@repo/road-trip-map"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const mapsDir = path.resolve(__dirname, "../apps/game-studio/maps")

async function main() {
  const updatedBy = process.env.UPDATED_BY?.trim()
  if (!updatedBy) {
    console.error("Set UPDATED_BY to a platform admin user id.")
    process.exit(1)
  }
  if (!process.env.DATABASE_URL) {
    console.error("DATABASE_URL is required.")
    process.exit(1)
  }

  const entries = await fs.readdir(mapsDir)
  const files = entries.filter((f) => f.endsWith(".json")).sort()
  if (files.length === 0) {
    console.log(`No JSON maps in ${mapsDir}`)
    return
  }

  let ok = 0
  let failed = 0
  for (const file of files) {
    const idFromFile = file.slice(0, -5)
    const text = await fs.readFile(path.join(mapsDir, file), "utf8")
    const idParsed = siteIdSchema.safeParse(idFromFile)
    if (!idParsed.success) {
      console.error(`fail ${idFromFile}: invalid map id`)
      failed++
      continue
    }
    const parsed = parseTripMap(text)
    if (!parsed.ok) {
      console.error(`fail ${idFromFile}: validation failed`)
      console.error(JSON.stringify(parsed.issues, null, 2))
      failed++
      continue
    }
    if (parsed.map.id !== idParsed.data) {
      console.error(
        `fail ${idFromFile}: document id "${parsed.map.id}" does not match filename`,
      )
      failed++
      continue
    }

    const now = new Date()
    await db
      .insert(tripMap)
      .values({
        id: idParsed.data,
        document: parsed.map,
        hash: parsed.hash,
        updatedBy,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: tripMap.id,
        set: {
          document: parsed.map,
          hash: parsed.hash,
          updatedBy,
          updatedAt: now,
        },
      })

    console.log(`ok  ${idParsed.data}  hash=${parsed.hash}`)
    ok++
  }
  console.log(`Imported ${ok} map(s); ${failed} failed.`)
  if (failed > 0) process.exit(1)
}

void main()
