import { db, show, segment, tag, showSegment, segmentTag, showTag, user, roomPlaylistTrack, showSegmentTrack } from "@repo/db"
import { eq, and, or, isNull, ilike, gte, lte, inArray, sql, exists, notExists } from "drizzle-orm"
import type {
  SchedulingAdminUserDTO,
  ShowFilters,
  SegmentFilters,
  CreateShowRequest,
  UpdateShowRequest,
  CreateSegmentRequest,
  UpdateSegmentRequest,
  CreateTagRequest,
  TagType,
  RoomExportPlaylistLinks,
  RoomPlaylistTrackDTO,
  ShowSegmentTrackDTO,
  SetShowSegmentTracksRequest,
  SetShowSegmentTripMapRequest,
} from "@repo/types"
import type { MetadataSourceTrack } from "@repo/types/MetadataSource"
import { getTripMap } from "./TripMapService"

export class SchedulingBadRequestError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "SchedulingBadRequestError"
  }
}

const segmentRelationalWith = {
  segmentTags: { with: { tag: true } },
  assignee: { columns: { id: true, name: true, image: true } },
} as const

function assigneeFields(
  assignedTo: string | null | undefined,
  assigneeRel: { id: string; name: string; image: string | null } | null | undefined,
): { assignedTo: string | null; assignee: SchedulingAdminUserDTO | null } {
  const at = assignedTo ?? null
  if (!at) return { assignedTo: null, assignee: null }
  if (assigneeRel)
    return {
      assignedTo: at,
      assignee: {
        id: assigneeRel.id,
        name: assigneeRel.name,
        image: assigneeRel.image,
      },
    }
  return { assignedTo: at, assignee: { id: at, name: "", image: null } }
}

function mapSegmentRow(row: {
  segmentTags: { tag: typeof tag.$inferSelect }[]
  assignee?: { id: string; name: string; image: string | null } | null
  assignedTo: string | null
}) {
  const { segmentTags, assignee, ...rest } = row
  return {
    ...rest,
    tags: segmentTags.map((st) => st.tag),
    ...assigneeFields(rest.assignedTo ?? null, assignee),
  }
}

// ---------------------------------------------------------------------------
// Shows
// ---------------------------------------------------------------------------

export async function findShows(filters: ShowFilters = {}) {
  const conditions = []

  if (filters.search) {
    conditions.push(ilike(show.title, `%${filters.search}%`))
  }
  if (filters.status) {
    conditions.push(eq(show.status, filters.status))
  }
  if (filters.startDate) {
    conditions.push(gte(show.startTime, new Date(filters.startDate)))
  }
  if (filters.endDate) {
    conditions.push(lte(show.startTime, new Date(filters.endDate)))
  }

  const startAsc = filters.startTimeOrder === "asc"

  const rows = await db.query.show.findMany({
    where: conditions.length > 0 ? and(...conditions) : undefined,
    with: {
      showTags: { with: { tag: true } },
    },
    orderBy: (s, { asc, desc }) => [startAsc ? asc(s.startTime) : desc(s.startTime)],
  })

  return rows.map((row) => ({
    ...row,
    tags: row.showTags.map((st) => st.tag),
  }))
}

function mapRoomPlaylistTrackRow(t: typeof roomPlaylistTrack.$inferSelect): RoomPlaylistTrackDTO {
  return {
    id: t.id,
    position: t.position,
    title: t.title,
    playedAt: t.playedAt ? t.playedAt.toISOString() : null,
    addedAt: t.addedAt ? t.addedAt.toISOString() : null,
    spotifyTrackId: t.spotifyTrackId,
    tidalTrackId: t.tidalTrackId,
    mediaSourceType: t.mediaSourceType,
    mediaSourceTrackId: t.mediaSourceTrackId,
  }
}

function mapShowSegmentTrackRow(t: typeof showSegmentTrack.$inferSelect): ShowSegmentTrackDTO {
  return {
    id: t.id,
    position: t.position,
    title: t.title,
    mediaSourceType: t.mediaSourceType,
    mediaSourceTrackId: t.mediaSourceTrackId,
    spotifyTrackId: t.spotifyTrackId,
    trackPayload: (t.trackPayload as MetadataSourceTrack | null) ?? null,
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
  }
}

