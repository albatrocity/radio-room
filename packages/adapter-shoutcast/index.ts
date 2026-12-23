import { MediaSourceAdapter, JobApi, AppContext, JobRegistration, Room } from "@repo/types"
import getStation from "./lib/shoutcast"

/** Room settings edit `radioMetaUrl`. `mediaSourceConfig` keeps the URL the room was created with. */
function stationUrl(room: Room | null | undefined): string | undefined {
  return room?.radioMetaUrl?.trim() || room?.mediaSourceConfig?.url
}

export const mediaSource: MediaSourceAdapter = {
  register: async (config) => {
    const { authentication, name, onRegistered, onError } = config
    try {
      // No global job registration - jobs are created per-room in onRoomCreated
      onRegistered?.({ name })

      return {
        name,
        authentication,
      }
    } catch (error) {
      console.error("Error registering Shoutcast Media Source:", error)
      onError?.(new Error(String(error)))
      throw error
    }
  },

  onRoomCreated: async ({ roomId, userId, roomType, context }) => {
    // Only register polling job for radio rooms
    if (roomType !== "radio") {
      return
    }

    console.log(`Shoutcast MediaSource: Setting up polling for radio room ${roomId}`)

    // Get the room to access its configuration
    const { findRoom } = await import("@repo/server/operations/data")
    const room = await findRoom({ context, roomId })

    if (!stationUrl(room)) {
      console.error(`Shoutcast: No station URL found for room ${roomId}`)
      return
    }

    // Create the polling job
    const job: JobRegistration = {
      name: `shoutcast-${roomId}`,
      description: `Polls Shoutcast station metadata for room ${roomId}`,
      cron: "*/3 * * * * *", // Every 10 seconds
      enabled: true,
      runAt: Date.now(),
      handler: async ({ api }: { api: JobApi; context: AppContext }) => {
        try {
          // Read the room on every poll, so a corrected URL works without a restart
          const current = await findRoom({ context, roomId })
          const url = stationUrl(current)
          if (!url) return
          const station = await getStation(url, current?.radioProtocol || "shoutcastv2")

          if (!station.title) {
            // Between tracks, or before the first one, a station can be on air without a title
            await api.submitMediaData({ roomId, onAir: station.onAir })
            return
          }

          // Generate stable track ID from station title
          const { makeStableTrackId } = await import(
            "@repo/server/lib/makeNowPlayingFromStationMeta"
          )
          const stableTrackId = makeStableTrackId(station)

          // Parse station title (format: "Track | Artist | Album")
          const parts = station.title.split(/\|/).map((p) => p.trim())
          const trackTitle = parts[0] || station.title
          const artistName = parts[1] || undefined
          const albumName = parts[2] || undefined

          // Submit raw station data - server handles enrichment via MetadataSource
          await api.submitMediaData({
            roomId,
            submission: {
              trackId: stableTrackId,
              sourceType: "shoutcast",
              title: trackTitle,
              artist: artistName,
              album: albumName,
              stationMeta: station,
            },
          })
        } catch (error: any) {
          console.error(`Shoutcast: Error polling station for room ${roomId}:`, error)
          await api.submitMediaData({
            roomId,
            error: error?.message || "Failed to fetch station data",
          })
        }
      },
    }

    // Register the job with the JobService
    if (context.jobService) {
      const existingJob = context.jobs.find((j) => j.name === job.name)
      if (existingJob) {
        console.log(`Shoutcast polling job for room ${roomId} already registered, skipping`)
        return
      }

      await context.jobService.scheduleJob(job)
      console.log(`Registered Shoutcast polling job for room ${roomId}`)
    }
  },

  onRoomDeleted: async ({ roomId, context }) => {
    console.log(`Shoutcast MediaSource: Cleaning up polling for room ${roomId}`)

    // Stop the polling job for this room
    const jobName = `shoutcast-${roomId}`
    if (context.jobService) {
      context.jobService.disableJob(jobName)
      console.log(`Stopped Shoutcast polling job for room ${roomId}`)
    }
  },
}
