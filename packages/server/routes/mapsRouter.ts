import { Router, type Request, type Response } from "express"
import {
  getSpotifyAlbumPick,
  searchSpotifyAlbums,
  searchSpotifyCatalog,
  SpotifyAppCredentialsError,
} from "@repo/spotify-catalog"
import {
  deleteTripMap,
  getTripMap,
  listTripMaps,
  putTripMap,
  TripMapInUseError,
  TripMapValidationError,
} from "../services/TripMapService"

function platformUserId(req: Request): string | undefined {
  return (req as Request & { platformUser?: { id?: string } }).platformUser?.id
}

export function createMapsRouter(): Router {
  const router = Router()

  router.get("/", async (_req: Request, res: Response) => {
    try {
      const maps = await listTripMaps()
      res.json({
        ids: maps.map((m) => m.id),
        maps: maps.map((m) => ({
          id: m.id,
          title: m.title,
          hash: m.hash,
          updatedAt: m.updatedAt.toISOString(),
          updatedBy: m.updatedBy,
        })),
      })
    } catch (error) {
      console.error("Error listing trip maps:", error)
      res.status(500).json({ error: "Failed to list trip maps" })
    }
  })

  // Spotify album search before `/:id` so "records" is not treated as a map id.
  router.get("/records/search", async (req: Request, res: Response) => {
    try {
      const q = String(req.query.q ?? "").trim()
      if (!q) {
        res.json({
          results: [],
          unavailable: [
            { source: "local", reason: "Navidrome is not available on the hosted maps app." },
          ],
        })
        return
      }
      const hits = await searchSpotifyAlbums(q)
      res.json({
        results: hits.map((hit) => ({
          ...hit,
          ...(hit.imageUrl ? { coverUrl: hit.imageUrl } : {}),
        })),
        unavailable: [
          { source: "local", reason: "Navidrome is not available on the hosted maps app." },
        ],
      })
    } catch (error) {
      if (error instanceof SpotifyAppCredentialsError) {
        res.json({
          results: [],
          unavailable: [
            { source: "spotify", reason: error.message },
            { source: "local", reason: "Navidrome is not available on the hosted maps app." },
          ],
        })
        return
      }
      console.error("Error searching Spotify albums for maps:", error)
      res.status(500).json({ error: "Failed to search albums" })
    }
  })

  // Spotify track search for enqueue picks (ADR 0274). Before `/:id`.
  router.get("/tracks/search", async (req: Request, res: Response) => {
    try {
      const q = String(req.query.q ?? "").trim()
      if (!q) {
        res.json({
          results: [],
          unavailable: [
            { source: "local", reason: "Navidrome is not available on the hosted maps app." },
          ],
        })
        return
      }
      const hits = await searchSpotifyCatalog(q, { limit: 10 })
      res.json({
        results: hits.map((track) => ({
          source: "spotify",
          id: track.id,
          title: track.title,
          artist: track.artists[0]?.title ?? "Unknown artist",
          ...(track.images[0]?.url ? { imageUrl: track.images[0].url } : {}),
        })),
        unavailable: [
          { source: "local", reason: "Navidrome is not available on the hosted maps app." },
        ],
      })
    } catch (error) {
      if (error instanceof SpotifyAppCredentialsError) {
        res.json({
          results: [],
          unavailable: [
            { source: "spotify", reason: error.message },
            { source: "local", reason: "Navidrome is not available on the hosted maps app." },
          ],
        })
        return
      }
      console.error("Error searching Spotify tracks for maps:", error)
      res.status(500).json({ error: "Failed to search tracks" })
    }
  })

  router.get("/records/spotify/:id", async (req: Request, res: Response) => {
    try {
      const pick = await getSpotifyAlbumPick(req.params.id)
      if (!pick) {
        res.status(404).json({ error: "Album not found" })
        return
      }
      res.json({ pick })
    } catch (error) {
      if (error instanceof SpotifyAppCredentialsError) {
        res.status(503).json({ error: error.message })
        return
      }
      console.error("Error fetching Spotify album for maps:", error)
      res.status(500).json({ error: "Failed to fetch album" })
    }
  })

  router.get("/:id", async (req: Request, res: Response) => {
    try {
      const row = await getTripMap(req.params.id)
      if (!row) {
        res.status(404).json({ error: "Map not found" })
        return
      }
      res.json({
        id: row.id,
        hash: row.hash,
        updatedAt: row.updatedAt.toISOString(),
        updatedBy: row.updatedBy,
        document: row.document,
      })
    } catch (error) {
      if (error instanceof TripMapValidationError) {
        res.status(error.status).json({ error: error.message, issues: error.issues })
        return
      }
      console.error("Error fetching trip map:", error)
      res.status(500).json({ error: "Failed to fetch trip map" })
    }
  })

  router.put("/:id", async (req: Request, res: Response) => {
    try {
      const userId = platformUserId(req)
      if (!userId) {
        res.status(401).json({ error: "Unauthorized" })
        return
      }
      const body = req.body?.document ?? req.body
      const row = await putTripMap(req.params.id, body, userId)
      res.json({
        id: row.id,
        hash: row.hash,
        updatedAt: row.updatedAt.toISOString(),
        updatedBy: row.updatedBy,
        document: row.document,
      })
    } catch (error) {
      if (error instanceof TripMapValidationError) {
        res.status(error.status).json({ error: error.message, issues: error.issues })
        return
      }
      console.error("Error saving trip map:", error)
      res.status(500).json({ error: "Failed to save trip map" })
    }
  })

  router.delete("/:id", async (req: Request, res: Response) => {
    try {
      const deleted = await deleteTripMap(req.params.id)
      if (!deleted) {
        res.status(404).json({ error: "Map not found" })
        return
      }
      res.status(204).end()
    } catch (error) {
      if (error instanceof TripMapValidationError) {
        res.status(error.status).json({ error: error.message, issues: error.issues })
        return
      }
      if (error instanceof TripMapInUseError) {
        res.status(409).json({ error: error.message })
        return
      }
      console.error("Error deleting trip map:", error)
      res.status(500).json({ error: "Failed to delete trip map" })
    }
  })

  return router
}