export async function findShowById(id: string) {
  const row = await db.query.show.findFirst({
    where: eq(show.id, id),
    with: {
      showSegments: {
        with: {
          segment: { with: segmentRelationalWith },
          tracks: { orderBy: (t, { asc }) => [asc(t.position)] },
        },
        orderBy: (ss, { asc }) => [asc(ss.position)],
      },
      showTags: { with: { tag: true } },
      roomExport: true,
      roomPlaylistTracks: {
        orderBy: (rpt, { asc }) => [asc(rpt.position)],
      },
    },
  })

  if (!row) return null

  const { roomExport: roomExportRow, showSegments, showTags, roomPlaylistTracks, ...rest } = row

  return {
    ...rest,
    tags: showTags.map((st) => st.tag),
    segments: showSegments.map((ss) => ({
      id: ss.id,
      segmentId: ss.segmentId,
      position: ss.position,
      durationOverride: ss.durationOverride ?? null,
      tripMapId: ss.tripMapId ?? null,
      segment: mapSegmentRow(ss.segment),
      tracks: ss.tracks.map(mapShowSegmentTrackRow),
    })),
    roomExport: roomExportRow
      ? {
          id: roomExportRow.id,
          showId: roomExportRow.showId,
          markdown: roomExportRow.markdown,
          status: roomExportRow.status,
          playlistLinks:
            (roomExportRow.playlistLinks as RoomExportPlaylistLinks | null) ?? null,
          createdAt: roomExportRow.createdAt.toISOString(),
          updatedAt: roomExportRow.updatedAt.toISOString(),
        }
      : null,
    roomPlaylistTracks: roomPlaylistTracks.map(mapRoomPlaylistTrackRow),
  }
}

export async function createShow(data: CreateShowRequest, createdBy: string) {
  const initialStatus = data.status ?? "draft"
  if (initialStatus === "published") {
    throw new SchedulingBadRequestError(
      "Cannot create a show as published; use the publish finalize flow.",
    )
  }

  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(show)
      .values({
        title: data.title,
        description: data.description ?? null,
        startTime: new Date(data.startTime),
        endTime: data.endTime ? new Date(data.endTime) : null,
        roomId: data.roomId ?? null,
        status: initialStatus,
        createdBy,
      })
      .returning()

    if (data.tagIds && data.tagIds.length > 0) {
      await tx.insert(showTag).values(data.tagIds.map((tagId) => ({ showId: row.id, tagId })))
    }

    return row
  })
}

/**
 * Keep Postgres `show.room_id` aligned with Redis room attachment.
 * Call when a room's `showId` field changes or on room create with a show.
 */
export async function syncShowRoomPointer(opts: {
  roomId: string
  /** Previous `room.showId` in Redis before the update (omit on create). */
  previousShowId?: string | null
  /** Next show id, or null to detach. `undefined` means no change (skip). */
  nextShowId?: string | null
}) {
  const { roomId, previousShowId, nextShowId } = opts
  if (nextShowId === undefined) return

  const prev = previousShowId ?? null
  const next = nextShowId === "" ? null : nextShowId

  if (prev && prev !== next) {
    await updateShow(prev, { roomId: null })
  }

  if (next) {
    const row = await findShowById(next)
    if (!row || row.status !== "ready") {
      throw new SchedulingBadRequestError("Show must exist and be in ready state to attach to a room")
    }
    await updateShow(next, { roomId })
  }
}

