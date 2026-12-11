import type { IncomingMessage, ServerResponse } from "node:http"
import type { Plugin } from "vite"
import { rejectStudioRequest } from "./studioRequestGuard"

const ROUTE = "/__studio/assets"
const MAX_INPUT_BYTES = 20 * 1024 * 1024
const SETUP_HINT =
  "Uploads need AWS credentials with the map-designer policy: set AWS_PROFILE (e.g. in apps/game-studio/.env.local) and run `aws sso login`."

export type SiteAssetsOptions = {
  bucket: string
  cdnBaseUrl: string
  region: string
  /** Named AWS profile; falls back to the SDK's default chain. */
  profile?: string
}

type MapAssetKind = "image" | "model" | "sound"

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

function isCredentialError(error: unknown): boolean {
  const name = (error as { name?: string }).name ?? ""
  return (
    name === "CredentialsProviderError" ||
    name === "ExpiredToken" ||
    name === "ExpiredTokenException" ||
    name === "InvalidAccessKeyId" ||
    name === "TokenProviderError" ||
    /credential|sso|token/i.test(String((error as Error).message ?? ""))
  )
}

async function readBody(req: IncomingMessage, max: number): Promise<Buffer> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += (chunk as Buffer).length
    if (size > max) throw new HttpError(413, `Uploads are limited to ${max / 1024 / 1024} MB.`)
    chunks.push(chunk as Buffer)
  }
  return Buffer.concat(chunks)
}

function sendJson(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status
  res.setHeader("Content-Type", "application/json")
  res.end(JSON.stringify(body))
}

/**
 * Dev-only middleware that publishes Trip Map site art and narrative sounds to
 * the asset CDN with the designer's own AWS credentials (ADR 0218, 0240, 0263).
 * Processing is shared with the admin API via `@repo/map-site-assets` (loaded
 * lazily so Vite's config can start without resolving that package's .ts).
 */
export function siteAssetsPlugin(options: SiteAssetsOptions): Plugin {
  const cdnBase = options.cdnBaseUrl.replace(/\/+$/, "")
  let clientPromise: Promise<import("@aws-sdk/client-s3").S3Client> | null = null
  const client = () => {
    clientPromise ??= import("@aws-sdk/client-s3").then(
      ({ S3Client }) =>
        new S3Client({
          region: options.region,
          ...(options.profile ? { profile: options.profile } : {}),
        }),
    )
    return clientPromise
  }

  const status = async () => {
    try {
      const s3 = await client()
      await s3.config.credentials()
      return { configured: true, cdnBaseUrl: cdnBase, bucket: options.bucket }
    } catch {
      return { configured: false, cdnBaseUrl: cdnBase, message: SETUP_HINT }
    }
  }

  const publish = async (kind: MapAssetKind, input: Buffer) => {
    const { prepareMapAsset, MapAssetError } = await import("@repo/map-site-assets")
    let prepared: Awaited<ReturnType<typeof prepareMapAsset>>
    try {
      prepared = await prepareMapAsset(kind, input)
    } catch (error) {
      if (error instanceof MapAssetError) {
        throw new HttpError(error.status, error.message)
      }
      throw error
    }
    const url = `${cdnBase}/${prepared.key}`
    const { HeadObjectCommand, PutObjectCommand } = await import("@aws-sdk/client-s3")
    const s3 = await client()
    try {
      await s3.send(new HeadObjectCommand({ Bucket: options.bucket, Key: prepared.key }))
      return { url, key: prepared.key, bytes: prepared.bytes, reused: true }
    } catch (error) {
      const code = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode
      if (code !== 404 && code !== 403) throw error
    }
    await s3.send(
      new PutObjectCommand({
        Bucket: options.bucket,
        Key: prepared.key,
        Body: prepared.body,
        ContentType: prepared.contentType,
        CacheControl: "public, max-age=31536000, immutable",
      }),
    )
    return { url, key: prepared.key, bytes: prepared.bytes, reused: false }
  }

  return {
    name: "game-studio-site-assets",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use(ROUTE, (req, res) => {
        void (async () => {
          try {
            const rejected = rejectStudioRequest(req)
            if (rejected) throw new HttpError(rejected.status, rejected.message)
            if (req.method === "GET") {
              sendJson(res, 200, await status())
              return
            }
            if (req.method !== "POST") {
              res.statusCode = 405
              res.end()
              return
            }
            const kind = new URL(req.url ?? "/", "http://studio").searchParams.get("kind")
            if (kind !== "image" && kind !== "model" && kind !== "sound") {
              throw new HttpError(400, "kind must be image, model, or sound.")
            }
            const input = await readBody(req, MAX_INPUT_BYTES)
            sendJson(res, 200, await publish(kind, input))
          } catch (error) {
            if (error instanceof HttpError) {
              sendJson(res, error.status, { message: error.message })
            } else if (isCredentialError(error)) {
              sendJson(res, 503, { message: SETUP_HINT })
            } else if (
              /^(ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT)$/.test(
                String((error as NodeJS.ErrnoException).code),
              )
            ) {
              sendJson(res, 502, {
                message: `Couldn't reach S3 (${(error as NodeJS.ErrnoException).code}); check your connection and try again.`,
              })
            } else if ((error as { name?: string }).name === "AccessDenied") {
              sendJson(res, 403, {
                message: `AWS denied the upload; your profile needs the map-designer policy on ${options.bucket}/assets/maps/.`,
              })
            } else {
              sendJson(res, 500, { message: String((error as Error).message ?? error) })
            }
          }
        })()
      })
    },
  }
}
