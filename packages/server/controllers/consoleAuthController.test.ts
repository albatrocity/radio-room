import { createHash } from "crypto"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Request, Response } from "express"
import type { AppContext } from "@repo/types"
import {
  createConsoleAuthHandlers,
  readBetterAuthSessionCookie,
  serviceLinkFlags,
} from "./consoleAuthController"

const { getPlatformAdminSession } = vi.hoisted(() => ({ getPlatformAdminSession: vi.fn() }))
vi.mock("@repo/auth/platformSession", () => ({ getPlatformAdminSession }))

function fakeRes() {
  const res = { statusCode: 200, body: undefined as any, cookie: vi.fn() } as any
  res.status = (code: number) => {
    res.statusCode = code
    return res
  }
  res.json = (body: unknown) => {
    res.body = body
    return res
  }
  return res as Response & { statusCode: number; body: any; cookie: ReturnType<typeof vi.fn> }
}

describe("console sign-in handoff", () => {
  const verifier = "a-random-verifier"
  const challenge = createHash("sha256").update(verifier).digest("hex")
  let store: Map<string, string>
  let set: ReturnType<typeof vi.fn>
  let handlers: ReturnType<typeof createConsoleAuthHandlers>

  beforeEach(() => {
    store = new Map()
    set = vi.fn(async (key: string, value: string, _options: { EX: number }) => {
      store.set(key, value)
    })
    const getDel = vi.fn(async (key: string) => {
      const value = store.get(key) ?? null
      store.delete(key)
      return value
    })
    getPlatformAdminSession.mockResolvedValue({ user: { id: "admin-1" } })
    handlers = createConsoleAuthHandlers({
      redis: { pubClient: { set, getDel } },
    } as unknown as AppContext)
  })

  async function handoff(body: unknown = { challenge }) {
    const res = fakeRes()
    const cookies = { "better-auth.session_token": "token.signature" }
    await handlers.handoff({ body, cookies } as unknown as Request, res)
    return res
  }

  async function redeem(body: unknown) {
    const res = fakeRes()
    await handlers.redeem({ body } as Request, res)
    return res
  }

  it("gives the session cookie to the app that started sign-in", async () => {
    const { code } = (await handoff()).body
    const res = await redeem({ code, verifier })
    expect(res.statusCode).toBe(200)
    expect(res.cookie).toHaveBeenCalledWith(
      "better-auth.session_token",
      "token.signature",
      expect.objectContaining({ httpOnly: true, secure: false }),
    )
  })

  it("expires the code after 60 seconds", async () => {
    await handoff()
    expect(set.mock.calls[0]?.[2]).toEqual({ EX: 60 })
  })

  it("accepts a code only once", async () => {
    const { code } = (await handoff()).body
    await redeem({ code, verifier })
    const second = await redeem({ code, verifier })
    expect(second.statusCode).toBe(401)
    expect(second.cookie).not.toHaveBeenCalled()
  })

  it("refuses a wrong or missing verifier and spends the code", async () => {
    for (const wrong of [{ verifier: "other" }, {}]) {
      const { code } = (await handoff()).body
      const res = await redeem({ code, ...wrong })
      expect(res.statusCode).toBe(401)
      expect(res.cookie).not.toHaveBeenCalled()
      expect((await redeem({ code, verifier })).statusCode).toBe(401)
    }
  })

  it("refuses a handoff without a challenge or an admin session", async () => {
    expect((await handoff({})).statusCode).toBe(400)
    getPlatformAdminSession.mockResolvedValue(null)
    expect((await handoff()).statusCode).toBe(401)
    expect(store.size).toBe(0)
  })
})

describe("readBetterAuthSessionCookie", () => {
  it("prefers the secure Better Auth cookie when both are present", () => {
    const req = {
      cookies: {
        "better-auth.session_token": "plain",
        "__Secure-better-auth.session_token": "secure",
      },
    } as unknown as Request
    expect(readBetterAuthSessionCookie(req)).toEqual({
      cookieName: "__Secure-better-auth.session_token",
      cookieValue: "secure",
    })
  })

  it("returns null when no Better Auth cookie is present", () => {
    const req = { cookies: {} } as unknown as Request
    expect(readBetterAuthSessionCookie(req)).toBeNull()
  })
})

describe("serviceLinkFlags", () => {
  it("reports linked from isAuthenticated and ignores any access token field", () => {
    expect(serviceLinkFlags({ isAuthenticated: true, accessToken: "secret" })).toBe(true)
    expect(serviceLinkFlags({ isAuthenticated: false, accessToken: "secret" })).toBe(false)
    expect(serviceLinkFlags(null)).toBe(false)
  })
})
