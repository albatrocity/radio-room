import { spawn, type ChildProcess } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { createServer, type AddressInfo } from "node:net"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { afterEach, expect, it } from "vitest"

let bridge: ChildProcess | undefined
let home = ""

afterEach(async () => {
  if (bridge && bridge.exitCode === null) {
    const gone = new Promise((resolve) => bridge!.once("exit", resolve))
    bridge.kill("SIGKILL")
    await gone
  }
  if (home) rmSync(home, { recursive: true, force: true })
})

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo
      server.close(() => resolve(port))
    })
  })
}

// The real program with a home folder of its own, no sources, and no server to reach.
// The Mac app takes a Bridge whose status fails for one that is not running.
it("answers with its status before and after it links to a room", async () => {
  const port = await freePort()
  home = mkdtempSync(join(tmpdir(), "bridge-test-"))
  const dir = join(home, ".config", "listening-room-bridge")
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, "config.json"),
    JSON.stringify({
      httpListen: `127.0.0.1:${port}`,
      apiBaseUrl: `http://127.0.0.1:${await freePort()}`,
      deviceIngressSecret: "test",
      services: [],
    }),
  )
  const tsx = pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href
  bridge = spawn(
    process.execPath,
    ["--import", tsx, fileURLToPath(new URL("./index.ts", import.meta.url)), "serve"],
    // Nothing else from the environment, which could name a real server or room.
    { env: { PATH: process.env.PATH, HOME: home }, stdio: ["ignore", "pipe", "pipe"] },
  )
  let log = ""
  bridge.stdout?.on("data", (data) => (log += data))
  bridge.stderr?.on("data", (data) => (log += data))

  const status = async () => {
    const response = await fetch(`http://127.0.0.1:${port}/api/status`)
    return { code: response.status, body: await response.json() }
  }
  await expect.poll(() => status().catch(() => log), { timeout: 20_000 }).toMatchObject({
    code: 200,
    body: { connected: false, playingSource: null },
  })

  const linked = await fetch(`http://127.0.0.1:${port}/api/connect`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ roomId: "r1" }),
  })
  expect(linked.status, log).toBe(200)
  expect(await status()).toMatchObject({
    code: 200,
    body: { connected: true, roomId: "r1", playingSource: null },
  })
}, 40_000)
