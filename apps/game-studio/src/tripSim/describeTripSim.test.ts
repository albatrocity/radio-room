import { describe, expect, it } from "vitest"
import type { TripEffect, TripLogEntry } from "@repo/plugin-road-trip/sim"
import {
  buildSimTimeline,
  describeLogEntry,
  describeVanParts,
  soundEffectLabel,
} from "./describeTripSim"

describe("describeVanParts", () => {
  it("lists installed mods with who fitted them", () => {
    expect(describeVanParts([])).toBeNull()
    expect(
      describeVanParts([
        { emoji: "🛞", name: "Deluxe Tires", installedBy: "Mike" },
        { emoji: "🔥", name: "Turbocharger", installedBy: "ada" },
      ]),
    ).toBe("🛞 Deluxe Tires (Mike) · 🔥 Turbocharger (ada)")
  })
})

describe("describeLogEntry parts", () => {
  it("names who installed or removed a part", () => {
    expect(
      describeLogEntry({
        at: 1,
        mile: 0,
        kind: "part-installed",
        partId: "road-grip-tires",
        slot: "tires",
        userId: "story",
        name: "Mike",
      }),
    ).toBe("🔧 Mike installed Deluxe Tires")
    expect(
      describeLogEntry({
        at: 1,
        mile: 0,
        kind: "part-removed",
        partId: "road-grip-tires",
        slot: "tires",
        userId: "story",
        name: "Mike",
      }),
    ).toBe("🔧 Mike removed Deluxe Tires")
  })
})

describe("soundEffectLabel", () => {
  it("uses the last path segment of an https URL", () => {
    expect(soundEffectLabel("https://cdn.listeningroom.club/assets/maps/sounds/go.mp3")).toBe(
      "go.mp3",
    )
  })

  it("falls back when the URL is not absolute", () => {
    expect(soundEffectLabel("assets/maps/sounds/arrive.wav")).toBe("arrive.wav")
  })
})

describe("buildSimTimeline", () => {
  it("merges log, narrative, and sound in time order", () => {
    const log: TripLogEntry[] = [
      { at: 1_000, mile: 0, kind: "departed" },
      { at: 5_000, mile: 3.7, kind: "site", siteId: "a", name: "Records", phase: "stopped" },
      { at: 4_000, mile: 3, kind: "site", siteId: "a", name: "Records", phase: "revealed" },
    ]
    const effects: { at: number; effect: TripEffect }[] = [
      { at: 1_000, effect: { type: "sound", url: "https://cdn.example/go.mp3" } },
      {
        at: 5_000,
        effect: { type: "narrate", body: "The bins are dusty.", variant: "info" },
      },
      { at: 5_000, effect: { type: "sound", url: "https://cdn.example/arrive.mp3" } },
      { at: 5_000, effect: { type: "sign", variant: "info", title: "EXIT · RECORDS" } },
    ]
    expect(buildSimTimeline(log, effects)).toEqual([
      { kind: "log", at: 1_000, mile: 0, text: "🚐 Departed" },
      {
        kind: "sound",
        at: 1_000,
        url: "https://cdn.example/go.mp3",
        label: "go.mp3",
      },
      {
        kind: "log",
        at: 5_000,
        mile: 3.7,
        text: "🅿️ Pulled off at Records",
      },
      {
        kind: "narrate",
        at: 5_000,
        text: "The bins are dusty.",
        variant: "info",
      },
      {
        kind: "sound",
        at: 5_000,
        url: "https://cdn.example/arrive.mp3",
        label: "arrive.mp3",
      },
    ])
  })

  it("keeps spoken narrate effects as a speaker snapshot for the bubble UI", () => {
    expect(
      buildSimTimeline(
        [],
        [
          {
            at: 1_000,
            effect: {
              type: "narrate",
              body: "Try the jazz crate.",
              speaker: { name: "Record Clerk", icon: "🎧" },
            },
          },
        ],
      ),
    ).toEqual([
      {
        kind: "narrate",
        at: 1_000,
        text: "Try the jazz crate.",
        variant: "dialogue",
        speaker: { name: "Record Clerk", icon: "🎧" },
      },
    ])
  })
})
