import { Router, Request, Response } from "express"
import type { AppContext, SetShowSegmentTracksRequest, TagType } from "@repo/types"
import { searchSpotifyCatalog, SpotifyAppCredentialsError } from "@repo/spotify-catalog"
import * as scheduling from "../services/SchedulingService"
import {
  finalizeShowPublish,
  syncPublishPlaylistFromRoom,
  continuePrepareShowPublish,
} from "../operations/showPublish"
import { refreshScheduleSnapshotForShow } from "../operations/scheduleRedisSnapshot"
import { afterSegmentChanged } from "../operations/segmentChanged"
import {
  clearSegmentImage,
  SegmentImageError,
  uploadSegmentImage,
} from "../operations/segmentImage"
import {
  clearSegmentThemeAudio,
  SegmentThemeAudioError,
  uploadSegmentThemeAudio,
} from "../operations/segmentThemeAudio"
import { segmentImageUploadMiddleware } from "../controllers/imageController"
import { segmentThemeAudioUploadMiddleware } from "../controllers/segmentThemeAudioController"
import {
  hideVoicemailAdminHandler,
  listVoicemailsAdminHandler,
} from "../controllers/voicemailController"

function getAppContext(req: Request): AppContext | undefined {
  return (req as Request & { context?: AppContext }).context
}

async function afterShowTimelineChanged(context: AppContext | undefined, showId: string) {
  if (!context) return
  await refreshScheduleSnapshotForShow(context, showId)
}

/** Mounted at app level (before requireAdmin) for guest + platform-admin access. */
export async function getSchedulingShowByIdHandler(req: Request, res: Response) {
  try {
    const show = await scheduling.findShowById(req.params.id)
    if (!show) {
      res.status(404).json({ error: "Show not found" })
      return
    }
    res.json({ show })
  } catch (error) {
    console.error("Error fetching show:", error)
    res.status(500).json({ error: "Failed to fetch show" })
  }
}

