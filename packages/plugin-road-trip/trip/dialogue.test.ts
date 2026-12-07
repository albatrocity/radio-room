import { describe, expect, it } from "vitest"
import {
  SAMPLE_TRIP_MAP,
  type StoryBeat,
  type TripCharacter,
  type TripMapInput,
} from "@repo/road-trip-map"
import {
  beatNarrate,
  clientNarrativeLines,
  joinBeatNarratives,
  narrateMessageMeta,
} from "./helpers"
import { fireScripted, skipIncidentStep } from "./incidents"
import { TripSim } from "./testSim"
import { depart } from "./transitions"

const CLERK: TripCharacter = {
  id: "clerk",
  name: "Record Clerk",
  icon: "🎧",
  imageUrl: "https://cdn.example/clerk.png",
}

describe("beat dialogue (ADR 0254)", () => {
  it("bakes a speaker snapshot and ignores narrativeVariant", () => {
    const beat: StoryBeat = {
      at: "arrival",
      narrative: "Dusty bins tonight.",
      narrativeVariant: "site",
      speaker: "clerk",
    }
    expect(beatNarrate(beat, "📀", [CLERK])).toEqual({
      type: "narrate",
      body: "Dusty bins tonight.",
      speaker: { name: "Record Clerk", icon: "🎧", imageUrl: "https://cdn.example/clerk.png" },
    })
  })

  it("falls back to the site variant when the speaker id is unknown", () => {
    const beat: StoryBeat = {
      at: "arrival",
      narrative: "Hello?",
      narrativeVariant: "site",
      speaker: "ghost",
    }
    expect(beatNarrate(beat, "📀", [CLERK])).toEqual({
      type: "narrate",
      body: "Hello?",
      icon: "📀",
    })
  })

  it("maps a spoken narrate effect to dialogue meta", () => {
    expect(
      narrateMessageMeta({
        type: "narrate",
        body: "Hi.",
        speaker: { name: "Record Clerk", icon: "🎧" },
      }),
    ).toEqual({
      type: "dialogue",
      speaker: { name: "Record Clerk", icon: "🎧" },
    })
  })

  it("prefixes spoken lines in the recap join", () => {
    const beats: StoryBeat[] = [
      { at: "arrival", narrative: "The bins are dusty." },
      { at: "arrival", narrative: "Try the jazz crate.", speaker: "clerk" },
    ]
    expect(joinBeatNarratives(beats, [CLERK])).toBe(
      "The bins are dusty.\n\nRecord Clerk: Try the jazz crate.",
    )
  })

  it("keeps a stored speaker snapshot and recovers one from an older recap", () => {
    const stored = clientNarrativeLines(
      [{ text: "Hi.", speaker: { name: "Old Name", icon: "🎧" } }],
      "Old Name: Hi.",
      [{ ...CLERK, name: "New Name" }],
    )
    expect(stored).toEqual([{ text: "Hi.", speaker: { name: "Old Name", icon: "🎧" } }])

    expect(
      clientNarrativeLines(undefined, "The bins are dusty.\n\nBo Peep: Hello.\n\nBo: Just Bo.", [
        { id: "bo", name: "Bo", icon: "👋" },
        { id: "peep", name: "Bo Peep", icon: "🐑", imageUrl: "https://cdn.example/peep.png" },
      ]),
    ).toEqual([
      { text: "The bins are dusty." },
      {
        text: "Hello.",
        speaker: { name: "Bo Peep", icon: "🐑", imageUrl: "https://cdn.example/peep.png" },
      },
      { text: "Just Bo.", speaker: { name: "Bo", icon: "👋" } },
    ])

    expect(
      clientNarrativeLines([{ text: "The bins are dusty." }], "The bins are dusty.", [CLERK]),
    ).toBeUndefined()
  })

  it("posts spoken event-departure lines as dialogue and leaves narrator copy on the sign", () => {
    const map: TripMapInput = structuredClone(SAMPLE_TRIP_MAP)
    map.characters = [CLERK]
    map.events = [
      {
        id: "shoulder-wave",
        name: "Shoulder wave",
        icon: "👋",
        mile: 0,
        effect: { kind: "stop" },
        resolution: [{ kind: "wait", minutes: 1, label: "Waiting" }],
        beats: [
          { at: "departure", narrative: "Wave from the shoulder.", speaker: "clerk" },
          { at: "departure", narrative: "Traffic opens up." },
        ],
      },
    ]
    const sim = new TripSim(map)
    sim.apply(depart)
    expect(sim.apply(fireScripted("shoulder-wave"))).toBe(true)
    expect(sim.state.incident).toBeTruthy()
    while (sim.state.incident) {
      expect(sim.apply(skipIncidentStep)).toBe(true)
    }
    const spoken = sim.effects.find(
      ({ effect }) => effect.type === "narrate" && effect.body === "Wave from the shoulder.",
    )?.effect
    expect(spoken).toMatchObject({
      speaker: { name: "Record Clerk", icon: "🎧" },
    })
    const sign = sim.effects.find(
      ({ effect }) => effect.type === "sign" && effect.title === "Back on the road",
    )?.effect
    expect(sign).toMatchObject({ body: "Traffic opens up." })
    expect(sign && "body" in sign ? String(sign.body) : "").not.toContain("Wave from the shoulder")
  })
})
