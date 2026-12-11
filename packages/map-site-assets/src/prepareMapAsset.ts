import { createHash } from "node:crypto"
import { checkSound } from "./soundAsset"

export const SITE_KEY_PREFIX = "assets/maps/sites/"
export const SOUND_KEY_PREFIX = "assets/maps/sounds/"
export const MAX_INPUT_BYTES = 20 * 1024 * 1024
export const MAX_MODEL_BYTES = 2 * 1024 * 1024
export const IMAGE_MAX_EDGE = 1600
export const IMAGE_QUALITY = 82

const GLB_MAGIC = 0x46546c67

export type MapAssetKind = "image" | "model" | "sound"

export class MapAssetError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
    this.name = "MapAssetError"
  }
}

/** Resize to fit, apply EXIF rotation, and re-encode as WebP (sharp drops metadata by default). */
export async function processImage(input: Buffer): Promise<Buffer> {
  const { default: sharp } = await import("sharp")
  try {
    return await sharp(input)
      .rotate()
      .resize({
        width: IMAGE_MAX_EDGE,
        height: IMAGE_MAX_EDGE,
        fit: "inside",
        withoutEnlargement: true,
      })
      .webp({ quality: IMAGE_QUALITY })
      .toBuffer()
  } catch {
    throw new MapAssetError(
      400,
      "That file isn't an image sharp can read (PNG, JPEG, WebP, AVIF, GIF).",
    )
  }
}

/** GLB header: magic `glTF`, container version 2, declared length matching the file. */
export function checkGlb(input: Buffer): Buffer {
  if (input.length > MAX_MODEL_BYTES) {
    throw new MapAssetError(413, "3D models are limited to 2 MB; decimate or compress the GLB.")
  }
  if (input.length < 12 || input.readUInt32LE(0) !== GLB_MAGIC) {
    throw new MapAssetError(400, "That file isn't a binary glTF (.glb).")
  }
  if (input.readUInt32LE(4) !== 2) {
    throw new MapAssetError(400, "Only glTF 2.0 models are supported.")
  }
  if (input.readUInt32LE(8) !== input.length) {
    throw new MapAssetError(400, "The GLB header length doesn't match the file; it may be truncated.")
  }
  return input
}

export type PreparedMapAsset = {
  body: Buffer
  key: string
  contentType: string
  bytes: number
}

/**
 * Validate and normalize upload bytes, then build the content-addressed S3 key
 * (ADR 0218 / 0240). Callers HeadObject + PutObject themselves.
 */
export async function prepareMapAsset(
  kind: MapAssetKind,
  input: Buffer,
): Promise<PreparedMapAsset> {
  if (input.length === 0) throw new MapAssetError(400, "The upload was empty.")
  if (input.length > MAX_INPUT_BYTES) {
    throw new MapAssetError(413, `Uploads are limited to ${MAX_INPUT_BYTES / 1024 / 1024} MB.`)
  }

  let body: Buffer
  let ext: string
  let contentType: string
  let keyPrefix: string

  if (kind === "image") {
    body = await processImage(input)
    ext = "webp"
    contentType = "image/webp"
    keyPrefix = SITE_KEY_PREFIX
  } else if (kind === "model") {
    body = checkGlb(input)
    ext = "glb"
    contentType = "model/gltf-binary"
    keyPrefix = SITE_KEY_PREFIX
  } else {
    const sound = checkSound(input)
    if (!sound.ok) throw new MapAssetError(sound.status, sound.message)
    body = sound.body
    ext = sound.format.ext
    contentType = sound.format.contentType
    keyPrefix = SOUND_KEY_PREFIX
  }

  const key = `${keyPrefix}${createHash("sha256").update(body).digest("hex")}.${ext}`
  return { body, key, contentType, bytes: body.length }
}
