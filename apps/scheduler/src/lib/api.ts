import ky from "ky"
import type {
  ShowDTO,
  SegmentDTO,
  TagDTO,
  CreateShowRequest,
  UpdateShowRequest,
  CreateSegmentRequest,
  UpdateSegmentRequest,
  CreateTagRequest,
  ShowFilters,
  SegmentFilters,
  TagType,
  SchedulingAdminUserDTO,
  RoomExportDTO,
  RoomExportPlaylistLinks,
  ShowSegmentTrackDTO,
  SetShowSegmentTracksRequest,
  NewsletterIssueDTO,
  CreateNewsletterIssueRequest,
  UpdateNewsletterIssueRequest,
  ScheduleNewsletterIssueRequest,
  NewsletterSubscribersSummary,
  PresignNewsletterUploadRequest,
  PresignNewsletterUploadResponse,
  PluginSchemaInfo,
  PluginSchemasResponse,
  PluginConfigImportRequest,
  PluginConfigImportResponse,
  ConfigImportMode,
  ListVoicemailsResponse,
} from "@repo/types"
import type { MetadataSourceTrack } from "@repo/types/MetadataSource"
import type { QueueItem } from "@repo/types/Queue"
import { resolveBrowserApiBaseUrl } from "@repo/utils"

const API_URL = resolveBrowserApiBaseUrl(
  String(import.meta.env.VITE_API_URL ?? ""),
  typeof window === "undefined" ? null : window.location,
)

const api = ky.create({
  prefixUrl: API_URL,
  credentials: "include",
  headers: { "Content-Type": "application/json" },
  timeout: 10000,
  retry: 1,
})

function toSearchParams(obj: Record<string, unknown>): URLSearchParams {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(obj)) {
    if (value === undefined || value === null) continue
    if (Array.isArray(value)) {
      for (const v of value) params.append(key, String(v))
    } else {
      params.set(key, String(value))
    }
  }
  return params
}

// ---------------------------------------------------------------------------
// Shows
// ---------------------------------------------------------------------------

export async function fetchShows(filters: ShowFilters = {}): Promise<ShowDTO[]> {
  const res = await api.get("api/scheduling/shows", { searchParams: toSearchParams(filters as any) })
  const data = await res.json<{ shows: ShowDTO[] }>()
  return data.shows
}

export async function fetchShow(id: string): Promise<ShowDTO> {
  const res = await api.get(`api/scheduling/shows/${id}`)
  const data = await res.json<{ show: ShowDTO }>()
  return data.show
}

export async function createShow(body: CreateShowRequest): Promise<ShowDTO> {
  const res = await api.post("api/scheduling/shows", { json: body })
  const data = await res.json<{ show: ShowDTO }>()
  return data.show
}

export async function updateShow(id: string, body: UpdateShowRequest): Promise<ShowDTO> {
  const res = await api.put(`api/scheduling/shows/${id}`, { json: body })
  const data = await res.json<{ show: ShowDTO }>()
  return data.show
}

export async function deleteShow(id: string): Promise<void> {
  await api.delete(`api/scheduling/shows/${id}`)
}

export type SyncPublishPlaylistResponse = {
  roomId: string
  export: RoomExportDTO
  playlistItems: QueueItem[]
}

export async function syncPublishPlaylist(showId: string): Promise<SyncPublishPlaylistResponse> {
  const res = await api.post(`api/scheduling/shows/${showId}/publish/sync-playlist`)
  return res.json<SyncPublishPlaylistResponse>()
}

export type ContinuePublishResponse = {
  roomId: string
  export: RoomExportDTO
  playlistLinks: RoomExportPlaylistLinks
}

export async function continuePublish(
  showId: string,
  orderedTrackKeys: string[],
): Promise<ContinuePublishResponse> {
  const res = await api.post(`api/scheduling/shows/${showId}/publish/continue`, {
    json: { orderedTrackKeys },
  })
  return res.json<ContinuePublishResponse>()
}

export type FinalizeShowPublishResponse = {
  export: RoomExportDTO
}

export async function finalizeShowPublish(
  showId: string,
  markdown: string,
): Promise<FinalizeShowPublishResponse> {
  const res = await api.post(`api/scheduling/shows/${showId}/publish/finalize`, {
    json: { markdown },
  })
  return res.json<FinalizeShowPublishResponse>()
}

export async function reorderShowSegments(showId: string, segmentIds: string[]): Promise<void> {
  await api.put(`api/scheduling/shows/${showId}/segments`, { json: { segmentIds } })
}

export async function updateShowSegmentDuration(
  showId: string,
  segmentId: string,
  durationOverride: number | null,
): Promise<void> {
  await api.patch(`api/scheduling/shows/${showId}/segments/${segmentId}`, {
    json: { durationOverride },
  })
}

export async function searchSpotifyTracks(query: string): Promise<MetadataSourceTrack[]> {
  const res = await api.get("api/scheduling/spotify/search", {
    searchParams: { q: query },
  })
  const data = await res.json<{ tracks: MetadataSourceTrack[] }>()
  return data.tracks
}

