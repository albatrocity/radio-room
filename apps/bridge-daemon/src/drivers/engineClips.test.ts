import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { EngineClips, type AudioEngineConfig } from "./engineClips"
import { UrlSidechain } from "./urlPlayback"

const URL_A = "https://example.com/a.mp3"

describe("clips on the audio engine", () => {
  let server: Server
  let dir: string
  let engine: AudioEngineConfig
  let calls: { method: string; path: string; body: unknown; token: string }[]
  let answers: { status?: number; body: object }[]
  const idle = { state: "stopped", progressMs: null, durationMs: null, observed: true, problem: null }

  beforeEach(async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    calls = []
    answers = []
    dir = mkdtempSync(join(tmpdir(), "lr-engine-clips-"))
    server = createServer(async (req, res) => {
      let raw = ""
      for await (const chunk of req) raw += chunk
      calls.push({
        method: req.method!,
        path: req.url!,
        body: raw ? JSON.parse(raw) : null,
        token: req.headers.authorization ?? "",
      })
      const next = answers.shift() ?? { body: idle }
      res.writeHead(next.status ?? 200).end(JSON.stringify(next.body))
    })
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
    engine = {
      url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      tokenFile: join(dir, "token"),
    }
    writeFileSync(engine.tokenFile, "first\n")
  })

  afterEach(() => {
    vi.restoreAllMocks()
    server.closeAllConnections()
    server.close()
    rmSync(dir, { recursive: true })
  })

  const sidechain = (get: () => AudioEngineConfig | undefined = () => engine) =>
    new UrlSidechain({
      getMpvPath: () => "/not/mpv",
      getDuckedAudioDevice: () => undefined,
      getEngine: get,
    })

  it("plays without a speech device and picks the player from duck", async () => {
    const clips = sidechain()
    expect(await clips.playUrl({ url: URL_A, duck: true })).toEqual({
      queued: true,
      mode: "replace",
      duck: true,
    })
    await clips.playUrl({ url: URL_A, mode: "enqueue", duck: false })
    expect(calls.map((c) => [c.method, c.path, c.body])).toEqual([
      ["POST", "/api/clips/ducked", { source: URL_A, enqueue: false }],
      ["POST", "/api/clips/dry", { source: URL_A, enqueue: true }],
    ])
  })

  it("sends transport to the ducked player", async () => {
    const clips = sidechain()
    await clips.pause()
    await clips.resume()
    await clips.seekTo(1234.6)
    await clips.stop()
    expect(calls.map((c) => c.path.replace("/api/clips/ducked/", ""))).toEqual([
      "pause",
      "resume",
      "seek",
      "stop",
    ])
    expect(calls[2]!.body).toEqual({ positionMs: 1235 })
  })

  it("reads the token again, because each engine launch has a new one", async () => {
    const clips = sidechain()
    await clips.getState()
    writeFileSync(engine.tokenFile, "second")
    await clips.getState()
    expect(calls.map((c) => c.token)).toEqual(["Bearer first", "Bearer second"])
  })

  it("passes a refusal on, so the server brings the music back", async () => {
    answers = [{ status: 409, body: { error: "The mixer has no audio device" } }]
    await expect(sidechain().playUrl({ url: URL_A, duck: true })).rejects.toThrow("no audio device")
  })

  it("reports nothing observed when the engine is gone or has not played", async () => {
    answers = [{ body: { ...idle, observed: false } }]
    expect((await sidechain().getState()).observed).toBe(false)
    server.closeAllConnections()
    await new Promise((r) => server.close(r))
    const clips = sidechain()
    expect(await clips.getState()).toMatchObject({ state: "stopped", observed: false })
    await expect(clips.playUrl({ url: URL_A, duck: true })).rejects.toThrow(/mixer is not running/)
    await expect(clips.pause()).resolves.toBeUndefined()
  })

  it("never sends the token to another computer", async () => {
    engine.url = "http://example.com"
    await expect(sidechain().playUrl({ url: URL_A, duck: true })).rejects.toThrow(/on this Mac/)
  })

  it("goes back to its own players when the mode changes", async () => {
    let used: AudioEngineConfig | undefined = engine
    const clips = sidechain(() => used)
    await clips.getState()
    used = undefined
    expect((await clips.getState()).observed).toBe(false)
    await expect(clips.playUrl({ url: URL_A, duck: true })).rejects.toThrow(/TTS audio device/)
    expect(calls).toHaveLength(1)
  })

  it("waits for speech to finish before the file can be deleted", async () => {
    const playing = { body: { ...idle, state: "playing" } }
    answers = [playing, playing, { body: { ...idle, state: "paused" } }]
    await new EngineClips("speech", () => engine).playFile("/tmp/a.aiff")
    expect(calls.map((c) => c.method)).toEqual(["POST", "GET", "GET"])
    expect(calls[0]!.body).toEqual({ source: "/tmp/a.aiff" })
  })

  it("refuses speech while the mixer has no audio device", async () => {
    answers = [{ body: { ...idle, ready: false } }, { body: { ...idle, ready: true } }]
    const speech = new EngineClips("speech", () => engine)
    await expect(speech.check()).rejects.toThrow(/no audio device/)
    await expect(speech.check()).resolves.toBeUndefined()
  })
})
