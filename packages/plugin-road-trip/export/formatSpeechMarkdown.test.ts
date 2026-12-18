import { describe, expect, it } from "vitest"
import { formatNarrativeBodies } from "./formatSpeechMarkdown"

describe("formatNarrativeBodies", () => {
  it("leaves narrator prose as paragraphs", () => {
    expect(
      formatNarrativeBodies([
        { text: "The van parks." },
        { text: "The attendant waves you off." },
      ]),
    ).toBe("The van parks.\n\nThe attendant waves you off.")
  })

  it("quotes a spoken line and keeps emphasis in the line", () => {
    expect(
      formatNarrativeBodies([
        {
          text: 'Really _hoping_ they play "Hay".',
          speaker: { name: "Bertie", icon: "🦇" },
        },
      ]),
    ).toBe(
      [
        "> 🦇 **Bertie**",
        ">",
        '> Really _hoping_ they play "Hay".',
      ].join("\n"),
    )
  })

  it("puts an https portrait above the name and leaves the icon off that line", () => {
    expect(
      formatNarrativeBodies([
        {
          text: "Dusty bins tonight.",
          speaker: {
            name: "Record Clerk",
            icon: "🎧",
            imageUrl: "https://cdn.example/clerk.png",
          },
        },
      ]),
    ).toBe(
      [
        "> ![Record Clerk](https://cdn.example/clerk.png)",
        ">",
        "> **Record Clerk**",
        ">",
        "> Dusty bins tonight.",
      ].join("\n"),
    )
  })

  it("quotes a speaker who has no portrait", () => {
    expect(
      formatNarrativeBodies([{ text: "Sup", speaker: { name: "Big Terry" } }]),
    ).toBe(["> **Big Terry**", ">", "> Sup"].join("\n"))
  })

  it("prints the fire time beside the name and before narrator prose", () => {
    const clock = (at: number) =>
      new Intl.DateTimeFormat("en-US", {
        hour: "numeric",
        minute: "2-digit",
        timeZone: "America/Chicago",
      }).format(at)
    const parked = Date.parse("2026-10-02T20:06:00.000Z")
    expect(
      formatNarrativeBodies(
        [
          {
            text: "Dusty bins tonight.",
            speaker: { name: "Record Clerk", icon: "🎧" },
            at: parked,
          },
          { text: "The attendant waves you off.", at: parked + 120_000 },
        ],
        clock,
      ),
    ).toBe(
      [
        "> 🎧 **Record Clerk** *3:06 PM*",
        ">",
        "> Dusty bins tonight.",
        "",
        "*3:08 PM* The attendant waves you off.",
      ].join("\n"),
    )
  })
})