export async function updateShow(id: string, data: UpdateShowRequest) {
  if (data.status === "published") {
    throw new SchedulingBadRequestError(
      "Published status is set only by the publish finalize flow, not manual updates.",
    )
  }

  return db.transaction(async (tx) => {
    const values: Record<string, unknown> = { updatedAt: new Date() }

    if (data.title !== undefined) values.title = data.title
    if (data.description !== undefined) values.description = data.description
    if (data.startTime !== undefined) values.startTime = new Date(data.startTime)
    if (data.endTime !== undefined) values.endTime = data.endTime ? new Date(data.endTime) : null
    if (data.roomId !== undefined) values.roomId = data.roomId
    if (data.status !== undefined) values.status = data.status

    const [row] = await tx.update(show).set(values).where(eq(show.id, id)).returning()
    if (!row) return null

    if (data.tagIds !== undefined) {
      await tx.delete(showTag).where(eq(showTag.showId, id))
      if (data.tagIds.length > 0) {
        await tx.insert(showTag).values(data.tagIds.map((tagId) => ({ showId: id, tagId })))
      }
    }

    return row
  })
}

export async function deleteShow(id: string) {
  const [row] = await db.delete(show).where(eq(show.id, id)).returning()
  return row ?? null
}

/**
 * Replace the ordered set of segment placements for a show.
 *
 * Existing placements are reused (matched to the new order by `segmentId`,
 * FIFO when a segment appears multiple times) so their `show_segment.id`
 * survives. This is essential because attached tracks (`show_segment_track`)
 * and `trip_map_id` (ADR 0266) live on the placement id; deleting and
 * re-inserting placements would silently drop them on every reorder.
 */
export async function reorderShowSegments(showId: string, segmentIds: string[]) {
  return db.transaction(async (tx) => {
    const existing = await tx
      .select({
        id: showSegment.id,
        segmentId: showSegment.segmentId,
        durationOverride: showSegment.durationOverride,
      })
      .from(showSegment)
      .where(eq(showSegment.showId, showId))

    // FIFO pool of reusable placement ids per segment id.
    const reusablePools = new Map<string, string[]>()
    for (const row of existing) {
      const pool = reusablePools.get(row.segmentId) ?? []
      pool.push(row.id)
      reusablePools.set(row.segmentId, pool)
    }

    // Decide, for each target position, whether we reuse an existing placement
    // (preserving its tracks) or create a brand new one.
    const reusedIds: (string | null)[] = segmentIds.map((segmentId) => {
      const pool = reusablePools.get(segmentId)
      return pool?.shift() ?? null
    })

    const keptIds = new Set(reusedIds.filter((id): id is string => id !== null))
    const removedIds = existing.map((r) => r.id).filter((id) => !keptIds.has(id))

    // Remove placements that are no longer present (their tracks cascade away).
    if (removedIds.length > 0) {
      await tx.delete(showSegment).where(inArray(showSegment.id, removedIds))
    }

    if (segmentIds.length === 0) return []

    // Positions have a unique (showId, position) constraint, so shift kept rows
    // out of the target range before assigning final positions to avoid
    // transient collisions.
    const POSITION_OFFSET = 1_000_000
    for (const id of keptIds) {
      await tx
        .update(showSegment)
        .set({ position: sql`${showSegment.position} + ${POSITION_OFFSET}` })
        .where(eq(showSegment.id, id))
    }

    for (let index = 0; index < segmentIds.length; index++) {
      const reusedId = reusedIds[index]
      if (reusedId) {
        await tx
          .update(showSegment)
          .set({ position: index })
          .where(eq(showSegment.id, reusedId))
      } else {
        await tx.insert(showSegment).values({
          showId,
          segmentId: segmentIds[index],
          position: index,
          durationOverride: null,
        })
      }
    }

    const rows = await tx
      .select()
      .from(showSegment)
      .where(eq(showSegment.showId, showId))
      .orderBy(showSegment.position)

    return rows
  })
}

export async function updateShowSegmentDuration(
  showId: string,
  segmentId: string,
  durationOverride: number | null,
) {
  const [row] = await db
    .update(showSegment)
    .set({ durationOverride })
    .where(and(eq(showSegment.showId, showId), eq(showSegment.segmentId, segmentId)))
    .returning()

  return row ?? null
}

/** Distinct show ids that currently include this segment (for snapshot refresh). */
export async function findShowIdsBySegmentId(segmentId: string): Promise<string[]> {
  const rows = await db
    .select({ showId: showSegment.showId })
    .from(showSegment)
    .where(eq(showSegment.segmentId, segmentId))
  return [...new Set(rows.map((r) => r.showId))]
}

