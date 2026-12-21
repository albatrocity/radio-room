import { describe, expect, it } from "vitest"
import { createSerialQueue } from "./serialQueue"

const tick = () => new Promise((resolve) => setTimeout(resolve, 5))

describe("createSerialQueue", () => {
  it("never overlaps tasks and keeps their order", async () => {
    const run = createSerialQueue()
    const log: string[] = []
    const task = (name: string) => async () => {
      log.push(`${name} start`)
      await tick()
      log.push(`${name} end`)
      return name
    }
    expect(await Promise.all([run(task("a")), run(task("b"))])).toEqual(["a", "b"])
    expect(log).toEqual(["a start", "a end", "b start", "b end"])
  })

  it("carries on after a failure and reports it to its own caller", async () => {
    const run = createSerialQueue()
    const failed = run(async () => {
      throw new Error("no room")
    })
    const next = run(async () => "ok")
    await expect(failed).rejects.toThrow("no room")
    await expect(next).resolves.toBe("ok")
  })
})
