import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { defaultNowPlayingPath, expandUserPath, resolveNowPlayingPath } from "./config"
import { formatAudioHijackNowPlaying, HandStartedTracks, NowPlayingPublisher } from "./nowPlaying"

describe("expandUserPath / resolveNowPlayingPath", () => {
  const home = "/Users/dj"

  it("expands ~/Now Playing.txt to the home directory", () => {
    expect(expandUserPath("~/Now Playing.txt", home)).toBe("/Users/dj/Now Playing.txt")
  })

  it("defaults to ~/Now Playing.txt (Audio Hijack / local-remote path)", () => {
    expect(defaultNowPlayingPath(home)).toBe("/Users/dj/Now Playing.txt")
    expect(resolveNowPlayingPath(undefined, home)).toBe("/Users/dj/Now Playing.txt")
    expect(resolveNowPlayingPath("  ", home)).toBe("/Users/dj/Now Playing.txt")
  })

  it("resolves a bare filename against home, not the daemon cwd", () => {
    expect(resolveNowPlayingPath("Now Playing.txt", home)).toBe("/Users/dj/Now Playing.txt")
  })

  it("keeps absolute paths", () => {
    expect(resolveNowPlayingPath("/tmp/Now Playing.txt", home)).toBe("/tmp/Now Playing.txt")
  })
})

describe("formatAudioHijackNowPlaying", () => {
  it("writes labeled fields Audio Hijack reads", () => {
    expect(formatAudioHijackNowPlaying({ title: "Song", artist: "Artist", album: "Album" })).toBe(
      "Title: Song\nArtist: Artist\nAlbum: Album\n",
    )
  })
})

describe("NowPlayingPublisher.writeFile", () => {
  const dirs: string[] = []

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  function publisher(filePath: string | (() => string)) {
    return new NowPlayingPublisher(async () => {}, filePath)
  }

  it("writes Title/Artist/Album lines", () => {
    const dir = mkdtempSync(join(tmpdir(), "np-"))
    dirs.push(dir)
    const path = join(dir, "Now Playing.txt")
    publisher(path).writeFile({ title: "Song", artist: "Artist", album: "LP" })
    expect(readFileSync(path, "utf8")).toBe("Title: Song\nArtist: Artist\nAlbum: LP\n")
  })

  it("does not wipe an existing file when title is empty", () => {
    const dir = mkdtempSync(join(tmpdir(), "np-"))
    dirs.push(dir)
    const path = join(dir, "Now Playing.txt")
    const pub = publisher(path)
    pub.writeFile({ title: "Keep Me" })
    pub.writeFile({ title: "  " })
    expect(readFileSync(path, "utf8")).toContain("Title: Keep Me")
  })
})

describe("NowPlayingPublisher current track", () => {
  const publisher = () =>
    new NowPlayingPublisher(async () => {}, join(mkdtempSync(join(tmpdir(), "np-")), "np.txt"))
  const song = (trackId: string) => ({
    title: `Song ${trackId}`,
    artist: "Artist",
    mediaSource: { type: "local", trackId },
  })

  it("reports the last published track until it is cleared", async () => {
    const pub = publisher()
    expect(pub.current()).toBeNull()
    await pub.publish("room", song("1"))
    expect(pub.current()).toEqual({ title: "Song 1", artist: "Artist", album: "" })
    pub.clear()
    expect(pub.current()).toBeNull()
  })

  it("keeps the new track when the previous one reports its end late", async () => {
    const pub = publisher()
    await pub.publish("room", song("1"))
    await pub.publish("room", song("2"))
    pub.clear("1")
    expect(pub.current()?.title).toBe("Song 2")
    pub.clear("2")
    expect(pub.current()).toBeNull()
  })

  it("reports the track even when the server cannot be told", async () => {
    const pub = new NowPlayingPublisher(
      async () => {
        throw new Error("offline")
      },
      join(mkdtempSync(join(tmpdir(), "np-")), "np.txt"),
    )
    await expect(pub.publish("room", song("1"))).rejects.toThrow("offline")
    expect(pub.current()?.title).toBe("Song 1")
  })
})

describe("HandStartedTracks", () => {
  const track = (trackId: string, title: string) => ({ trackId, title, artist: "Artist", album: "LP" })
  let post: ReturnType<typeof vi.fn>
  let nowPlaying: NowPlayingPublisher
  let tracks: HandStartedTracks
  const dir = mkdtempSync(join(tmpdir(), "np-"))

  beforeEach(() => {
    vi.useFakeTimers()
    post = vi.fn(async () => {})
    nowPlaying = new NowPlayingPublisher(post as never, join(dir, "Now Playing.txt"))
    tracks = new HandStartedTracks(nowPlaying, (t) => void nowPlaying.publish("r1", t))
  })
  afterEach(() => {
    vi.useRealTimers()
    rmSync(dir, { recursive: true, force: true })
  })

  function play(seconds: number, playing: ReturnType<typeof track> | null) {
    for (let i = 0; i < seconds; i++) {
      tracks.observe(playing)
      vi.advanceTimersByTime(1000)
    }
  }

  it("reports each song the DJ starts once", () => {
    play(10, track("a", "One"))
    expect(nowPlaying.current()).toEqual({ title: "One", artist: "Artist", album: "LP" })
    play(10, track("b", "Two"))
    expect(nowPlaying.current()?.title).toBe("Two")
    expect(post).toHaveBeenCalledTimes(2)
  })

  it("leaves a song the API reports to the API, before or after it is seen", () => {
    play(1, track("a", "One"))
    void nowPlaying.publish("r1", { title: "One (from search)" })
    play(10, track("a", "One"))
    void nowPlaying.publish("r1", { title: "Two" })
    play(10, track("b", "Two"))
    expect(post).toHaveBeenCalledTimes(2)
  })

  it("stays quiet about a pause, and reports a song resumed after another source", () => {
    play(5, track("a", "One"))
    play(5, null)
    play(5, track("a", "One"))
    expect(post).toHaveBeenCalledTimes(1)
    play(1, null)
    void nowPlaying.publish("r1", { title: "A local file" })
    play(5, track("a", "One"))
    expect(nowPlaying.current()?.title).toBe("One")
  })
})