// ---------------------------------------------------------------------------
// Show-segment tracks (scheduler curation)
// ---------------------------------------------------------------------------

export async function findShowSegmentTracks(showSegmentId: string): Promise<ShowSegmentTrackDTO[]> {
  const rows = await db.query.showSegmentTrack.findMany({
    where: eq(showSegmentTrack.showSegmentId, showSegmentId),
    orderBy: (t, { asc }) => [asc(t.position)],
  })
  return rows.map(mapShowSegmentTrackRow)
}

export async function setShowSegmentTracks(
  showSegmentId: string,
  data: SetShowSegmentTracksRequest,
): Promise<ShowSegmentTrackDTO[] | null> {
  const placement = await db.query.showSegment.findFirst({
    where: eq(showSegment.id, showSegmentId),
    columns: { id: true },
  })
  if (!placement) return null

  const now = new Date()

  return db.transaction(async (tx) => {
    await tx.delete(showSegmentTrack).where(eq(showSegmentTrack.showSegmentId, showSegmentId))

    if (data.tracks.length === 0) {
      return []
    }

    const rows = await tx
      .insert(showSegmentTrack)
      .values(
        data.tracks.map((entry, index) => {
          const payload = entry.trackPayload
          const title = payload.title?.trim() || "Untitled"
          return {
            showSegmentId,
            position: index,
            title,
            mediaSourceType: "spotify",
            mediaSourceTrackId: payload.id,
            spotifyTrackId: payload.id,
            trackPayload: payload,
            createdAt: now,
            updatedAt: now,
          }
        }),
      )
      .returning()

    return rows.map(mapShowSegmentTrackRow)
  })
}

/**
 * Point a show placement at a hosted Trip Map (ADR 0266). Returns null when
 * the placement is missing; throws SchedulingBadRequestError for an unknown map.
 */
export async function setShowSegmentTripMap(
  showSegmentId: string,
  data: SetShowSegmentTripMapRequest,
): Promise<{ tripMapId: string } | null> {
  const placement = await db.query.showSegment.findFirst({
    where: eq(showSegment.id, showSegmentId),
    columns: { id: true },
  })
  if (!placement) return null

  const map = await getTripMap(data.tripMapId)
  if (!map) {
    throw new SchedulingBadRequestError(`Trip map "${data.tripMapId}" was not found.`)
  }

  const [row] = await db
    .update(showSegment)
    .set({ tripMapId: map.id })
    .where(eq(showSegment.id, showSegmentId))
    .returning({ tripMapId: showSegment.tripMapId })

  if (!row?.tripMapId) return null
  return { tripMapId: row.tripMapId }
}

/** Clear the hosted Trip Map pointer on a show placement (ADR 0266). */
export async function clearShowSegmentTripMap(
  showSegmentId: string,
): Promise<{ cleared: true } | null> {
  const placement = await db.query.showSegment.findFirst({
    where: eq(showSegment.id, showSegmentId),
    columns: { id: true },
  })
  if (!placement) return null

  await db
    .update(showSegment)
    .set({ tripMapId: null })
    .where(eq(showSegment.id, showSegmentId))

  return { cleared: true }
}

// ---------------------------------------------------------------------------
// Segments
// ---------------------------------------------------------------------------

export async function findSegments(filters: SegmentFilters = {}) {
  const conditions = []

  if (filters.search) {
    conditions.push(ilike(segment.title, `%${filters.search}%`))
  }
  if (filters.status) {
    conditions.push(eq(segment.status, filters.status))
  }
  if (filters.isRecurring !== undefined) {
    conditions.push(eq(segment.isRecurring, filters.isRecurring))
  }
  if (filters.tags && filters.tags.length > 0) {
    conditions.push(
      exists(
        db
          .select({ one: sql`1` })
          .from(segmentTag)
          .where(
            and(eq(segmentTag.segmentId, segment.id), inArray(segmentTag.tagId, filters.tags)),
          ),
      ),
    )
  }
  if (filters.scheduled === "scheduled") {
    conditions.push(
      exists(
        db
          .select({ one: sql`1` })
          .from(showSegment)
          .where(eq(showSegment.segmentId, segment.id)),
      ),
    )
  } else if (filters.scheduled === "unscheduled") {
    conditions.push(
      notExists(
        db
          .select({ one: sql`1` })
          .from(showSegment)
          .where(eq(showSegment.segmentId, segment.id)),
      ),
    )
  }

  const rows = await db.query.segment.findMany({
    where: conditions.length > 0 ? and(...conditions) : undefined,
    with: segmentRelationalWith,
    orderBy: (s, { desc }) => [desc(s.createdAt)],
  })

  return rows.map((row) => mapSegmentRow(row))
}

