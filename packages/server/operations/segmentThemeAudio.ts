import type { AppContext } from "@repo/types"
import * as scheduling from "../services/SchedulingService"
import { ensureSegmentThemeAudioObject } from "../services/MediaObjectCache"
import { getAssetBucket, getAssetCdnBaseUrl } from "../lib/assetEnv"
import { afterSegmentChanged } from "./segmentChanged"

export const SEGMENT_THEME_AUDIO_MAX_BYTES = 10 * 1024 * 1024

export class SegmentThemeAudioError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
    this.name = "SegmentThemeAudioError"
  }
}

const MIME_TO_AUDIO: Record<string, { ext: string; mimeType: string }> = {
  "audio/mpeg": { ext: "mp3", mimeType: "audio/mpeg" },
  "audio/mp3": { ext: "mp3", mimeType: "audio/mpeg" },
  "audio/wav": { ext: "wav", mimeType: "audio/wav" },
  "audio/x-wav": { ext: "wav", mimeType: "audio/wav" },
  "audio/wave": { ext: "wav", mimeType: "audio/wav" },
  "audio/ogg": { ext: "ogg", mimeType: "audio/ogg" },
  "audio/mp4": { ext: "m4a", mimeType: "audio/mp4" },
  "audio/x-m4a": { ext: "m4a", mimeType: "audio/mp4" },
  "audio/aac": { ext: "m4a", mimeType: "audio/mp4" },
}

const EXT_TO_AUDIO: Record<string, { ext: string; mimeType: string }> = {
  ".mp3": { ext: "mp3", mimeType: "audio/mpeg" },
  ".wav": { ext: "wav", mimeType: "audio/wav" },
  ".ogg": { ext: "ogg", mimeType: "audio/ogg" },
  ".m4a": { ext: "m4a", mimeType: "audio/mp4" },
}

export function resolveSegmentThemeAudioFormat(
  mimetype: string,
  originalname: string,
): { ext: string; mimeType: string } | null {
  const normalizedMime = mimetype.split(";")[0]?.trim().toLowerCase() ?? ""
  if (normalizedMime && MIME_TO_AUDIO[normalizedMime]) {
    return MIME_TO_AUDIO[normalizedMime]
  }
  const lowerName = originalname.toLowerCase()
  for (const [suffix, format] of Object.entries(EXT_TO_AUDIO)) {
    if (lowerName.endsWith(suffix)) return format
  }
  return null
}

function assertAssetStorageConfigured(): void {
  try {
    getAssetBucket()
    getAssetCdnBaseUrl()
  } catch (e) {
    throw new SegmentThemeAudioError(
      e instanceof Error ? e.message : "Asset storage is not configured",
      503,
    )
  }
}

export async function uploadSegmentThemeAudio(params: {
  context: AppContext | undefined
  segmentId: string
  file: { buffer: Buffer; mimetype: string; originalname: string }
}) {
  const { context, segmentId, file } = params

  const existing = await scheduling.findSegmentById(segmentId)
  if (!existing) throw new SegmentThemeAudioError("Segment not found", 404)

  if (!file.buffer || file.buffer.length === 0) {
    throw new SegmentThemeAudioError("Audio file is empty", 400)
  }
  if (file.buffer.length > SEGMENT_THEME_AUDIO_MAX_BYTES) {
    throw new SegmentThemeAudioError(
      `Audio file must be under ${SEGMENT_THEME_AUDIO_MAX_BYTES / (1024 * 1024)}MB`,
      413,
    )
  }

  const format = resolveSegmentThemeAudioFormat(file.mimetype, file.originalname)
  if (!format) {
    throw new SegmentThemeAudioError(
      "Only MP3, WAV, OGG, and M4A audio files are allowed",
      415,
    )
  }

  assertAssetStorageConfigured()

  const { url } = await ensureSegmentThemeAudioObject({
    buffer: file.buffer,
    mimeType: format.mimeType,
    ext: format.ext,
  })

  const segment = await scheduling.setSegmentThemeAudioUrl(segmentId, url)
  if (!segment) throw new SegmentThemeAudioError("Segment not found", 404)

  await afterSegmentChanged(context, segmentId)
  return segment
}

export async function clearSegmentThemeAudio(params: {
  context: AppContext | undefined
  segmentId: string
}) {
  const segment = await scheduling.setSegmentThemeAudioUrl(params.segmentId, null)
  if (!segment) throw new SegmentThemeAudioError("Segment not found", 404)

  await afterSegmentChanged(params.context, params.segmentId)
  return segment
}
