import type { TripMapInput, TripMapIssue } from "@repo/road-trip-map"
import { isMapsMode, mapsApiBaseUrl } from "../studio/studioMode"

/** Client for the local Vite middleware or hosted `/api/maps/assets` (ADR 0218 / 0263). */
const LOCAL_BASE = "/__studio/assets"

/** Required by the local Vite middleware's guard. */
const STUDIO_HEADERS = { "X-Studio-Request": "1" }

export type SiteAssetKind = "image" | "model"
export type StudioAssetKind = SiteAssetKind | "sound"

export type SiteAssetStatus = { configured: boolean; cdnBaseUrl?: string; message?: string }

/** An upload that hasn't reached the CDN yet. The blob URL previews it but never enters the draft. */
export type PendingSiteAsset = {
  siteId: string
  kind: SiteAssetKind
  previewUrl: string
  status: "uploading" | "failed"
  message?: string
}

export type PendingSiteAssets = Record<string, PendingSiteAsset>

/** A narrative sound row still publishing (ADR 0240). The draft never holds a blob URL. */
export type PendingNarrativeSound = {
  /** `site:{siteId}:{index}` or `trip:{index}`. */
  key: string
  label: string
  status: "uploading" | "failed"
  message?: string
}

export type PendingNarrativeSounds = Record<string, PendingNarrativeSound>

export function pendingAssetKey(siteId: string, kind: SiteAssetKind): string {
  return `${siteId}:${kind}`
}

export function pendingSoundKey(scope: "trip" | "site", index: number, siteId?: string): string {
  return scope === "trip" ? `trip:${index}` : `site:${siteId}:${index}`
}

export const ASSET_ACCEPT: Record<SiteAssetKind, string> = {
  image: "image/png,image/jpeg,image/webp,image/avif,image/gif",
  model: ".glb,model/gltf-binary",
}

export const SOUND_ACCEPT =
  "audio/mpeg,audio/mp3,audio/wav,audio/wave,audio/x-wav,audio/ogg,.mp3,.wav,.ogg"

function assetsUrl(kind?: StudioAssetKind): string {
  if (isMapsMode()) {
    const base = `${mapsApiBaseUrl()}/api/maps/assets`
    return kind ? `${base}?kind=${kind}` : base
  }
  return kind ? `${LOCAL_BASE}?kind=${kind}` : LOCAL_BASE
}

export async function fetchSiteAssetStatus(): Promise<SiteAssetStatus> {
  try {
    const res = await fetch(assetsUrl(), {
      headers: isMapsMode() ? undefined : STUDIO_HEADERS,
      credentials: isMapsMode() ? "include" : "same-origin",
    })
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { message?: string }
      return {
        configured: false,
        message: body.message ?? `Asset middleware returned HTTP ${res.status}.`,
      }
    }
    return (await res.json()) as SiteAssetStatus
  } catch (error) {
    return { configured: false, message: String(error) }
  }
}

export async function uploadSiteAsset(
  kind: StudioAssetKind,
  file: Blob,
): Promise<{ ok: true; url: string; reused: boolean } | { ok: false; message: string }> {
  try {
    const res = await fetch(assetsUrl(kind), {
      method: "POST",
      headers: {
        "Content-Type": "application/octet-stream",
        ...(isMapsMode() ? {} : STUDIO_HEADERS),
      },
      credentials: isMapsMode() ? "include" : "same-origin",
      body: file,
    })
    const body = (await res.json().catch(() => ({}))) as {
      url?: string
      reused?: boolean
      message?: string
    }
    if (res.ok && body.url) return { ok: true, url: body.url, reused: body.reused === true }
    return { ok: false, message: body.message ?? `HTTP ${res.status}` }
  } catch (error) {
    return { ok: false, message: String(error) }
  }
}

/** Unpublished art blocks Copy JSON and save: the map would ship without it. */
export function pendingAssetIssues(
  draft: TripMapInput,
  pending: PendingSiteAssets,
): TripMapIssue[] {
  return Object.values(pending).flatMap((asset): TripMapIssue[] => {
    const index = draft.sites.findIndex((s) => s.id === asset.siteId)
    if (index < 0) return []
    const name = draft.sites[index]?.name || asset.siteId
    const what = asset.kind === "image" ? "image" : "3D model"
    return [
      {
        severity: "error",
        code: asset.status === "uploading" ? "asset-uploading" : "asset-upload-failed",
        message:
          asset.status === "uploading"
            ? `${name}'s ${what} is still uploading.`
            : `${name}'s ${what} didn't publish: ${asset.message ?? "unknown error"}`,
        path: `sites.${index}.${asset.kind === "image" ? "imageUrl" : "model.url"}`,
        siteId: asset.siteId,
      },
    ]
  })
}

/** Unpublished narrative sounds block Copy JSON and save the same way as site art. */
export function pendingSoundIssues(pending: PendingNarrativeSounds): TripMapIssue[] {
  return Object.values(pending).map((sound) => ({
    severity: "error" as const,
    code: sound.status === "uploading" ? "asset-uploading" : "asset-upload-failed",
    message:
      sound.status === "uploading"
        ? `${sound.label} is still uploading.`
        : `${sound.label} didn't publish: ${sound.message ?? "unknown error"}`,
    path: sound.key,
  }))
}
