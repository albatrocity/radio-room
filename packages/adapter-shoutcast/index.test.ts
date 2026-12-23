import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AppContext, JobRegistration } from "@repo/types"
import { mediaSource } from "./index"

const { findRoom } = vi.hoisted(() => ({ findRoom: vi.fn() }))
vi.mock("@repo/server/operations/data", () => ({ findRoom }))
vi.mock("@repo/server/lib/makeNowPlayingFromStationMeta", () => ({
  makeStableTrackId: () => "stable",
}))

describe("shoutcast polling", () => {
  let server: Server
  let url: string
  let station = { title: "", status: 1 }
  const submitMediaData = vi.fn()

  beforeEach(async () => {
    submitMediaData.mockReset()
    server = createServer((_req, res) => {
      res.end(
        `<SHOUTCASTSERVER><STREAMSTATS><STREAM id="1"><CURRENTLISTENERS>0</CURRENTLISTENERS>` +
          `<SONGTITLE>${station.title}</SONGTITLE><STREAMSTATUS>${station.status}</STREAMSTATUS>` +
          `<BITRATE>256</BITRATE></STREAM></STREAMSTATS></SHOUTCASTSERVER>`,
      )
    })
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done))
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })

  afterEach(() => new Promise((done) => server.close(done)))

  async function startPolling() {
    const scheduleJob = vi.fn()
    const context = { jobs: [], jobService: { scheduleJob } } as unknown as AppContext
    await mediaSource.onRoomCreated!({ roomId: "r1", userId: "u1", roomType: "radio", context })
    const job = scheduleJob.mock.calls[0]![0] as JobRegistration
    return () => job.handler({ api: { submitMediaData } as any, context })
  }

  it("tells a station that is on air without a title from one that is off air", async () => {
    findRoom.mockResolvedValue({ radioMetaUrl: url })
    const poll = await startPolling()
    station = { title: "", status: 1 }
    await poll()
    expect(submitMediaData).toHaveBeenLastCalledWith({ roomId: "r1", onAir: true })
    station = { title: "", status: 0 }
    await poll()
    expect(submitMediaData).toHaveBeenLastCalledWith({ roomId: "r1", onAir: false })
  })

  it("uses a metadata URL that was corrected after the room was created", async () => {
    station = { title: "Song | Artist | Album", status: 1 }
    const typo = "http://127.0.0.1:1"
    findRoom.mockResolvedValue({ radioMetaUrl: typo, mediaSourceConfig: { url: typo } })
    const poll = await startPolling()
    await poll()
    expect(submitMediaData.mock.lastCall![0].error).toBeTruthy()
    findRoom.mockResolvedValue({ radioMetaUrl: url, mediaSourceConfig: { url: typo } })
    await poll()
    expect(submitMediaData.mock.lastCall![0].submission).toMatchObject({
      title: "Song",
      artist: "Artist",
      album: "Album",
    })
  })
})
