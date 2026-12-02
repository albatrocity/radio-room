import { describe, expect, it } from "vitest"

import {
  DEFAULT_WINDOW_DAYS,
  defaultVoicemailWindow,
  formatDurationMs,
  formatRelative,
  fromDatetimeLocal,
  isValidVoicemailWindow,
  toDatetimeLocal,
} from "./format"

describe("voicemail inbox format helpers", () => {
  it("round-trips a local datetime", () => {
    const d = new Date(2026, 10, 30, 9, 5)
    expect(toDatetimeLocal(d)).toBe("2026-11-30T09:05")
    expect(fromDatetimeLocal("2026-11-30T09:05")?.getTime()).toBe(d.getTime())
  })

  it("rejects empty and invalid datetime input", () => {
    expect(fromDatetimeLocal("")).toBeNull()
    expect(fromDatetimeLocal("nope")).toBeNull()
  })

  it("defaults to the last 30 days", () => {
    const now = new Date("2026-11-30T12:00:00Z")
    const w = defaultVoicemailWindow(now)
    expect(w.to.getTime()).toBe(now.getTime())
    expect(now.getTime() - w.from.getTime()).toBe(DEFAULT_WINDOW_DAYS * 24 * 60 * 60 * 1000)
    expect(isValidVoicemailWindow(w.from, w.to)).toBe(true)
  })

  it("flags an inverted window", () => {
    const a = new Date("2026-11-30T12:00:00Z")
    expect(isValidVoicemailWindow(a, a)).toBe(false)
  })

  it("formats durations", () => {
    expect(formatDurationMs(0)).toBe("0:00")
    expect(formatDurationMs(NaN)).toBe("0:00")
    expect(formatDurationMs(65_400)).toBe("1:05")
  })

  it("formats relative times", () => {
    const now = new Date("2026-11-30T12:00:00Z").getTime()
    expect(formatRelative("2026-11-30T11:59:30Z", now)).toBe("30s ago")
    expect(formatRelative("2026-11-30T11:30:00Z", now)).toBe("30m ago")
    expect(formatRelative("2026-11-30T06:00:00Z", now)).toBe("6h ago")
    expect(formatRelative("2026-11-20T12:00:00Z", now)).toBe("10d ago")
    expect(formatRelative("garbage", now)).toBe("garbage")
  })
})
