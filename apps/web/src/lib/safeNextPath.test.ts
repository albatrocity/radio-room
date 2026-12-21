import { describe, expect, it } from "vitest"
import { safeNextPath } from "./safeNextPath"

describe("safeNextPath", () => {
  it("keeps a path on this site, with its query", () => {
    expect(safeNextPath("/console-auth?challenge=abc")).toBe("/console-auth?challenge=abc")
  })

  it.each([
    "//evil.example",
    "/\\evil.example",
    "/\t/evil.example",
    "/x/..//evil.example",
    "https://evil.example",
    "javascript:alert(1)",
    "",
    undefined,
  ])("falls back for %j", (next) => {
    expect(safeNextPath(next)).toBe("/admin")
  })
})