export function createSchedulingRouter(): Router {
  const router = Router()

  router.get("/admins", async (_req: Request, res: Response) => {
    try {
      const users = await scheduling.findSchedulingAdmins()
      res.json({ users })
    } catch (error) {
      console.error("Error listing scheduling admins:", error)
      res.status(500).json({ error: "Failed to list admins" })
    }
  })

  // =========================================================================
  // Voicemails (ADR 0241): pre-show review for platform admins
  // =========================================================================

  router.get("/voicemails", listVoicemailsAdminHandler)
  router.post("/voicemails/:id/hide", hideVoicemailAdminHandler)

  // =========================================================================
  // Shows
  // =========================================================================

  router.get("/shows", async (req: Request, res: Response) => {
    try {
      const { search, startDate, endDate, status, startTimeOrder } = req.query
      const shows = await scheduling.findShows({
        search: search as string | undefined,
        startDate: startDate as string | undefined,
        endDate: endDate as string | undefined,
        status: status as any,
        startTimeOrder:
          startTimeOrder === "asc" || startTimeOrder === "desc"
            ? startTimeOrder
            : undefined,
      })
      res.json({ shows })
    } catch (error) {
      console.error("Error listing shows:", error)
      res.status(500).json({ error: "Failed to list shows" })
    }
  })

  router.post("/shows", async (req: Request, res: Response) => {
    try {
      const createdBy = (req as any).platformUser?.id
      if (!createdBy) {
        res.status(401).json({ error: "Unauthorized" })
        return
      }
      const show = await scheduling.createShow(req.body, createdBy)
      res.status(201).json({ show })
    } catch (error) {
      if (error instanceof scheduling.SchedulingBadRequestError) {
        res.status(400).json({ error: error.message })
        return
      }
      console.error("Error creating show:", error)
      res.status(500).json({ error: "Failed to create show" })
    }
  })

  router.put("/shows/:id", async (req: Request, res: Response) => {
    try {
      const show = await scheduling.updateShow(req.params.id, req.body)
      if (!show) {
        res.status(404).json({ error: "Show not found" })
        return
      }
      await afterShowTimelineChanged(getAppContext(req), req.params.id)
      res.json({ show })
    } catch (error) {
      if (error instanceof scheduling.SchedulingBadRequestError) {
        res.status(400).json({ error: error.message })
        return
      }
      console.error("Error updating show:", error)
      res.status(500).json({ error: "Failed to update show" })
    }
  })

  router.delete("/shows/:id", async (req: Request, res: Response) => {
    try {
      const showId = req.params.id
      const show = await scheduling.deleteShow(showId)
      if (!show) {
        res.status(404).json({ error: "Show not found" })
        return
      }
      await afterShowTimelineChanged(getAppContext(req), showId)
      res.json({ success: true })
    } catch (error) {
      console.error("Error deleting show:", error)
      res.status(500).json({ error: "Failed to delete show" })
    }
  })

  router.post("/shows/:id/publish/sync-playlist", async (req: Request, res: Response) => {
    try {
      const context = (req as Request & { context?: AppContext }).context
      if (!context) {
        res.status(500).json({ error: "Server context not available" })
        return
      }
      const result = await syncPublishPlaylistFromRoom(req.params.id, context)
      res.json(result)
    } catch (error) {
      if (error instanceof scheduling.SchedulingBadRequestError) {
        res.status(400).json({ error: error.message })
        return
      }
      console.error("Error syncing publish playlist:", error)
      res.status(500).json({ error: "Failed to sync playlist for publish" })
    }
  })

  router.post("/shows/:id/publish/continue", async (req: Request, res: Response) => {
    try {
      const context = (req as Request & { context?: AppContext }).context
      if (!context) {
        res.status(500).json({ error: "Server context not available" })
        return
      }
      const result = await continuePrepareShowPublish(req.params.id, req.body, context)
      res.json(result)
    } catch (error) {
      if (error instanceof scheduling.SchedulingBadRequestError) {
        res.status(400).json({ error: error.message })
        return
      }
      console.error("Error continuing show publish:", error)
      res.status(500).json({ error: "Failed to continue publish" })
    }
  })

  router.post("/shows/:id/publish/finalize", async (req: Request, res: Response) => {
    try {
      const context = (req as Request & { context?: AppContext }).context
      if (!context) {
        res.status(500).json({ error: "Server context not available" })
        return
      }
      const markdown = (req.body as { markdown?: unknown })?.markdown
      if (typeof markdown !== "string") {
        res.status(400).json({ error: "markdown must be a string" })
        return
      }
      const result = await finalizeShowPublish(req.params.id, markdown, context)
      res.json(result)
    } catch (error) {
      if (error instanceof scheduling.SchedulingBadRequestError) {
        res.status(400).json({ error: error.message })
        return
      }
      console.error("Error finalizing show publish:", error)
      res.status(500).json({ error: "Failed to finalize publish" })
    }
  })

  router.put("/shows/:id/segments", async (req: Request, res: Response) => {
    try {
      const { segmentIds } = req.body
      if (!Array.isArray(segmentIds)) {
        res.status(400).json({ error: "segmentIds must be an array" })
        return
      }
      const segments = await scheduling.reorderShowSegments(req.params.id, segmentIds)
      await afterShowTimelineChanged(getAppContext(req), req.params.id)
      res.json({ segments })
    } catch (error) {
      console.error("Error reordering show segments:", error)
      res.status(500).json({ error: "Failed to reorder segments" })
    }
  })

  router.patch("/shows/:showId/segments/:segmentId", async (req: Request, res: Response) => {
    try {
      const body = req.body as { durationOverride?: unknown }
      if (!("durationOverride" in body)) {
        res.status(400).json({ error: "durationOverride is required (number of minutes or null)" })
        return
      }
      const durationOverride = body.durationOverride
      if (
        durationOverride !== null &&
        (typeof durationOverride !== "number" ||
          !Number.isInteger(durationOverride) ||
          durationOverride < 0)
      ) {
        res.status(400).json({ error: "durationOverride must be a non-negative integer or null" })
        return
      }
      const value = durationOverride
      const row = await scheduling.updateShowSegmentDuration(
        req.params.showId,
        req.params.segmentId,
        value,
      )
      if (!row) {
        res.status(404).json({ error: "Show segment not found" })
        return
      }
      await afterShowTimelineChanged(getAppContext(req), req.params.showId)
      res.json({ success: true })
    } catch (error) {
      console.error("Error updating show segment duration:", error)
      res.status(500).json({ error: "Failed to update segment duration" })
    }
  })

  router.put("/show-segments/:id/tracks", async (req: Request, res: Response) => {
    try {
      const body = req.body as { tracks?: unknown }
      if (!body || !Array.isArray(body.tracks)) {
        res.status(400).json({ error: "tracks must be an array" })
        return
      }
      for (const entry of body.tracks) {
        if (
          !entry ||
          typeof entry !== "object" ||
          !("trackPayload" in entry) ||
          !(entry as { trackPayload?: { id?: unknown } }).trackPayload ||
          typeof (entry as { trackPayload: { id?: unknown } }).trackPayload.id !== "string"
        ) {
          res.status(400).json({ error: "each track must include trackPayload with id" })
          return
        }
      }
      const tracks = await scheduling.setShowSegmentTracks(req.params.id, {
        tracks: body.tracks as SetShowSegmentTracksRequest["tracks"],
      })
      if (tracks === null) {
        res.status(404).json({ error: "Show segment placement not found" })
        return
      }
      res.json({ tracks })
    } catch (error) {
      console.error("Error saving show segment tracks:", error)
      res.status(500).json({ error: "Failed to save show segment tracks" })
    }
  })

  router.put("/show-segments/:id/trip-map", async (req: Request, res: Response) => {
    try {
      const tripMapId = (req.body as { tripMapId?: unknown })?.tripMapId
      if (typeof tripMapId !== "string" || !tripMapId.trim()) {
        res.status(400).json({ error: "tripMapId is required" })
        return
      }
      const result = await scheduling.setShowSegmentTripMap(req.params.id, {
        tripMapId: tripMapId.trim(),
      })
      if (result === null) {
        res.status(404).json({ error: "Show segment placement not found" })
        return
      }
      res.json(result)
    } catch (error) {
      if (error instanceof scheduling.SchedulingBadRequestError) {
        res.status(400).json({ error: error.message })
        return
      }
      console.error("Error attaching trip map to show segment:", error)
      res.status(500).json({ error: "Failed to attach trip map" })
    }
  })

  router.delete("/show-segments/:id/trip-map", async (req: Request, res: Response) => {
    try {
      const result = await scheduling.clearShowSegmentTripMap(req.params.id)
      if (result === null) {
        res.status(404).json({ error: "Show segment placement not found" })
        return
      }
      res.status(204).end()
    } catch (error) {
      console.error("Error clearing trip map on show segment:", error)
      res.status(500).json({ error: "Failed to clear trip map" })
    }
  })

  router.get("/spotify/search", async (req: Request, res: Response) => {
    try {
      const q = req.query.q
      if (typeof q !== "string" || !q.trim()) {
        res.status(400).json({ error: "q query parameter is required" })
        return
      }
      const tracks = await searchSpotifyCatalog(q)
      res.json({ tracks })
    } catch (error) {
      if (error instanceof SpotifyAppCredentialsError) {
        res.status(503).json({ error: error.message })
        return
      }
      console.error("Error searching Spotify catalog:", error)
      res.status(500).json({ error: "Failed to search tracks" })
    }
  })

  // =========================================================================
  // Segments
  // =========================================================================

  router.get("/segments", async (req: Request, res: Response) => {
    try {
      const { search, status, tags, isRecurring, scheduled } = req.query
      const segments = await scheduling.findSegments({
        search: search as string | undefined,
        status: status as any,
        tags: tags ? (Array.isArray(tags) ? (tags as string[]) : [tags as string]) : undefined,
        isRecurring: isRecurring === undefined ? undefined : isRecurring === "true",
        scheduled: scheduled as any,
      })
      res.json({ segments })
    } catch (error) {
      console.error("Error listing segments:", error)
      res.status(500).json({ error: "Failed to list segments" })
    }
  })

  router.post("/segments", async (req: Request, res: Response) => {
    try {
      const createdBy = (req as any).platformUser?.id
      if (!createdBy) {
        res.status(401).json({ error: "Unauthorized" })
        return
      }
      const segment = await scheduling.createSegment(req.body, createdBy)
      res.status(201).json({ segment })
    } catch (error) {
      console.error("Error creating segment:", error)
      res.status(500).json({ error: "Failed to create segment" })
    }
  })

  router.get("/segments/:id", async (req: Request, res: Response) => {
    try {
      const segment = await scheduling.findSegmentById(req.params.id)
      if (!segment) {
        res.status(404).json({ error: "Segment not found" })
        return
      }
      res.json({ segment })
    } catch (error) {
      console.error("Error fetching segment:", error)
      res.status(500).json({ error: "Failed to fetch segment" })
    }
  })

  router.put("/segments/:id", async (req: Request, res: Response) => {
    try {
      const requestedTitle = (req.body as { title?: unknown }).title
      const previous =
        typeof requestedTitle === "string"
          ? await scheduling.findSegmentById(req.params.id)
          : null
      const segment = await scheduling.updateSegment(req.params.id, req.body)
      if (!segment) {
        res.status(404).json({ error: "Segment not found" })
        return
      }
      await afterSegmentChanged(getAppContext(req), req.params.id, {
        refreshStreamingDisplay: previous != null && previous.title !== segment.title,
      })
      res.json({ segment })
    } catch (error) {
      if (error instanceof scheduling.SchedulingBadRequestError) {
        res.status(400).json({ error: error.message })
        return
      }
      console.error("Error updating segment:", error)
      res.status(500).json({ error: "Failed to update segment" })
    }
  })

  router.post(
    "/segments/:id/image",
    segmentImageUploadMiddleware,
    async (req: Request, res: Response) => {
      const file = req.file as Express.Multer.File | undefined
      if (!file) {
        res.status(400).json({ error: "No file provided" })
        return
      }
      try {
        const segment = await uploadSegmentImage({
          context: getAppContext(req),
          segmentId: req.params.id,
          file,
        })
        res.json({ segment })
      } catch (error) {
        if (error instanceof SegmentImageError) {
          res.status(error.status).json({ error: error.message })
          return
        }
        console.error("Error uploading segment image:", error)
        res.status(500).json({ error: "Failed to upload segment image" })
      }
    },
  )

  router.delete("/segments/:id/image", async (req: Request, res: Response) => {
    try {
      const segment = await clearSegmentImage({
        context: getAppContext(req),
        segmentId: req.params.id,
      })
      res.json({ segment })
    } catch (error) {
      if (error instanceof SegmentImageError) {
        res.status(error.status).json({ error: error.message })
        return
      }
      console.error("Error clearing segment image:", error)
      res.status(500).json({ error: "Failed to clear segment image" })
    }
  })

  router.post(
    "/segments/:id/theme-audio",
    segmentThemeAudioUploadMiddleware,
    async (req: Request, res: Response) => {
      const file = req.file as Express.Multer.File | undefined
      if (!file) {
        res.status(400).json({ error: "No file provided" })
        return
      }
      try {
        const segment = await uploadSegmentThemeAudio({
          context: getAppContext(req),
          segmentId: req.params.id,
          file,
        })
        res.json({ segment })
      } catch (error) {
        if (error instanceof SegmentThemeAudioError) {
          res.status(error.status).json({ error: error.message })
          return
        }
        console.error("Error uploading segment theme audio:", error)
        res.status(500).json({ error: "Failed to upload segment theme audio" })
      }
    },
  )

  router.delete("/segments/:id/theme-audio", async (req: Request, res: Response) => {
    try {
      const segment = await clearSegmentThemeAudio({
        context: getAppContext(req),
        segmentId: req.params.id,
      })
      res.json({ segment })
    } catch (error) {
      if (error instanceof SegmentThemeAudioError) {
        res.status(error.status).json({ error: error.message })
        return
      }
      console.error("Error clearing segment theme audio:", error)
      res.status(500).json({ error: "Failed to clear segment theme audio" })
    }
  })

  router.delete("/segments/:id", async (req: Request, res: Response) => {
    try {
      const showIds = await scheduling.findShowIdsBySegmentId(req.params.id)
      const segment = await scheduling.deleteSegment(req.params.id)
      if (!segment) {
        res.status(404).json({ error: "Segment not found" })
        return
      }
      await afterSegmentChanged(getAppContext(req), req.params.id, {
        showIds,
        refreshStreamingDisplay: true,
      })
      res.json({ success: true })
    } catch (error) {
      console.error("Error deleting segment:", error)
      res.status(500).json({ error: "Failed to delete segment" })
    }
  })

  // =========================================================================
  // Tags
  // =========================================================================

  router.get("/tags", async (req: Request, res: Response) => {
    try {
      const { type } = req.query
      const tags = await scheduling.findTags(type as TagType | undefined)
      res.json({ tags })
    } catch (error) {
      console.error("Error listing tags:", error)
      res.status(500).json({ error: "Failed to list tags" })
    }
  })

  router.post("/tags", async (req: Request, res: Response) => {
    try {
      const tag = await scheduling.createTag(req.body)
      res.status(201).json({ tag })
    } catch (error) {
      console.error("Error creating tag:", error)
      res.status(500).json({ error: "Failed to create tag" })
    }
  })

  router.delete("/tags/:id", async (req: Request, res: Response) => {
    try {
      const tag = await scheduling.deleteTag(req.params.id)
      if (!tag) {
        res.status(404).json({ error: "Tag not found" })
        return
      }
      res.json({ success: true })
    } catch (error) {
      console.error("Error deleting tag:", error)
      res.status(500).json({ error: "Failed to delete tag" })
    }
  })

  return router
}
