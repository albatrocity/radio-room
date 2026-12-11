import type { Request, Response } from "express"
import { HeadObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3"
import {
  MAX_INPUT_BYTES,
  MapAssetError,
  prepareMapAsset,
  type MapAssetKind,
} from "@repo/map-site-assets"
import { getAssetBucket, getAssetCdnBaseUrl } from "../lib/assetEnv"
import { getAssetS3Client } from "../lib/s3Presign"

function parseKind(value: unknown): MapAssetKind | null {
  if (value === "image" || value === "model" || value === "sound") return value
  return null
}

async function objectExists(bucket: string, key: string): Promise<boolean> {
  try {
    await getAssetS3Client().send(new HeadObjectCommand({ Bucket: bucket, Key: key }))
    return true
  } catch (e: unknown) {
    const err = e as { name?: string; $metadata?: { httpStatusCode?: number } }
    const status = err?.$metadata?.httpStatusCode
    if (err?.name === "NotFound" || status === 404 || status === 403) return false
    throw e
  }
}

/**
 * Admin publish for Trip Map site art (ADR 0263). Mount with `express.raw` before
 * `express.json()` so the body stays a Buffer.
 */
export async function publishMapAssetHandler(req: Request, res: Response) {
  try {
    const kind = parseKind(req.query.kind)
    if (!kind) {
      res.status(400).json({ message: "kind must be image, model, or sound." })
      return
    }

    const input = Buffer.isBuffer(req.body)
      ? req.body
      : Buffer.from(typeof req.body === "string" ? req.body : "")

    if (input.length > MAX_INPUT_BYTES) {
      res.status(413).json({
        message: `Uploads are limited to ${MAX_INPUT_BYTES / 1024 / 1024} MB.`,
      })
      return
    }

    const bucket = getAssetBucket()
    const cdnBase = getAssetCdnBaseUrl()
    const prepared = await prepareMapAsset(kind, input)
    const url = `${cdnBase}/${prepared.key}`

    if (await objectExists(bucket, prepared.key)) {
      res.json({ url, key: prepared.key, bytes: prepared.bytes, reused: true })
      return
    }

    await getAssetS3Client().send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: prepared.key,
        Body: prepared.body,
        ContentType: prepared.contentType,
        CacheControl: "public, max-age=31536000, immutable",
      }),
    )
    res.json({ url, key: prepared.key, bytes: prepared.bytes, reused: false })
  } catch (error) {
    if (error instanceof MapAssetError) {
      res.status(error.status).json({ message: error.message })
      return
    }
    if (error instanceof Error && /ASSET_S3_BUCKET|ASSET_CDN_BASE_URL/.test(error.message)) {
      res.status(503).json({ message: "Asset CDN is not configured on this server." })
      return
    }
    console.error("Error publishing map asset:", error)
    res.status(500).json({ message: "Failed to publish asset" })
  }
}

/** Status for the editor's upload UI when the API (not Vite) hosts publish. */
export async function mapAssetStatusHandler(_req: Request, res: Response) {
  try {
    const bucket = getAssetBucket()
    const cdnBaseUrl = getAssetCdnBaseUrl()
    res.json({ configured: true, cdnBaseUrl, bucket })
  } catch {
    res.json({
      configured: false,
      message: "Asset CDN is not configured on this server.",
    })
  }
}
