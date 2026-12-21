import { createHash, randomBytes, timingSafeEqual } from "crypto"
import type { Request, Response } from "express"
import { getPlatformAdminSession } from "@repo/auth/platformSession"
import type { AppContext } from "@repo/types"

const HANDOFF_TTL_SEC = 60
const COOKIE_NAMES = ["__Secure-better-auth.session_token", "better-auth.session_token"]

type HandoffRecord = {
  cookieName: string
  cookieValue: string
}

/** The console keeps a random verifier and sends only this hash through the browser. */
type StoredHandoff = HandoffRecord & { challenge: string }

const HEX_SHA256 = /^[a-f0-9]{64}$/

function verifierMatches(verifier: string, challenge: string): boolean {
  if (!HEX_SHA256.test(challenge)) return false
  const digest = createHash("sha256").update(verifier).digest()
  return timingSafeEqual(digest, Buffer.from(challenge, "hex"))
}

function handoffKey(code: string): string {
  return `console-auth:handoff:${code}`
}

export function serviceLinkFlags(status: { isAuthenticated?: boolean; accessToken?: string } | null) {
  return Boolean(status?.isAuthenticated)
}

export function readBetterAuthSessionCookie(req: Request): HandoffRecord | null {
  const cookies = (req.cookies ?? {}) as Record<string, string | undefined>
  for (const cookieName of COOKIE_NAMES) {
    const cookieValue = cookies[cookieName]
    if (cookieValue) return { cookieName, cookieValue }
  }
  return null
}

export function createConsoleAuthHandlers(context: AppContext) {
  return {
    handoff: async (req: Request, res: Response) => {
      const session = await getPlatformAdminSession(req)
      if (!session) {
        res.status(401).json({ error: "Unauthorized" })
        return
      }
      const challenge = typeof req.body?.challenge === "string" ? req.body.challenge : ""
      if (!HEX_SHA256.test(challenge)) {
        res.status(400).json({ error: "Start sign-in from the console" })
        return
      }
      const cookie = readBetterAuthSessionCookie(req)
      if (!cookie) {
        res.status(401).json({ error: "Unauthorized" })
        return
      }
      const code = randomBytes(24).toString("hex")
      await context.redis.pubClient.set(handoffKey(code), JSON.stringify({ ...cookie, challenge }), {
        EX: HANDOFF_TTL_SEC,
      })
      res.json({ code })
    },

    redeem: async (req: Request, res: Response) => {
      const code = typeof req.body?.code === "string" ? req.body.code.trim() : ""
      if (!/^[a-f0-9]{48}$/.test(code)) {
        res.status(400).json({ error: "Invalid code" })
        return
      }
      const verifier = typeof req.body?.verifier === "string" ? req.body.verifier : ""
      const raw = await context.redis.pubClient.getDel(handoffKey(code))
      if (!raw) {
        res.status(401).json({ error: "Invalid or expired code" })
        return
      }
      let record: StoredHandoff
      try {
        record = JSON.parse(raw) as StoredHandoff
      } catch {
        res.status(401).json({ error: "Invalid or expired code" })
        return
      }
      // getDel already spent the code, so a wrong verifier cannot be retried.
      if (
        !record.cookieName ||
        !record.cookieValue ||
        !verifierMatches(verifier, record.challenge ?? "")
      ) {
        res.status(401).json({ error: "Invalid or expired code" })
        return
      }
      res.cookie(record.cookieName, record.cookieValue, {
        httpOnly: true,
        sameSite: "lax",
        secure: record.cookieName.startsWith("__Secure-"),
        path: "/",
        maxAge: 7 * 24 * 60 * 60 * 1000,
      })
      res.json({ ok: true })
    },

    services: async (req: Request, res: Response) => {
      const session = await getPlatformAdminSession(req)
      if (!session) {
        res.status(401).json({ error: "Unauthorized" })
        return
      }
      const userId = session.user.id
      const linked = async (serviceName: string) => {
        const adapter = context.adapters.serviceAuth.get(serviceName)
        if (!adapter) return false
        const status = await adapter.getAuthStatus(userId)
        return serviceLinkFlags(status)
      }
      res.json({
        spotify: await linked("spotify"),
        tidal: await linked("tidal"),
      })
    },
  }
}
