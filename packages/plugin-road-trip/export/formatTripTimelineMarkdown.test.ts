import { describe, expect, it } from "vitest"
import { mapSites, SAMPLE_TRIP_MAP, type TripMapInput } from "@repo/road-trip-map"
import { formatTripTimelineMarkdown } from "./formatTripTimelineMarkdown"
import { MIN, T0, TripSim } from "../trip/testSim"
import { installPart } from "../trip/incidents"
import { depart } from "../trip/transitions"
import { dispatch } from "../trip/flow"

/** The Phase 2 sample trip: no Mechanic and no scripted events. */
function baseline(): TripMapInput {
  const map = structuredClone(SAMPLE_TRIP_MAP)
  map.stops = map.stops.filter((site) => site.kind !== "site" || !site.services?.mechanic)
  map.stops = [...mapSites(map)]
  return map
}

describe("formatTripTimelineMarkdown", () => {
  it("renders the sample trip with its gas stop and Travelers", () => {
    const sim = new TripSim(baseline())
    sim.votes["record-store"] = { stop: 3, skip: 5 }
    sim.apply(depart)
    sim.runUntil(T0 + 30 * MIN)
    const markdown = formatTripTimelineMarkdown({
      map: sim.map,
      state: sim.state,
      log: sim.log,
      timeZone: "America/Chicago",
    })
    expect(markdown).toMatchInlineSnapshot(`
      "<h2 id=\"road-trip-timeline\"><a href=\"#road-trip-timeline\">Road Trip Timeline</a></h2>

      | | |
      |---|---|
      | Map | Concert Run (rev 1) |
      | Departed / arrived | 3:00 PM / 3:18 PM (target 3:18 PM, on time) |
      | Drive / parked | 12 min / 6 min |
      | Sites | 3 of 4 visited · 1 skipped · 0 mandatory |
      | Money | 108 coins · 1 gas stop |

      ### Timeline

      | Time | T+ | Mile | Event |
      |---|---|---|---|
      | 3:00 PM | 0:00 | 0.0 | 🚐 Departed |
      | 3:03 PM | 0:03 | 3.3 | 📀 Dusty Boots Records: skipped (5–3) |
      | 3:05 PM | 0:05 | 5.7 | ⛽ Low fuel (2.3 gal) |
      | 3:06 PM | 0:06 | 6.0 | ⛽ Gas 'n' Go: stopped (no votes, default) |
      | 3:06 PM | 0:06 | 6.0 | ⛽ Gas 'n' Go: 108 coins from 2 travelers, filled 13.5 gal |
      | 3:10 PM | 0:10 | 8.0 | 🍎 Farmers Market: stopped (no votes, default) |
      | 3:17 PM | 0:17 | 11.7 | ⛽ Low fuel (2.3 gal) |
      | 3:18 PM | 0:18 | 12.0 | 🏁 Arrived |

      ### Travelers

      | Listener | Coins paid | Parts |
      |---|---|---|
      | ada | 98 | — |
      | bo | 10 | — |

      ### Trip summary

      **⛽ Gas 'n' Go** · 3:06 PM — Two pumps, a humming ice machine, and a hand-lettered price sign.

      **🍎 Farmers Market** · 3:10 PM — A roadside stand with honey, peaches, and hand-lettered signs.

      **🎸 The Concert** · 3:18 PM — Lights, sound check, and a crowd waiting."
    `)
  })

  it("renders incidents, AAA, and installed parts", () => {
    const sim = new TripSim(SAMPLE_TRIP_MAP)
    sim.votes["record-store"] = { stop: 3, skip: 5 }
    sim.apply(installPart("aaa-card", { userId: "bo", name: "bo" }))
    sim.apply(depart)
    sim.runUntil(T0 + 30 * MIN)
    const markdown = formatTripTimelineMarkdown({
      map: sim.map,
      state: sim.state,
      log: sim.log,
      timeZone: "America/Chicago",
    })
    expect(markdown).toContain("| Incidents | 1 |")
    expect(markdown).toContain("| 3:15 PM | 0:15 | 9.0 | 🛞 Blown tire |")
    expect(markdown).toContain("💳 bo's AAA card covered it")
    expect(markdown).toContain("🛞 Blown tire cleared")
    expect(markdown).toContain("💳 bo installed AAA Card")
    expect(markdown).toContain("| bo | 10 | AAA Card |")
  })

  it("follows each visited site with its narrative, in visit order", () => {
    const map = baseline()
    const narrate = (id: string, narrative: string) => {
      const site = mapSites(map).find((s) => s.id === id)!
      site.beats = [
        ...(site.beats ?? []).filter((b) => b.at !== "arrival"),
        { at: "arrival", narrative },
      ]
    }
    narrate("farmers-market", "Peaches, still warm from the sun.")
    narrate("gas-n-go", "The pump clicks off at an even number.")
    narrate("record-store", "Driven past, so never posted.")
    mapSites(map).find((s) => s.id === "gas-n-go")!.beats = [
      ...(mapSites(map).find((s) => s.id === "gas-n-go")!.beats ?? []).filter(
        (b) => b.at !== "departure",
      ),
      { at: "departure", narrative: "The attendant waves you off." },
    ]
    const sim = new TripSim(map)
    sim.votes["record-store"] = { stop: 3, skip: 5 }
    sim.apply(depart)
    sim.runUntil(T0 + 30 * MIN)
    const markdown = formatTripTimelineMarkdown({
      map: sim.map,
      state: sim.state,
      log: sim.log,
      timeZone: "America/Chicago",
    })
    expect(markdown.slice(markdown.indexOf("### Trip summary"))).toBe(
      [
        "### Trip summary",
        "",
        "**⛽ Gas 'n' Go** · 3:06 PM — Two pumps, a humming ice machine, and a hand-lettered price sign.",
        "",
        "*3:06 PM* The pump clicks off at an even number.",
        "",
        "*3:08 PM* The attendant waves you off.",
        "",
        "**🍎 Farmers Market** · 3:10 PM — A roadside stand with honey, peaches, and hand-lettered signs.",
        "",
        "*3:10 PM* Peaches, still warm from the sun.",
        "",
        "**🎸 The Concert** · 3:18 PM — Lights, sound check, and a crowd waiting.",
      ].join("\n"),
    )
    expect(markdown).not.toContain("Driven past")
    expect(markdown).not.toContain("### Sites visited")
  })

  it("puts elapsed beats that fired between the arrival and departure prose", () => {
    const map = baseline()
    const gas = mapSites(map).find((s) => s.id === "gas-n-go")!
    gas.beats = [
      { at: "arrival", narrative: "The pump clicks off at an even number." },
      { at: 1, narrative: "The attendant slides a sticker across the counter." },
      { at: 10, narrative: "This beat never fires." },
      { at: "departure", narrative: "The attendant waves you off." },
    ]
    const sim = new TripSim(map)
    sim.votes["record-store"] = { stop: 3, skip: 5 }
    sim.apply(depart)
    sim.runUntil(T0 + 30 * MIN)
    const markdown = formatTripTimelineMarkdown({
      map: sim.map,
      state: sim.state,
      log: sim.log,
      timeZone: "America/Chicago",
    })
    const summary = markdown.slice(markdown.indexOf("**⛽ Gas 'n' Go**"))
    const farmers = summary.indexOf("**🍎 Farmers Market**")
    expect(summary.slice(0, farmers)).toBe(
      [
        "**⛽ Gas 'n' Go** · 3:06 PM — Two pumps, a humming ice machine, and a hand-lettered price sign.",
        "",
        "*3:06 PM* The pump clicks off at an even number.",
        "",
        "*3:07 PM* The attendant slides a sticker across the counter.",
        "",
        "*3:08 PM* The attendant waves you off.",
        "",
        "",
      ].join("\n"),
    )
    expect(markdown).not.toContain("This beat never fires.")
  })

  it("quotes spoken summary lines and leaves the narrator as prose", () => {
    const map = baseline()
    map.characters = [
      {
        id: "clerk",
        name: "Record Clerk",
        icon: "🎧",
        imageUrl: "https://cdn.example/clerk.png",
      },
    ]
    const gas = mapSites(map).find((s) => s.id === "gas-n-go")!
    gas.beats = [
      { at: "arrival", narrative: "Dusty bins tonight.", speaker: "clerk" },
      { at: "departure", narrative: "The attendant waves you off." },
    ]
    const sim = new TripSim(map)
    sim.votes["record-store"] = { stop: 3, skip: 5 }
    sim.apply(depart)
    sim.runUntil(T0 + 30 * MIN)
    const markdown = formatTripTimelineMarkdown({
      map: sim.map,
      state: sim.state,
      log: sim.log,
      timeZone: "America/Chicago",
    })
    expect(markdown).toContain(
      [
        "> ![Record Clerk](https://cdn.example/clerk.png)",
        ">",
        "> **Record Clerk** *3:06 PM*",
        ">",
        "> Dusty bins tonight.",
      ].join("\n"),
    )
    expect(markdown).toContain("*3:08 PM* The attendant waves you off.")
    expect(markdown).not.toContain("Record Clerk: Dusty")
  })

  it("records a solved challenge and queued track without answers", () => {
    const map = structuredClone(SAMPLE_TRIP_MAP)
    map.stops = map.stops.filter(
      (site) => site.kind !== "site" || (!site.services?.mechanic && !site.services?.gas),
    )
    map.stops = [...mapSites(map)]
    map.route.tanksPerTrip = 0.8
    const stand = mapSites(map).find((site) => site.id === "farmers-market")!
    stand.mandatory = true
    stand.parkMinutes = 2
    stand.beats = [
      {
        at: "arrival",
        outcomes: [
          {
            kind: "challenge",
            id: "troll-song",
            resolutions: [{ kind: "answer", acceptedAnswers: ["Space Oddity"] }],
            onSolve: {
              outcomes: [
                {
                  kind: "enqueue",
                  at: "next",
                  track: {
                    source: "spotify",
                    id: "abc",
                    title: "Space Oddity",
                    artist: "David Bowie",
                  },
                },
              ],
            },
          },
        ],
      },
    ]
    const sim = new TripSim(map)
    sim.apply(depart)
    sim.runUntil(T0 + 8 * MIN)
    sim.apply(
      dispatch({
        type: "CHALLENGE_SOLVED",
        target: { kind: "site", id: "farmers-market" },
        id: "troll-song",
        by: "ada",
        via: "answer",
      }),
    )
    const markdown = formatTripTimelineMarkdown({
      map: sim.map,
      state: sim.state,
      log: sim.log,
    })
    expect(markdown).toContain("Challenge opened")
    expect(markdown).toContain("Challenge solved")
    expect(markdown).toContain("Queued Space Oddity — David Bowie")
    expect(markdown).not.toContain("acceptedAnswers")
  })

  it("renders a trip that never departed", () => {
    const sim = new TripSim(baseline())
    const markdown = formatTripTimelineMarkdown({ map: sim.map, state: sim.state, log: [] })
    expect(markdown).toContain("| Departed / arrived | Not departed |")
    expect(markdown).toContain("| Sites | 0 of 4 visited · 0 skipped · 0 mandatory |")
    expect(markdown).not.toContain("| Money |")
    expect(markdown).not.toContain("### Travelers")
  })
})
