# 0273. Trip summary beat timestamps

**Date:** 2026-12-18
**Status:** Accepted

## Context

A trip summary ([0219](0219-trip-timeline-room-export.md), [0272](0272-trip-summary-speech-quotes.md)) lists each stop's story-beat lines in order. Spoken lines are blockquotes; narrator lines are paragraphs. Several beats can fire minutes apart while the van is parked ([0245](0245-story-beats.md)), but the export had no clock on those lines, so a later character message looked like it happened at the same moment as the arrival. The Trip tab already has the fire order; it does not need a clock.

## Decision

1. **Stamp the line when the beat posts.** `TripStoreNarrativeLine` gains an optional `at` (epoch ms). Arrival lines use the stop time, elapsed lines use the deliver time, and departure lines use the leave time. The joined `Name:` recap string is unchanged. The Trip tab ignores `at`.
2. **The export prints it.** A spoken quote puts `*8:53 PM*` after the name. A narrator paragraph puts the same italics at the front. The archive `SpeechBubble` shows that time beside the name; a page without the component still reads the emphasis. A line with no `at` (an old visit, or a recap recovered from `Name:`) stays unstamped.
3. **Stored lines win for the summary.** The formatter uses `arrivalLines` / `elapsedLines` / `departLines` whenever they exist, including narrator-only stops, so the fire time survives the export.

## Consequences

- A published trip summary shows when each beat fired, so gaps between character messages are visible.
- A departure time is the live leave time, which can differ from the site's authored `parkMinutes` when a gas fill or incident holds the van.
- Older exports and recovered recaps keep working without times.

## See also

- [0256. Trip history dialogue portraits](0256-trip-history-dialogue.md)
- [0272. Trip summary speech quotes](0272-trip-summary-speech-quotes.md)
- [0270. Elapsed beat recap](0270-elapsed-beat-recap.md)