export async function findSegmentById(id: string) {
  const row = await db.query.segment.findFirst({
    where: eq(segment.id, id),
    with: {
      ...segmentRelationalWith,
      showSegments: {
        with: {
          show: { columns: { id: true, title: true, startTime: true, status: true } },
        },
      },
    },
  })

  if (!row) return null

  const { showSegments, ...segmentPart } = row
  return {
    ...mapSegmentRow(segmentPart),
    shows: showSegments.map((ss) => ss.show),
  }
}

export async function createSegment(data: CreateSegmentRequest, createdBy: string) {
  const newId = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(segment)
      .values({
        title: data.title,
        description: data.description ?? null,
        isRecurring: data.isRecurring ?? false,
        duration: data.duration ?? null,
        pluginPreset: data.pluginPreset ?? null,
        privatePluginContent: data.privatePluginContent ?? null,
        gameSessionPreset: data.gameSessionPreset ?? null,
        roomSettingsOverride: data.roomSettingsOverride ?? null,
        role: data.role ?? "standard",
        status: data.status ?? "draft",
        createdBy,
      })
      .returning()

    if (data.tagIds && data.tagIds.length > 0) {
      await tx.insert(segmentTag).values(data.tagIds.map((tagId) => ({ segmentId: row.id, tagId })))
    }

    return row.id
  })

  const created = await findSegmentById(newId)
  if (!created) throw new Error("Segment not found after create")
  return created
}

export async function updateSegment(id: string, data: UpdateSegmentRequest) {
  const updated = await db.transaction(async (tx) => {
    const values: Record<string, unknown> = { updatedAt: new Date() }

    if (data.title !== undefined) values.title = data.title
    if (data.description !== undefined) values.description = data.description
    if (data.isRecurring !== undefined) values.isRecurring = data.isRecurring
    if (data.duration !== undefined) values.duration = data.duration
    if (data.pluginPreset !== undefined) values.pluginPreset = data.pluginPreset
    if (data.privatePluginContent !== undefined)
      values.privatePluginContent = data.privatePluginContent
    if (data.gameSessionPreset !== undefined) values.gameSessionPreset = data.gameSessionPreset
    if (data.roomSettingsOverride !== undefined) values.roomSettingsOverride = data.roomSettingsOverride
    if (data.role !== undefined) values.role = data.role
    if (data.status !== undefined) values.status = data.status

    if (data.assignedTo !== undefined) {
      if (data.assignedTo === null) {
        values.assignedTo = null
      } else {
        const adminUser = await tx.query.user.findFirst({
          where: and(
            eq(user.id, data.assignedTo),
            eq(user.role, "admin"),
            or(isNull(user.banned), eq(user.banned, false)),
          ),
          columns: { id: true },
        })
        if (!adminUser) {
          throw new SchedulingBadRequestError("assignedTo must be an active admin user id")
        }
        values.assignedTo = data.assignedTo
      }
    }

    const [row] = await tx.update(segment).set(values).where(eq(segment.id, id)).returning()
    if (!row) return null

    if (data.tagIds !== undefined) {
      await tx.delete(segmentTag).where(eq(segmentTag.segmentId, id))
      if (data.tagIds.length > 0) {
        await tx.insert(segmentTag).values(data.tagIds.map((tagId) => ({ segmentId: id, tagId })))
      }
    }

    return row
  })

  if (!updated) return null
  return findSegmentById(id)
}

