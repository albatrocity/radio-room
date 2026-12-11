import { asc, eq, sql } from "drizzle-orm"
import { db, tripMap } from "@repo/db"
import { parseTripMap, siteIdSchema, type TripMap } from "@repo/road-trip-map"

export type TripMapRow = {
  id: string
  document: TripMap
  hash: string
  updatedBy: string
  createdAt: Date
  updatedAt: Date
}

export type TripMapListItem = {
  id: string
  title: string
  hash: string
  updatedAt: Date
  updatedBy: string
}

export class TripMapInUseError extends Error {
  constructor(message = "This map is attached to a show segment and cannot be deleted.") {
    super(message)
    this.name = "TripMapInUseError"
  }
}

function isForeignKeyViolation(error: unknown): boolean {
  if (!error || typeof error !== "object") return false
  const code = (error as { code?: string }).code
  if (code === "23503") return true
  const cause = (error as { cause?: unknown }).cause
  return isForeignKeyViolation(cause)
}

export class TripMapValidationError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly issues?: unknown,
  ) {
    super(message)
    this.name = "TripMapValidationError"
  }
}

export function assertTripMapId(id: string): string {
  const parsed = siteIdSchema.safeParse(id)
  if (!parsed.success) {
    throw new TripMapValidationError(400, "Map ids are lowercase letters, digits, and dashes.")
  }
  return parsed.data
}

export async function listTripMaps(): Promise<TripMapListItem[]> {
  const rows = await db
    .select({
      id: tripMap.id,
      title: sql<string>`coalesce(${tripMap.document}->>'title', ${tripMap.id})`,
      hash: tripMap.hash,
      updatedAt: tripMap.updatedAt,
      updatedBy: tripMap.updatedBy,
    })
    .from(tripMap)
    .orderBy(asc(tripMap.id))
  return rows
}

export async function getTripMap(id: string): Promise<TripMapRow | null> {
  const mapId = assertTripMapId(id)
  const [row] = await db.select().from(tripMap).where(eq(tripMap.id, mapId)).limit(1)
  if (!row) return null
  return {
    id: row.id,
    document: row.document as TripMap,
    hash: row.hash,
    updatedBy: row.updatedBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

/**
 * Upsert a studio map copy. The body must pass `parseTripMap` with no error-severity
 * issues. The path id must match `document.id` when the document carries one.
 */
export async function putTripMap(
  id: string,
  body: string | unknown,
  updatedBy: string,
): Promise<TripMapRow> {
  const mapId = assertTripMapId(id)
  const parsed = parseTripMap(body)
  if (!parsed.ok) {
    throw new TripMapValidationError(400, "Trip map failed validation.", parsed.issues)
  }
  if (parsed.map.id !== mapId) {
    throw new TripMapValidationError(
      400,
      `Map id in the document ("${parsed.map.id}") must match the URL id ("${mapId}").`,
    )
  }

  const now = new Date()
  const [row] = await db
    .insert(tripMap)
    .values({
      id: mapId,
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
    .returning()

  if (!row) throw new Error("Failed to save trip map")
  return {
    id: row.id,
    document: row.document as TripMap,
    hash: row.hash,
    updatedBy: row.updatedBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

export async function deleteTripMap(id: string): Promise<boolean> {
  const mapId = assertTripMapId(id)
  try {
    const deleted = await db.delete(tripMap).where(eq(tripMap.id, mapId)).returning({ id: tripMap.id })
    return deleted.length > 0
  } catch (error) {
    if (isForeignKeyViolation(error)) {
      throw new TripMapInUseError()
    }
    throw error
  }
}
