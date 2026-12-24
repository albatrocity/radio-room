import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { SpotifyDeviceHost } from "./spotifyDevice"

type State = { paused: boolean; position: number; duration: number; track_window: object } | null
const state = (id: string, paused: boolean, position = 0): State => ({
  paused,
  position,
  duration: 200_000,
  track_window: { current_track: { id, name: id, artists: [], album: { name: "" } } },
})

/** Bridge's device with a page that runs in Node, where `current` is what Spotify's player reports. */
async function setUp() {
  const player = { current: null as State, startsOnPlay: true, refreshes: -1 }
  const plays: { uris: string[]; position_ms: number }[] = []
  const exposed: Record<string, (...args: unknown[]) => void> = {}
  vi.stubGlobal("window", {
    __spotifyPlayer: {
      getCurrentState: async () => {
        if (player.current && !player.current.paused) player.current.position += 1000
        return player.current
      },
    },
    __spotifyRecreatePlayer: () => {
      setTimeout(() => exposed.__bridgeSpotifyReady!("dev"), 100)
      return true
    },
  })
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: { body?: string }) => {
      if (url.includes("/devices")) {
        return { ok: true, json: async () => ({ devices: [{ id: "dev", name: "Listening Room Bridge" }] }) }
      }
      if (url.includes("/player/play")) {
        const body = JSON.parse(init!.body!)
        plays.push(body)
        if (player.startsOnPlay) player.current = state(body.uris[0].split(":")[2], false, body.position_ms)
      }
      return { ok: true, status: 204, text: async () => "" }
    }),
  )
  const page = {
    chrome: null,
    isClosed: () => false,
    goto: async () => {
      // The first load is the start of the session.
      if (++player.refreshes > 0) player.current = null
      if (player.refreshes > 0) setTimeout(() => exposed.__bridgeSpotifyReady!("dev"), 100)
    },
    evaluate: async (fn: () => unknown) => fn(),
    exposeFunction: async (name: string, fn: (...args: unknown[]) => void) => void (exposed[name] = fn),
  }
  const device = new SpotifyDeviceHost(
    { openSpotifyPage: async () => page, close: async () => undefined } as never,
    { start: async () => "http://bridge.test" } as never,
    { requestAccessToken: async () => "t", advertiseDeviceId: () => undefined },
    "room",
    { publish: async () => undefined } as never,
  )
  await device.start()
  exposed.__bridgeSpotifyReady!("dev")
  await vi.advanceTimersByTimeAsync(500)
  return { device, player, plays, fail: () => exposed.__bridgeSpotifyError!("playback_error", "Playback error") }
}

describe("recovery from playback_error", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    for (const level of ["log", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {})
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it("plays the commanded track again when it is left loaded and paused", async () => {
    const { device, player, plays, fail } = await setUp()
    await device.prepare("spotify:track:next")
    player.current = state("next", true)
    fail()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(plays).toEqual([{ uris: ["spotify:track:next"], position_ms: 0 }])
    await device.stop()
  })

  it("plays the commanded track, not the last one that Spotify still shows", async () => {
    const { device, player, plays, fail } = await setUp()
    await device.prepare("next")
    player.current = state("previous", true)
    fail()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(plays[0]).toEqual({ uris: ["spotify:track:next"], position_ms: 0 })
    await device.stop()
  })

  it("continues from where the track stopped, also when the API does not name it", async () => {
    const { device, player, plays, fail } = await setUp()
    await device.prepare()
    player.current = state("song", true, 61_000)
    fail()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(plays).toEqual([{ uris: ["spotify:track:song"], position_ms: 61_000 }])
    await device.stop()
  })

  it("leaves a track alone that plays after the transfer", async () => {
    const { device, player, plays, fail } = await setUp()
    await device.prepare("next")
    player.current = state("next", false)
    fail()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(plays).toEqual([])
    await device.stop()
  })

  it("refreshes the page for the second try, and keeps the position", async () => {
    const { device, player, plays, fail } = await setUp()
    player.startsOnPlay = false
    await device.prepare("next")
    player.current = state("next", true, 61_000)
    fail()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(plays).toHaveLength(1)
    expect(player.refreshes).toBe(0)
    player.startsOnPlay = true
    await vi.advanceTimersByTimeAsync(20_000)
    expect(player.refreshes).toBe(1)
    expect(plays[1]).toEqual({ uris: ["spotify:track:next"], position_ms: 61_000 })
    expect(plays).toHaveLength(2)
    await device.stop()
  })

  it("stops when the DJ plays something else, and gives up after two tries", async () => {
    const first = await setUp()
    await first.device.prepare("next")
    first.player.current = state("next", true)
    first.fail()
    await vi.advanceTimersByTimeAsync(2_000)
    await first.device.prepare("other")
    await vi.advanceTimersByTimeAsync(20_000)
    expect(first.plays).toEqual([])
    await first.device.stop()

    const second = await setUp()
    second.player.startsOnPlay = false
    await second.device.prepare("next")
    second.player.current = state("next", true)
    second.fail()
    await vi.advanceTimersByTimeAsync(40_000)
    expect(second.plays).toHaveLength(2)
    expect(second.player.refreshes).toBeGreaterThanOrEqual(1)
    await second.device.stop()
  })

  describe("asked for by the DJ", () => {
    const reconnect = async (commanded: string | undefined, now: State, before?: (d: SpotifyDeviceHost) => void) => {
      const { device, player, plays } = await setUp()
      await device.prepare(commanded)
      player.current = now
      before?.(device)
      const done = device.reconnect()
      expect(device.reconnect(), "a second click joins the first").toBe(done)
      await vi.advanceTimersByTimeAsync(10_000)
      await expect(done).resolves.toBe("dev")
      await device.stop()
      expect(player.refreshes).toBe(1)
      return plays
    }

    it("plays on from the same place", async () => {
      const [play, ...more] = await reconnect("next", state("next", false, 61_000))
      expect(play!.uris).toEqual(["spotify:track:next"])
      expect(play!.position_ms).toBeGreaterThanOrEqual(61_000)
      expect(more).toEqual([])
    })

    it("starts a track that never started", async () => {
      expect(await reconnect("next", state("next", true))).toEqual([{ uris: ["spotify:track:next"], position_ms: 0 }])
    })

    it("leaves a paused track paused, and other sources alone", async () => {
      expect(await reconnect("next", state("next", true, 61_000))).toEqual([])
      expect(await reconnect("next", null, (d) => d.markOtherSourceActive())).toEqual([])
    })

    it("does not play a finished track again", async () => {
      const { device, player, plays } = await setUp()
      await device.prepare("last")
      player.current = state("last", false, 197_500)
      await vi.advanceTimersByTimeAsync(1_000)
      player.current = state("last", true)
      await vi.advanceTimersByTimeAsync(1_000)
      const done = device.reconnect()
      await vi.advanceTimersByTimeAsync(10_000)
      await done
      expect(plays).toEqual([])
      await device.stop()
    })

    it("says so when Spotify does not come back", async () => {
      const { device, player } = await setUp()
      player.current = state("next", true)
      vi.spyOn(device as unknown as { waitForReady: () => Promise<null> }, "waitForReady").mockResolvedValue(null)
      await expect(device.reconnect()).rejects.toThrow("did not connect again")
      await device.stop()
    })
  })
})
