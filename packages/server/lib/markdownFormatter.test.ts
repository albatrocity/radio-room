import { describe, it, expect } from "vitest"
import type { RoomExportData } from "@repo/types"
import { formatRoomExportAsMarkdown, yamlDoubleQuotedScalar } from "./markdownFormatter"

function minimalExport(overrides: Partial<RoomExportData> = {}): RoomExportData {
  return {
    exportedAt: "2025-12-15T18:30:00.000Z",
    room: {
      id: "room_1",
      title: "Magic Machine Listening Party",
      description: "Listening party to celebrate the Magic Machine release.",
      type: "radio",
      createdAt: "2025-01-01T00:00:00.000Z",
      creator: "user_1",
    },
    users: [],
    userHistory: [{ id: "u1", username: "a" } as any, { id: "u2", username: "b" } as any],
    playlist: [
      {
        track: {
          title: "Track A",
          artists: [{ title: "Artist A" }],
          album: { title: "Album A" },
        },
      },
      {
        track: {
          title: "Track B",
          artists: [{ title: "Artist B" }],
          album: { title: "Album B" },
        },
      },
    ] as any,
    chat: [{}, {}, {}] as any,
    queue: [],
    reactions: { message: {}, track: {} },
    polls: [],
    ...overrides,
  }
}

describe("yamlDoubleQuotedScalar", () => {
  it("escapes quotes, backslashes, and newlines", () => {
    expect(yamlDoubleQuotedScalar(`He said "hi"`)).toBe(`"He said \\"hi\\""`)
    expect(yamlDoubleQuotedScalar("a\\b")).toBe(`"a\\\\b"`)
    expect(yamlDoubleQuotedScalar("line1\nline2")).toBe(`"line1\\nline2"`)
  })
})

describe("formatRoomExportAsMarkdown frontmatter", () => {
  it("prepends YAML with stats and intro from export data", () => {
    const md = formatRoomExportAsMarkdown(minimalExport(), [], undefined, "room_1")
    expect(md.startsWith("---\n")).toBe(true)
    expect(md).toContain('title: "Magic Machine Listening Party"')
    expect(md).toContain("date: 2025-12-15")
    expect(md).toContain("description:")
    expect(md).toContain("stats:")
    expect(md).toContain("  tracks: 2")
    expect(md).toContain("  messages: 3")
    expect(md).toContain("  visitors: 2")
    expect(md).toContain("  polls: 0")
    expect(md).toContain("_2 tracks played • 3 messages • 2 unique visitors • 0 polls_")
    expect(md).toContain("*Exported on")
    expect(md).not.toContain("# Magic Machine")
  })

  it("omits description line when room has no description and none passed", () => {
    const base = minimalExport()
    const data: RoomExportData = {
      ...base,
      room: {
        id: base.room.id,
        title: base.room.title,
        type: base.room.type,
        createdAt: base.room.createdAt,
        creator: base.room.creator,
      },
    }
    const md = formatRoomExportAsMarkdown(data, [], undefined, "room_1")
    expect(md).not.toContain("\ndescription:")
  })

  it("adds playlist URLs and bullets when overrides include tidal and spotify", () => {
    const tidal = "https://tidal.com/playlist/abc"
    const spotify = "https://open.spotify.com/playlist/xyz"
    const md = formatRoomExportAsMarkdown(minimalExport(), [], undefined, "room_1", {
      frontmatter: {
        title: "Show Title",
        date: "2025-06-01",
        tidalPlaylist: tidal,
        spotifyPlaylist: spotify,
      },
    })
    expect(md).toContain(`tidalPlaylist: "${tidal}"`)
    expect(md).toContain(`spotifyPlaylist: "${spotify}"`)
    expect(md).toContain(`- [Tidal playlist](${tidal})`)
    expect(md).toContain(`- [Spotify playlist](${spotify})`)
  })

  it("formats closed polls with tallies and winners", () => {
    const md = formatRoomExportAsMarkdown(
      minimalExport({
        polls: [
          {
            poll: {
              id: "poll-1",
              roomId: "room_1",
              question: "Best genre?",
              options: [
                { id: "opt-a", label: "Rock" },
                { id: "opt-b", label: "Jazz" },
              ],
              status: "closed",
              settings: { hideRunningTotal: false },
              createdAt: 1_000,
              createdBy: "admin-1",
              publishedAt: 2_000,
              closedAt: 9_000,
              closesAt: null,
            },
            results: {
              pollId: "poll-1",
              totalVotes: 10,
              optionTallies: { "opt-a": 7, "opt-b": 3 },
              winners: ["opt-a"],
              closedAt: 9_000,
            },
          },
        ],
      }),
      [],
      undefined,
      "room_1",
    )

    expect(md).toContain('<h2 id="polls"><a href="#polls">Polls</a></h2>')
    expect(md).toContain("### Best genre?")
    expect(md).toContain("10 votes")
    expect(md).toContain("**Rock**: 7 (70%) 🏆")
    expect(md).toContain("**Jazz**: 3 (30%)")
    expect(md).toContain("  polls: 1")
    expect(md).toContain("1 poll")
  })
})

describe("formatRoomExportAsMarkdown Chicago timestamps", () => {
  // 2026-09-19T00:54:00.000Z === 7:54 PM CDT on Sep 18
  const chicagoEveningUtc = "2026-09-19T00:54:00.000Z"
  const chicagoEveningMs = Date.parse(chicagoEveningUtc)

  it("formats playlist, chat, and export times in America/Chicago", () => {
    const md = formatRoomExportAsMarkdown(
      minimalExport({
        exportedAt: chicagoEveningUtc,
        playlist: [
          {
            track: {
              title: "In CD",
              artists: [{ title: "Art Feynman" }],
              album: { title: "Be Good The Crazy Boys" },
            },
            addedAt: chicagoEveningMs,
            addedBy: { userId: "u1", username: "Ross", status: "participant" },
          },
        ] as any,
        chat: [
          {
            timestamp: chicagoEveningUtc,
            content: "howdy",
            user: { userId: "u1", username: "Ross", status: "participant" },
          },
        ] as any,
      }),
      [],
      undefined,
      "room_1",
    )

    expect(md).toContain("7:54 PM")
    expect(md).not.toContain("12:54 AM")
    expect(md).toContain("| Ross | 07:54 PM |")
    expect(md).toContain("**[07:54 PM] Ross:** howdy")
    expect(md).toContain("*Exported on Friday, September 18, 2026 at 07:54 PM*")
  })
})
