import type { Poll } from "@repo/types"

/**
 * Footnotes on site pull-off signs and junction votes. Story beats and
 * incident choices use a different "No votes = …" line (ADR 0271).
 */
const EXIT_POLL_FOOTNOTES = new Set([
  "No votes = pull off",
  "No votes = keep driving",
  "No votes = take it",
  "No votes = stay on the road",
])

/**
 * A site pull-off or junction poll. The trip timeline already records the
 * outcome, so the room export leaves it out of the Polls section.
 */
export function isTripExitPoll(poll: Pick<Poll, "options" | "presentation">): boolean {
  if (poll.presentation?.theme !== "road-trip" || poll.options.length !== 2) return false
  if (poll.presentation.eyebrow === "JUNCTION") return true
  return EXIT_POLL_FOOTNOTES.has(poll.presentation.footnote ?? "")
}
