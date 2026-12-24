import { spawn } from "node:child_process"
import { once } from "node:events"
import { describe, expect, test } from "vitest"
import { runningPid, stopWithBridge } from "./playerProcesses"

describe("stopWithBridge", () => {
  test("stops running players on exit and leaves finished ones alone", async () => {
    const before = process.listeners("exit")
    const running = stopWithBridge(spawn("sleep", ["30"]))
    const finished = stopWithBridge(spawn("true"))
    await once(finished, "exit")
    const hook = process.listeners("exit").find((l) => !before.includes(l))
    expect(hook).toBeDefined()

    const stopped = once(running, "exit")
    hook?.call(process, 0)
    expect(await stopped).toEqual([null, "SIGTERM"])
    expect(finished.exitCode).toBe(0)
  })
})

describe("runningPid", () => {
  test("is the process ID only while the player runs", async () => {
    expect(runningPid(null)).toBeNull()
    const child = spawn("sleep", ["30"])
    expect(runningPid(child)).toBe(child.pid)
    child.kill()
    await once(child, "exit")
    expect(child.pid).toBeDefined()
    expect(runningPid(child)).toBeNull()
  })
})