/** Set or clear the segment image URL (ADR 0195). Not exposed through `updateSegment`. */
export async function setSegmentImageUrl(id: string, imageUrl: string | null) {
  const [row] = await db
    .update(segment)
    .set({ imageUrl, updatedAt: new Date() })
    .where(eq(segment.id, id))
    .returning({ id: segment.id })
  if (!row) return null
  return findSegmentById(id)
}

/** Set or clear the segment theme audio URL (ADR 0242). Not exposed through `updateSegment`. */
export async function setSegmentThemeAudioUrl(id: string, themeAudioUrl: string | null) {
  const [row] = await db
    .update(segment)
    .set({ themeAudioUrl, updatedAt: new Date() })
    .where(eq(segment.id, id))
    .returning({ id: segment.id })
  if (!row) return null
  return findSegmentById(id)
}

export async function deleteSegment(id: string) {
  const [row] = await db.delete(segment).where(eq(segment.id, id)).returning()
  return row ?? null
}

export async function findSchedulingAdmins(): Promise<SchedulingAdminUserDTO[]> {
  const rows = await db.query.user.findMany({
    where: and(eq(user.role, "admin"), or(isNull(user.banned), eq(user.banned, false))),
    columns: { id: true, name: true, image: true },
    orderBy: (u, { asc }) => [asc(u.name)],
  })
  return rows.map((r) => ({ id: r.id, name: r.name, image: r.image }))
}

// ---------------------------------------------------------------------------
// Public read-only (local-remote segment picker; no auth)
// ---------------------------------------------------------------------------

export type PublicReadyShowSummary = {
  id: string
  title: string | null
  startTime: string | null
}

/** Minimal fields for picking shows; **ready** status only (no drafts / published). */
export async function findReadyShowsForPublic(): Promise<PublicReadyShowSummary[]> {
  const rows = await findShows({ status: "ready", startTimeOrder: "desc" })
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    startTime: r.startTime ? r.startTime.toISOString() : null,
  }))
}

export type PublicReadyShowSegmentRow = {
  id: string
  segmentId: string
  position: number
  segment: { id: string; title: string | null }
}

export type PublicReadyShowWithSegments = {
  id: string
  title: string | null
  startTime: string | null
  segments: PublicReadyShowSegmentRow[]
}

/**
 * Segment id/title pairs for OSC mapping; only when the show is **ready**.
 * Returns `null` if missing or not ready (same as not found for callers).
 */
export async function findReadyShowWithSegmentsForPublic(
  showId: string,
): Promise<PublicReadyShowWithSegments | null> {
  const row = await db.query.show.findFirst({
    where: and(eq(show.id, showId), eq(show.status, "ready")),
    columns: {
      id: true,
      title: true,
      startTime: true,
    },
    with: {
      showSegments: {
        orderBy: (ss, { asc }) => [asc(ss.position)],
        columns: {
          id: true,
          segmentId: true,
          position: true,
        },
        with: {
          segment: { columns: { id: true, title: true } },
        },
      },
    },
  })
  if (!row) return null
  return {
    id: row.id,
    title: row.title,
    startTime: row.startTime ? row.startTime.toISOString() : null,
    segments: row.showSegments.map((ss) => ({
      id: ss.id,
      segmentId: ss.segmentId,
      position: ss.position,
      segment: { id: ss.segment.id, title: ss.segment.title },
    })),
  }
}

// ---------------------------------------------------------------------------
// Tags
// ---------------------------------------------------------------------------

export async function findTags(type?: TagType) {
  if (type) {
    return db.query.tag.findMany({
      where: eq(tag.type, type),
      orderBy: (t, { asc }) => [asc(t.name)],
    })
  }
  return db.query.tag.findMany({
    orderBy: (t, { asc }) => [asc(t.name)],
  })
}

export async function createTag(data: CreateTagRequest) {
  const [row] = await db.insert(tag).values({ name: data.name, type: data.type }).returning()
  return row
}

export async function deleteTag(id: string) {
  const [row] = await db.delete(tag).where(eq(tag.id, id)).returning()
  return row ?? null
}
