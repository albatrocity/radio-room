import { describe, expect, it } from "vitest"
import type { Poll } from "@repo/types"
import { isTripExitPoll } from "./tripExitPolls"

function poll(overrides: Partial<Poll> = {}): Poll {
  return {
    id: "poll-1",
    roomId: "room-1",
    question: "Dusty Boots Records in 2 miles: pull off?",
    options: [
      { id: "stop", label: "Pull off" },
      { id: "skip", label: "Keep driving" },
    ],
    status: "closed",
    settings: { hideRunningTotal: false },
    createdAt: 0,
    createdBy: "host",
    publishedAt: 0,
    closedAt: 1,
    closesAt: null,
    presentation: { theme: "road-trip", footnote: "No votes = keep driving" },
    ...overrides,
  }
}

describe("isTripExitPoll", () => {
  it("matches a pull-off sign and a junction vote", () => {
    expect(isTripExitPoll(poll())).toBe(true)
    expect(
      isTripExitPoll(
        poll({
          presentation: { theme: "road-trip", footnote: "No votes = pull off" },
        }),
      ),
    ).toBe(true)
    expect(
      isTripExitPoll(
        poll({
          question: "GPS is incessantly trying to reroute around traffic",
          presentation: {
            theme: "road-trip",
            eyebrow: "JUNCTION",
            footnote: "No votes = take it",
          },
        }),
      ),
    ).toBe(true)
  })

  it("leaves story beats, incident choices, and room polls in the Polls section", () => {
    expect(
      isTripExitPoll(
        poll({
          question: "Enter the Abandoned KMart?",
          presentation: {
            theme: "road-trip",
            eyebrow: "STORY",
            footnote: "No votes = Yes",
          },
        }),
      ),
    ).toBe(false)
    expect(
      isTripExitPoll(
        poll({
          presentation: {
            theme: "road-trip",
            variant: "warning",
            footnote: "No votes = Take the detour",
          },
        }),
      ),
    ).toBe(false)
    expect(isTripExitPoll(poll({ presentation: undefined }))).toBe(false)
    expect(
      isTripExitPoll(
        poll({
          options: [
            { id: "a", label: "A" },
            { id: "b", label: "B" },
            { id: "c", label: "C" },
          ],
          presentation: { theme: "road-trip", eyebrow: "JUNCTION" },
        }),
      ),
    ).toBe(false)
  })
})