export async function setShowSegmentTracks(
  showSegmentId: string,
  tracks: MetadataSourceTrack[],
): Promise<ShowSegmentTrackDTO[]> {
  const body: SetShowSegmentTracksRequest = {
    tracks: tracks.map((trackPayload) => ({ trackPayload })),
  }
  const res = await api.put(`api/scheduling/show-segments/${showSegmentId}/tracks`, {
    json: body,
  })
  const data = await res.json<{ tracks: ShowSegmentTrackDTO[] }>()
  return data.tracks
}

export type TripMapListItem = {
  id: string
  title: string
  hash: string
  updatedAt: string
  updatedBy: string
}

export async function fetchTripMaps(): Promise<TripMapListItem[]> {
  const res = await api.get("api/maps")
  const data = await res.json<{ maps: TripMapListItem[] }>()
  return data.maps ?? []
}

export async function setShowSegmentTripMap(
  showSegmentId: string,
  tripMapId: string,
): Promise<{ tripMapId: string }> {
  const res = await api.put(`api/scheduling/show-segments/${showSegmentId}/trip-map`, {
    json: { tripMapId },
  })
  return res.json<{ tripMapId: string }>()
}

export async function clearShowSegmentTripMap(showSegmentId: string): Promise<void> {
  await api.delete(`api/scheduling/show-segments/${showSegmentId}/trip-map`)
}

// ---------------------------------------------------------------------------
// Segments
// ---------------------------------------------------------------------------

export async function fetchSegments(filters: SegmentFilters = {}): Promise<SegmentDTO[]> {
  const res = await api.get("api/scheduling/segments", {
    searchParams: toSearchParams(filters as any),
  })
  const data = await res.json<{ segments: SegmentDTO[] }>()
  return data.segments
}

export async function fetchSegment(id: string): Promise<SegmentDTO> {
  const res = await api.get(`api/scheduling/segments/${id}`)
  const data = await res.json<{ segment: SegmentDTO }>()
  return data.segment
}

export async function createSegment(body: CreateSegmentRequest): Promise<SegmentDTO> {
  const res = await api.post("api/scheduling/segments", { json: body })
  const data = await res.json<{ segment: SegmentDTO }>()
  return data.segment
}

export async function updateSegment(id: string, body: UpdateSegmentRequest): Promise<SegmentDTO> {
  const res = await api.put(`api/scheduling/segments/${id}`, { json: body })
  const data = await res.json<{ segment: SegmentDTO }>()
  return data.segment
}

export async function deleteSegment(id: string): Promise<void> {
  await api.delete(`api/scheduling/segments/${id}`)
}

/** Multipart upload; bypasses the shared client so the JSON Content-Type header is not sent. */
export async function uploadSegmentImage(id: string, file: File): Promise<SegmentDTO> {
  const formData = new FormData()
  formData.append("image", file)
  const data = await ky
    .post(`${API_URL}/api/scheduling/segments/${id}/image`, {
      body: formData,
      credentials: "include",
      timeout: 60000,
    })
    .json<{ segment: SegmentDTO }>()
  return data.segment
}

export async function clearSegmentImage(id: string): Promise<SegmentDTO> {
  const res = await api.delete(`api/scheduling/segments/${id}/image`)
  const data = await res.json<{ segment: SegmentDTO }>()
  return data.segment
}

/** Multipart upload; bypasses the shared client so the JSON Content-Type header is not sent. */
export async function uploadSegmentThemeAudio(id: string, file: File): Promise<SegmentDTO> {
  const formData = new FormData()
  formData.append("audio", file)
  const data = await ky
    .post(`${API_URL}/api/scheduling/segments/${id}/theme-audio`, {
      body: formData,
      credentials: "include",
      timeout: 60000,
    })
    .json<{ segment: SegmentDTO }>()
  return data.segment
}

export async function clearSegmentThemeAudio(id: string): Promise<SegmentDTO> {
  const res = await api.delete(`api/scheduling/segments/${id}/theme-audio`)
  const data = await res.json<{ segment: SegmentDTO }>()
  return data.segment
}

// ---------------------------------------------------------------------------
// Plugin schemas (segment plugin-config authoring)
// ---------------------------------------------------------------------------

/**
 * Public plugin schema catalog (`GET /api/plugins`). Schemas are broadcast-safe
 * (they carry field definitions, not room config values), so no admin gate is
 * needed here — the private *content* an admin authors on a segment rides on the
 * admin-only segment GET/PUT instead (ADR 0068).
 */
export async function fetchPluginSchemas(): Promise<PluginSchemaInfo[]> {
  const res = await api.get("api/plugins")
  const data = await res.json<PluginSchemasResponse>()
  return data.plugins
}

/**
 * Dry-run a plugin `configImport` action (ADR 0075). Admin-gated; does not write room Redis.
 */
