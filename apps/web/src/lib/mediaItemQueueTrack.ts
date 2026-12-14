import type { MetadataSourceTrack, MetadataSourceTrackWithSource } from "@repo/types"

/**
 * Queue payload for a held record's track. Keep the listing's metadata source
 * so a Spotify cassette is checked as Spotify, not as a Local library file
 * (ADR 0224). Untagged listings stay Local.
 */
export function mediaItemQueueTrack(
  track: MetadataSourceTrackWithSource,
): MetadataSourceTrack {
  const source = track.source?.trim() || "local"
  return { ...track, source } as MetadataSourceTrack
}
