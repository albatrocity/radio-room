# 0271. Trip exit polls appear once in the room export

**Date:** 2026-12-18
**Status:** Accepted

## Context

A road trip's pull-off and junction polls ([0213](0213-road-trips-v1.md), [0231](0231-trip-flow-and-branches.md)) are closed core polls, so the room export lists them under Polls with their tallies. The trip timeline ([0219](0219-trip-timeline-room-export.md)) already records the same decision: "Record Barn: stopped (9–5)", "Traffic Jam Reroute: take it (5–3)". Publishing both repeats every exit. Story-beat polls and incident choices are not those rows. A story beat stays a poll; an incident choice is its own timeline line and still belongs in Polls.

## Decision

1. **Exit polls are the two-option road-trip signs for a site pull-off or a junction.** `isTripExitPoll` matches `theme: "road-trip"` with two options and either the `JUNCTION` eyebrow or a pull-off / take-it footnote (`No votes = pull off`, `keep driving`, `take it`, `stay on the road`). Story beats (`STORY`) and incident choices do not match.
2. **The timeline owns them.** When `augmentRoomExport` includes the trip timeline, it returns those poll ids as `omitPollIds`. The export drops them from `polls` before JSON or Markdown is written, so the Polls section and the `polls` stat count only the polls that remain.
3. **No timeline, no omission.** Before departure, or when the augmentation returns nothing, those polls stay in the export. They would otherwise disappear with no timeline to carry the outcome.

## Consequences

- A published show lists an exit once, on the timeline, with its vote tally.
- Story polls and ordinary room polls are unchanged.
- The detailed option percentages for an exit live only in the timeline's won–lost note, not as a second poll card.
- JSON and Markdown stay in agreement: both omit the same ids.

## See also

- [0219. Trip timeline in the room export](0219-trip-timeline-room-export.md)
- [0216. Presentation themes](0216-presentation-themes.md)
