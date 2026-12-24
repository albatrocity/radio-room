import { afterEach, describe, expect, it } from "vitest"
import { applyEnvOverrides, serializeConfig, type BridgeDaemonConfig } from "./config"

function baseConfig(overrides: Partial<BridgeDaemonConfig> = {}): BridgeDaemonConfig {
  return {
    apiBaseUrl: "http://127.0.0.1:3000",
    deviceIngressSecret: "",
    httpListen: "127.0.0.1:18766",
    services: ["youtube", "local"],
    chrome: {
      executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      debuggingPort: 9222,
    },
    tidal: {
      executablePath: "/Applications/TIDAL.app/Contents/MacOS/TIDAL",
      debuggingPort: 9223,
    },
    navidrome: {
      url: "http://127.0.0.1:4533",
      username: "",
      password: "",
      publicUrlTagPriority: ["wcom"],
    },
    mpv: { path: "mpv" },
    tts: {},
    nowPlayingFormat: "{title} | {artist} | {album}",
    ...overrides,
  } as BridgeDaemonConfig
}

describe("applyEnvOverrides now playing path", () => {
  const prev = process.env.BRIDGE_NOW_PLAYING_PATH

  afterEach(() => {
    if (prev === undefined) delete process.env.BRIDGE_NOW_PLAYING_PATH
    else process.env.BRIDGE_NOW_PLAYING_PATH = prev
  })

  it("fills nowPlayingPath from BRIDGE_NOW_PLAYING_PATH when unset", () => {
    process.env.BRIDGE_NOW_PLAYING_PATH = "~/Now Playing.txt"
    const next = applyEnvOverrides(baseConfig())
    expect(next.nowPlayingPath).toBe("~/Now Playing.txt")
  })

  it("does not override an explicit bridge config path", () => {
    process.env.BRIDGE_NOW_PLAYING_PATH = "~/Now Playing.txt"
    const next = applyEnvOverrides(baseConfig({ nowPlayingPath: "/tmp/custom.txt" }))
    expect(next.nowPlayingPath).toBe("/tmp/custom.txt")
  })
})

describe("audio engine", () => {
  const engine = { url: "http://127.0.0.1:18767", tokenFile: "/tmp/engine.token" }

  afterEach(() => {
    delete process.env.BRIDGE_AUDIO_ENGINE_URL
    delete process.env.BRIDGE_AUDIO_ENGINE_TOKEN_FILE
  })

  it("is used only when the environment names it", () => {
    process.env.BRIDGE_AUDIO_ENGINE_URL = engine.url
    expect(applyEnvOverrides(baseConfig()).audioEngine).toBeUndefined()
    process.env.BRIDGE_AUDIO_ENGINE_TOKEN_FILE = engine.tokenFile
    expect(applyEnvOverrides(baseConfig()).audioEngine).toEqual(engine)
  })

  it("is ignored when an earlier version saved it", () => {
    expect(applyEnvOverrides(baseConfig({ audioEngine: engine })).audioEngine).toBeUndefined()
  })

  it("is never saved, and neither is the Spotify player", () => {
    const saved = JSON.parse(
      serializeConfig(baseConfig({ audioEngine: engine, spotifyPlayer: "/App/Player", daemonId: "d1" })),
    )
    expect(saved).not.toHaveProperty("audioEngine")
    expect(saved).not.toHaveProperty("spotifyPlayer")
    expect(saved.daemonId).toBe("d1")
  })
})
