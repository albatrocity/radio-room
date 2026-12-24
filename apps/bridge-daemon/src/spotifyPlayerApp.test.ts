import { afterEach, describe, expect, it, vi } from "vitest"
import { SpotifyDeviceHost } from "./spotifyDevice"
import { SpotifyPlayerApp, type SpotifyPage, type SpotifyPages } from "./spotifyPlayerApp"

/** A stand-in for the Mac program, which speaks the same lines and runs the page's code in Node. */
const FAKE = `
  const say = (o) => process.stdout.write(JSON.stringify(o) + "\\n")
  let calls = 0
  const replies = new Map()
  globalThis.window = globalThis
  require("node:readline").createInterface({ input: process.stdin }).on("line", async (line) => {
    const c = JSON.parse(line)
    if (c.op === "goto") return c.url.includes("die") ? process.exit(3) : say({ id: c.id, value: null, error: null })
    if (c.op === "expose") {
      globalThis[c.name] = (...a) => new Promise((ok, no) => {
        replies.set(++calls, (r) => (r.error ? no(new Error(r.error)) : ok(JSON.parse(r.value))))
        say({ event: "call", call: calls, name: c.name, args: JSON.stringify(a) })
      })
      return say({ id: c.id, value: null, error: null })
    }
    if (c.op === "answer") return replies.get(c.call)(c)
    try {
      const value = await eval("(" + c.function + ")")(...JSON.parse(c.args))
      say({ id: c.id, value: JSON.stringify(value ?? null), error: null })
    } catch (e) { say({ id: c.id, value: null, error: e.message }) }
  }).on("close", () => process.exit(0))
  say({ event: "sound", pid: 4242 })
  say({ event: "up" })
`
const fakePlayer = (code = FAKE) => new SpotifyPlayerApp(process.execPath, ["-e", code])

const open: SpotifyPages[] = []
afterEach(async () => {
  for (const pages of open.splice(0)) await pages.close()
  vi.restoreAllMocks()
})
function track<T extends SpotifyPages>(pages: T): T {
  open.push(pages)
  return pages
}

describe("SpotifyPlayerApp", () => {
  it("runs page code, and lets the page call Bridge", async () => {
    const player = track(fakePlayer())
    const page = await player.openSpotifyPage()
    expect(player.pid()).toBe(4242)
    expect(await page.evaluate((a: number, b: number) => a + b, 2, 3)).toBe(5)
    await page.exposeFunction("__double", async (n: number) => n * 2)
    await page.exposeFunction("__refuse", () => Promise.reject(new Error("no token")))
    // @ts-expect-error page context
    expect(await page.evaluate(() => window.__double(21))).toBe(42)
    // @ts-expect-error page context
    await expect(page.evaluate(() => window.__refuse())).rejects.toThrow("no token")
  })

  it("reports a player that ended, and starts another for the next page", async () => {
    const player = track(fakePlayer())
    const page = await player.openSpotifyPage()
    await expect(page.goto("http://127.0.0.1/die")).rejects.toThrow("ended (3)")
    expect(page.isClosed()).toBe(true)
    expect(player.pid()).toBeNull()
    await expect(page.evaluate(() => 1)).rejects.toThrow("not running")
    expect((await player.openSpotifyPage()).isClosed()).toBe(false)
    expect(player.pid()).toBe(4242)
  })

  it("closes its page at once", async () => {
    const player = track(fakePlayer())
    const page = await player.openSpotifyPage()
    await player.close()
    expect(page.isClosed()).toBe(true)
  })

  it("fails when the program is missing or says that it cannot play", async () => {
    await expect(track(new SpotifyPlayerApp("/no/such/player")).openSpotifyPage()).rejects.toThrow("ENOENT")
    const refuses = `console.log(JSON.stringify({ event: "failed", reason: "macOS changed" }))`
    await expect(track(fakePlayer(refuses)).openSpotifyPage()).rejects.toThrow("macOS changed")
  })
})

describe("SpotifyDeviceHost with a fallback", () => {
  function hostWith(player: SpotifyPages) {
    const functions = new Map<string, (...args: any[]) => unknown>()
    const page = {
      goto: vi.fn(async () => null),
      evaluate: vi.fn(async () => true),
      exposeFunction: vi.fn(async (name: string, fn: any) => void functions.set(name, fn)),
      isClosed: () => false,
    }
    const chrome = {
      openSpotifyPage: vi.fn(async () => page as unknown as SpotifyPage),
      close: vi.fn(async () => {}),
    }
    const host = new SpotifyDeviceHost(
      player,
      { start: async () => "http://127.0.0.1:1" } as any,
      { requestAccessToken: async () => "token", advertiseDeviceId: () => {} },
      "room",
      { publish: async () => {} } as any,
      () => {},
      chrome,
    )
    return { host, chrome, page }
  }

  it("uses Chrome when the app's player cannot start", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    const { host, chrome, page } = hostWith(track(new SpotifyPlayerApp("/no/such/player")))
    await host.start()
    expect(page.goto).toHaveBeenCalledWith("http://127.0.0.1:1/spotify.html", expect.anything())
    await host.stop()
    expect(chrome.close, "YouTube may still be using Chrome").not.toHaveBeenCalled()
  })

  it("uses Chrome when Spotify says that the web view cannot play", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    vi.spyOn(console, "error").mockImplementation(() => {})
    const player = track(fakePlayer())
    const opened = vi.spyOn(player, "openSpotifyPage")
    const { host, chrome, page } = hostWith(player)
    await host.start()
    expect(chrome.openSpotifyPage).not.toHaveBeenCalled()
    const own = await opened.mock.results[0]!.value
    void own
      .evaluate(() => {
        // @ts-expect-error page context
        return window.__bridgeSpotifyError("initialization_error", "no EME")
      })
      .catch(() => {})
    await vi.waitFor(() => expect(page.goto).toHaveBeenCalled())
    expect(own.isClosed()).toBe(true)
    await host.stop()
  })

  it("leaves Chrome closed, and stops its player, when all is well", async () => {
    const player = track(fakePlayer())
    const { host, chrome } = hostWith(player)
    await host.start()
    await host.stop()
    expect(chrome.openSpotifyPage).not.toHaveBeenCalled()
    expect(player.pid()).toBeNull()
  })
})
