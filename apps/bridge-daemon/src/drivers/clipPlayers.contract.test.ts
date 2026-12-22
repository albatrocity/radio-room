/**
 * The same checks against Bridge's real mpv player and the real audio engine. Off by default, because
 * they need a Mac, Homebrew mpv (the one in the app rejects this test server's certificate), a release build of the engine, and an output device nobody listens to:
 *
 *   CLIP_CONTRACT_DEVICE="BlackHole 2ch" CLIP_CONTRACT_UID=BlackHole2ch_UID npm test -w bridge-daemon -- contract
 */
import { execFileSync, spawn, type ChildProcess } from "node:child_process"
import { createReadStream, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { createServer, type Server } from "node:https"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import type { ClipPlayer } from "./clipPlayer"
import type { DriverState } from "./Driver"
import { EngineClips } from "./engineClips"
import { UrlPlayback } from "./urlPlayback"
import { resolveMacBinary } from "../resolveMacBinary"

const { CLIP_CONTRACT_DEVICE: device, CLIP_CONTRACT_UID: uid } = process.env
const ENGINE = resolve(__dirname, "../../../audio-engine/target/release/audio-engine")
const PORT = 18795
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

let dir = ""
vi.mock("../config", () => ({ configDir: () => dir }))

function tone(seconds: number): Buffer {
  const frames = Math.round(48_000 * seconds)
  const wav = Buffer.alloc(44 + frames * 2)
  wav.write("RIFF", 0)
  wav.writeUInt32LE(36 + frames * 2, 4)
  wav.write("WAVEfmt ", 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(48_000, 24)
  wav.writeUInt32LE(96_000, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write("data", 36)
  wav.writeUInt32LE(frames * 2, 40)
  for (let i = 0; i < frames; i++) wav.writeInt16LE(Math.round(3000 * Math.sin(i / 17)), 44 + i * 2)
  return wav
}

describe.skipIf(!device || !uid).each(["mpv", "engine"] as const)("clip player on %s", (kind) => {
  let files: Server
  let engine: ChildProcess | undefined
  let mpv: UrlPlayback | undefined
  let player: ClipPlayer
  const url = (path: string) => `https://127.0.0.1:${(files.address() as AddressInfo).port}/${path}`
  const long = () => url("long.wav")
  const short = () => url("short.wav")

  async function until(ok: (s: DriverState) => boolean, ms = 4000) {
    const end = Date.now() + ms
    let state = await player.getState()
    while (!ok(state) && Date.now() < end) {
      await sleep(20)
      state = await player.getState()
    }
    expect(ok(state), JSON.stringify(state)).toBe(true)
    return state
  }
  const moving = () => until((s) => s.state === "playing" && (s.progressMs ?? 0) > 100)

  beforeAll(async () => {
    vi.spyOn(console, "log").mockImplementation(() => {})
    dir = mkdtempSync(join(tmpdir(), "lr-clips-"))
    const at = (name: string) => join(dir, name)
    writeFileSync(at("long.wav"), tone(4))
    writeFileSync(at("short.wav"), tone(0.8))
    writeFileSync(at("broken.mp3"), "this is not audio")
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=127.0.0.1", "-keyout", at("key.pem"), "-out", at("cert.pem")], { stdio: "ignore" })
    files = createServer({ key: readFileSync(at("key.pem")), cert: readFileSync(at("cert.pem")) }, async (req, res) => {
      const asked = new URL(req.url!, "https://x")
      const file = at(asked.pathname.slice(1))
      await sleep(Number(asked.searchParams.get("delay") ?? 0))
      if (!existsSync(file)) return res.writeHead(404).end()
      const size = statSync(file).size
      const range = /bytes=(\d+)-/.exec(req.headers.range ?? "")
      const start = Number(range?.[1] ?? 0)
      res.writeHead(range ? 206 : 200, {
        "accept-ranges": "bytes",
        "content-length": size - start,
        ...(range && { "content-range": `bytes ${start}-${size - 1}/${size}` }),
      })
      createReadStream(file, { start }).pipe(res)
    })
    await new Promise<void>((r) => files.listen(0, "127.0.0.1", r))

    const mpvPath = process.env.CLIP_CONTRACT_MPV ?? resolveMacBinary("mpv")
    if (kind === "mpv") {
      player = mpv = new UrlPlayback({ label: "url-ducked", getMpvPath: () => mpvPath, getAudioDevice: () => `coreaudio/${uid}` })
      return
    }
    writeFileSync(at("token"), "contract")
    writeFileSync(at("engine.json"), JSON.stringify({ monitor: device, strips: [{ input: 0 }] }))
    // Nothing listens at this Bridge address, so the engine captures no players.
    engine = spawn(ENGINE, ["--token-file", at("token"), "--state-file", at("engine.json"), "--listen", `127.0.0.1:${PORT}`, "--bridge", "http://127.0.0.1:1", "--mpv", mpvPath], { stdio: "ignore" })
    const clips = new EngineClips("ducked", () => ({ url: `http://127.0.0.1:${PORT}`, tokenFile: at("token") }))
    player = clips
    await vi.waitFor(() => clips.check(), { timeout: 10_000, interval: 100 })
  }, 20_000)

  afterAll(async () => {
    await mpv?.shutdown()
    engine?.kill()
    files.close()
    files.closeAllConnections()
    rmSync(dir, { recursive: true, force: true })
  })

  it("knows nothing before the first clip", async () => {
    expect(await player.getState()).toMatchObject({ state: "stopped", observed: false })
  })

  it("plays, pauses, seeks, and holds at the end", async () => {
    await player.play({ url: long() })
    expect((await player.getState()).state).toBe("playing")
    await moving()
    await player.pause()
    await sleep(100)
    const held = await player.getState()
    await sleep(300)
    expect(await player.getState()).toEqual(held)
    expect(held).toMatchObject({ state: "paused", durationMs: 4000 })

    await player.resume()
    await player.seekTo(3500)
    await until((s) => (s.progressMs ?? 0) >= 3500)
    const end = await until((s) => s.state !== "playing")
    expect(end.state).toBe("paused")
    expect(end.progressMs).toBeGreaterThan(3850)

    await player.seekTo(1000)
    await player.resume()
    const back = await until((s) => s.state === "playing" && (s.progressMs ?? 0) > 1100)
    expect(back.progressMs).toBeLessThan(2500)
  })

  it("starts a queued clip after the one before it, and after a failed one", async () => {
    await player.play({ url: short() })
    await player.play({ url: long(), mode: "enqueue" })
    await until((s) => s.durationMs === 4000 && s.state === "playing")
    await player.play({ url: url("missing.mp3") })
    await player.play({ url: long(), mode: "enqueue" })
    await until((s) => s.durationMs === 4000 && s.state === "playing" && (s.progressMs ?? 0) > 0)
  })

  it("starts an enqueued clip at once when the last one is held at its end", async () => {
    await player.play({ url: short() })
    await until((s) => s.state === "paused")
    await player.play({ url: long(), mode: "enqueue" })
    await until((s) => s.durationMs === 4000 && s.state === "playing")
  })

  it("replaces a clip", async () => {
    await player.play({ url: long() })
    await moving()
    await player.play({ url: short() })
    await until((s) => s.durationMs === 800)
  })

  it.each(["missing.mp3", "broken.mp3"])("reports %s as stopped", async (file) => {
    await player.play({ url: url(file) })
    await until((s) => s.state === "stopped")
  })

  it("reports a slow clip as playing while it loads", async () => {
    await player.play({ url: url("long.wav?delay=1200") })
    await sleep(500)
    expect((await player.getState()).state).toBe("playing")
    await moving()
  })

  it("stops", async () => {
    await player.play({ url: long() })
    await moving()
    await player.stop()
    await until((s) => s.state === "stopped")
  })
})