export async function previewPluginConfigImport(
  pluginName: string,
  body: PluginConfigImportRequest,
): Promise<PluginConfigImportResponse> {
  const res = await api.post(`api/plugins/${encodeURIComponent(pluginName)}/config-import`, {
    json: body,
    throwHttpErrors: false,
  })
  const data = await res.json<PluginConfigImportResponse & { error?: string }>()
  if (!res.ok) {
    return {
      success: false,
      message: data.message || data.error || `Import failed (${res.status})`,
    }
  }
  return data
}

export type { ConfigImportMode }

// ---------------------------------------------------------------------------
// Scheduling admins (assignee picker)
// ---------------------------------------------------------------------------

export async function fetchSchedulingAdmins(): Promise<SchedulingAdminUserDTO[]> {
  const res = await api.get("api/scheduling/admins")
  const data = await res.json<{ users: SchedulingAdminUserDTO[] }>()
  return data.users
}

// ---------------------------------------------------------------------------
// Tags
// ---------------------------------------------------------------------------

export async function fetchTags(type?: TagType): Promise<TagDTO[]> {
  const searchParams = type ? { type } : undefined
  const res = await api.get("api/scheduling/tags", { searchParams })
  const data = await res.json<{ tags: TagDTO[] }>()
  return data.tags
}

export async function createTag(body: CreateTagRequest): Promise<TagDTO> {
  const res = await api.post("api/scheduling/tags", { json: body })
  const data = await res.json<{ tag: TagDTO }>()
  return data.tag
}

export async function deleteTag(id: string): Promise<void> {
  await api.delete(`api/scheduling/tags/${id}`)
}

// ---------------------------------------------------------------------------
// Voicemails (ADR 0241) — platform-admin pre-show review
// ---------------------------------------------------------------------------

export async function fetchVoicemails(from: Date, to: Date): Promise<ListVoicemailsResponse> {
  const res = await api.get("api/scheduling/voicemails", {
    searchParams: { from: from.toISOString(), to: to.toISOString() },
  })
  return res.json<ListVoicemailsResponse>()
}

export async function hideVoicemail(id: string): Promise<void> {
  await api.post(`api/scheduling/voicemails/${encodeURIComponent(id)}/hide`)
}

// ---------------------------------------------------------------------------
// Newsletter
// ---------------------------------------------------------------------------

export async function fetchNewsletterIssues(): Promise<NewsletterIssueDTO[]> {
  const res = await api.get("api/newsletter/issues")
  const data = await res.json<{ issues: NewsletterIssueDTO[] }>()
  return data.issues
}

export async function fetchNewsletterIssue(id: string): Promise<NewsletterIssueDTO> {
  const res = await api.get(`api/newsletter/issues/${id}`)
  const data = await res.json<{ issue: NewsletterIssueDTO }>()
  return data.issue
}

export async function createNewsletterIssue(
  body: CreateNewsletterIssueRequest,
): Promise<NewsletterIssueDTO> {
  const res = await api.post("api/newsletter/issues", { json: body })
  const data = await res.json<{ issue: NewsletterIssueDTO }>()
  return data.issue
}

export async function updateNewsletterIssue(
  id: string,
  body: UpdateNewsletterIssueRequest,
): Promise<NewsletterIssueDTO> {
  const res = await api.put(`api/newsletter/issues/${id}`, { json: body })
  const data = await res.json<{ issue: NewsletterIssueDTO }>()
  return data.issue
}

export async function deleteNewsletterIssue(id: string): Promise<void> {
  await api.delete(`api/newsletter/issues/${id}`)
}

export async function sendNewsletterIssue(id: string): Promise<NewsletterIssueDTO> {
  const res = await api.post(`api/newsletter/issues/${id}/send`)
  const data = await res.json<{ issue: NewsletterIssueDTO }>()
  return data.issue
}

export async function scheduleNewsletterIssue(
  id: string,
  body: ScheduleNewsletterIssueRequest,
): Promise<NewsletterIssueDTO> {
  const res = await api.post(`api/newsletter/issues/${id}/schedule`, { json: body })
  const data = await res.json<{ issue: NewsletterIssueDTO }>()
  return data.issue
}

export async function cancelNewsletterIssue(id: string): Promise<NewsletterIssueDTO> {
  const res = await api.post(`api/newsletter/issues/${id}/cancel`)
  const data = await res.json<{ issue: NewsletterIssueDTO }>()
  return data.issue
}

export async function fetchNewsletterSubscribers(): Promise<NewsletterSubscribersSummary> {
  const res = await api.get("api/newsletter/subscribers")
  return res.json<NewsletterSubscribersSummary>()
}

export async function presignNewsletterUpload(
  body: PresignNewsletterUploadRequest,
): Promise<PresignNewsletterUploadResponse> {
  const res = await api.post("api/newsletter/uploads/presign", { json: body })
  return res.json<PresignNewsletterUploadResponse>()
}
