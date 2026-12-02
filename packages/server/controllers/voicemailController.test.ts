import { describe, it, expect, vi, beforeEach } from "vitest"
import type { Request, Response } from "express"

const serviceMocks = vi.hoisted(() => ({
  listVoicemails: vi.fn(),
  hideVoicemail: vi.fn(),
}))

vi.mock("../services/VoicemailService", () => {
  class VoicemailBadRequestError extends Error {}
  class VoicemailNotFoundError extends Error {}
  class VoicemailForbiddenError extends Error {}
  class VoicemailRateLimitedError extends Error {}
  return {
    completeVoicemail: vi.fn(),
    createVoicemailPresign: vi.fn(),
    listVoicemails: serviceMocks.listVoicemails,
    hideVoicemail: serviceMocks.hideVoicemail,
    VoicemailBadRequestError,
    VoicemailNotFoundError,
    VoicemailForbiddenError,
    VoicemailRateLimitedError,
  }
})

import { VoicemailBadRequestError, VoicemailNotFoundError } from "../services/VoicemailService"
import { hideVoicemailAdminHandler, listVoicemailsAdminHandler } from "./voicemailController"

function mockRes() {
  const res = {
    statusCode: 200,
    body: undefined as unknown,
    status(code: number) {
      this.statusCode = code
      return this
    },
    json(payload: unknown) {
      this.body = payload
      return this
    },
  }
  return res as unknown as Response & { statusCode: number; body: unknown }
}

describe("listVoicemailsAdminHandler (ADR 0241)", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("passes from/to through and returns the service result", async () => {
    const payload = { from: "a", to: "b", truncated: false, items: [] }
    serviceMocks.listVoicemails.mockResolvedValueOnce(payload)
    const res = mockRes()

    await listVoicemailsAdminHandler(
      {
        query: { from: "2026-11-01T00:00:00.000Z", to: "2026-11-30T00:00:00.000Z" },
      } as unknown as Request,
      res,
    )

    expect(serviceMocks.listVoicemails).toHaveBeenCalledWith({
      from: "2026-11-01T00:00:00.000Z",
      to: "2026-11-30T00:00:00.000Z",
    })
    expect(res.statusCode).toBe(200)
    expect(res.body).toEqual(payload)
  })

  it("uses empty strings when from/to are missing so the service rejects them", async () => {
    serviceMocks.listVoicemails.mockRejectedValueOnce(
      new VoicemailBadRequestError("from is required"),
    )
    const res = mockRes()

    await listVoicemailsAdminHandler({ query: {} } as unknown as Request, res)

    expect(serviceMocks.listVoicemails).toHaveBeenCalledWith({ from: "", to: "" })
    expect(res.statusCode).toBe(400)
    expect(res.body).toEqual({ error: "from is required" })
  })

  it("maps unexpected failures to 500", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    serviceMocks.listVoicemails.mockRejectedValueOnce(new Error("db down"))
    const res = mockRes()

    await listVoicemailsAdminHandler({ query: { from: "a", to: "b" } } as unknown as Request, res)

    expect(res.statusCode).toBe(500)
    expect(res.body).toEqual({ error: "Voicemail request failed" })
  })
})

describe("hideVoicemailAdminHandler (ADR 0241)", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("hides the row and returns ok", async () => {
    serviceMocks.hideVoicemail.mockResolvedValueOnce(undefined)
    const res = mockRes()

    await hideVoicemailAdminHandler({ params: { id: "vm-1" } } as unknown as Request, res)

    expect(serviceMocks.hideVoicemail).toHaveBeenCalledWith("vm-1")
    expect(res.statusCode).toBe(200)
    expect(res.body).toEqual({ ok: true })
  })

  it("returns 404 when the voicemail does not exist", async () => {
    serviceMocks.hideVoicemail.mockRejectedValueOnce(
      new VoicemailNotFoundError("Voicemail not found"),
    )
    const res = mockRes()

    await hideVoicemailAdminHandler({ params: { id: "missing" } } as unknown as Request, res)

    expect(res.statusCode).toBe(404)
    expect(res.body).toEqual({ error: "Voicemail not found" })
  })
})
