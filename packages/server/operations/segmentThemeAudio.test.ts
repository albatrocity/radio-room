import { describe, it, expect, vi, beforeEach } from "vitest"
import {
  clearSegmentThemeAudio,
  resolveSegmentThemeAudioFormat,
  SegmentThemeAudioError,
  uploadSegmentThemeAudio,
} from "./segmentThemeAudio"

const m = vi.hoisted(() => ({
  findSegmentById: vi.fn(),
  setSegmentThemeAudioUrl: vi.fn(),
  ensureSegmentThemeAudioObject: vi.fn(),
  getAssetBucket: vi.fn(),
  getAssetCdnBaseUrl: vi.fn(),
  afterSegmentChanged: vi.fn(),
}))

vi.mock("../services/SchedulingService", () => ({
  findSegmentById: m.findSegmentById,
  setSegmentThemeAudioUrl: m.setSegmentThemeAudioUrl,
}))

vi.mock("../services/MediaObjectCache", () => ({
  ensureSegmentThemeAudioObject: m.ensureSegmentThemeAudioObject,
}))

vi.mock("../lib/assetEnv", () => ({
  getAssetBucket: m.getAssetBucket,
  getAssetCdnBaseUrl: m.getAssetCdnBaseUrl,
}))

vi.mock("./segmentChanged", () => ({
  afterSegmentChanged: m.afterSegmentChanged,
}))

describe("resolveSegmentThemeAudioFormat", () => {
  it("resolves supported MIME types and extensions", () => {
    expect(resolveSegmentThemeAudioFormat("audio/mpeg", "sting.mp3")).toEqual({
      ext: "mp3",
      mimeType: "audio/mpeg",
    })
    expect(resolveSegmentThemeAudioFormat("application/octet-stream", "intro.wav")).toEqual({
      ext: "wav",
      mimeType: "audio/wav",
    })
    expect(resolveSegmentThemeAudioFormat("audio/ogg; codecs=opus", "cue.ogg")).toEqual({
      ext: "ogg",
      mimeType: "audio/ogg",
    })
    expect(resolveSegmentThemeAudioFormat("audio/x-m4a", "cue.m4a")).toEqual({
      ext: "m4a",
      mimeType: "audio/mp4",
    })
    expect(resolveSegmentThemeAudioFormat("image/png", "pic.png")).toBeNull()
  })
})

describe("uploadSegmentThemeAudio & clearSegmentThemeAudio", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    m.getAssetBucket.mockReturnValue("assets-bucket")
    m.getAssetCdnBaseUrl.mockReturnValue("https://cdn.example.com")
    m.afterSegmentChanged.mockResolvedValue(undefined)
  })

  it("uploads audio to CDN and persists themeAudioUrl", async () => {
    const updated = {
      id: "seg-1",
      themeAudioUrl: "https://cdn.example.com/media/segments/audio/v1/abc.mp3",
    }
    m.findSegmentById.mockResolvedValue({ id: "seg-1" })
    m.ensureSegmentThemeAudioObject.mockResolvedValue({
      url: updated.themeAudioUrl,
      uploaded: true,
    })
    m.setSegmentThemeAudioUrl.mockResolvedValue(updated)

    const result = await uploadSegmentThemeAudio({
      context: undefined,
      segmentId: "seg-1",
      file: {
        buffer: Buffer.from("fake-mp3"),
        mimetype: "audio/mpeg",
        originalname: "theme.mp3",
      },
    })

    expect(result).toEqual(updated)
    expect(m.ensureSegmentThemeAudioObject).toHaveBeenCalledWith({
      buffer: Buffer.from("fake-mp3"),
      mimeType: "audio/mpeg",
      ext: "mp3",
    })
    expect(m.setSegmentThemeAudioUrl).toHaveBeenCalledWith("seg-1", updated.themeAudioUrl)
    expect(m.afterSegmentChanged).toHaveBeenCalledWith(undefined, "seg-1")
  })

  it("rejects unsupported file types with 415", async () => {
    m.findSegmentById.mockResolvedValue({ id: "seg-1" })

    await expect(
      uploadSegmentThemeAudio({
        context: undefined,
        segmentId: "seg-1",
        file: {
          buffer: Buffer.from("nope"),
          mimetype: "text/plain",
          originalname: "notes.txt",
        },
      }),
    ).rejects.toMatchObject({ status: 415, name: SegmentThemeAudioError.name })
  })

  it("clears themeAudioUrl", async () => {
    const cleared = { id: "seg-1", themeAudioUrl: null }
    m.setSegmentThemeAudioUrl.mockResolvedValue(cleared)

    const result = await clearSegmentThemeAudio({ context: undefined, segmentId: "seg-1" })

    expect(result).toEqual(cleared)
    expect(m.setSegmentThemeAudioUrl).toHaveBeenCalledWith("seg-1", null)
    expect(m.afterSegmentChanged).toHaveBeenCalledWith(undefined, "seg-1")
  })
})
