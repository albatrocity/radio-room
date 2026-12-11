import { describe, expect, it } from "vitest"
import { checkSound } from "./soundAsset"

describe("checkSound", () => {
  it("accepts an OggS header", () => {
    const body = Buffer.from("OggS....")
    const result = checkSound(body)
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.format.ext).toBe("ogg")
  })

  it("rejects an empty buffer", () => {
    const result = checkSound(Buffer.alloc(0))
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.status).toBe(400)
  })
})
