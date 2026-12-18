# 0270. Elapsed story beats in the trip recap

**Date:** 2026-12-18
**Status:** Accepted

## Context

[0245](0245-story-beats.md) lets a stop play beats on a clock while the van is parked. Those beats post to chat, including the ones that hand over a key or open a poll. The recap only stored arrival and departure prose (`arrivalNarrative`, `departNarrative`). A show export's trip summary therefore jumped from the greeting to the goodbye and left out everything that happened on the clock. Leaving early already drops beats that have not fired; the recap has no way to tell those apart from beats that did fire, unless it records them at fire time.

## Decision

1. **Record on fire.** When an elapsed site beat posts, `deliverBeat` appends its narrative to `SiteRuntime.elapsedNarrative` and its lines to `elapsedLines`, in fire order, joined the same way as arrival (`\n\n`, `Name: ` on spoken lines). A beat with no narrative adds nothing. A beat that never fires — left early, a failed `whenAt: "now"` check, a poll result that does not match — is absent. Giving a key the van already holds still posts nothing.
2. **Same readers.** `tripNarrative` emits an `elapsed` entry after the visit and before departure. The room export's trip summary prints it there. `buildTripStore` copies the string onto `TripStoreSite.elapsedNarrative`, and `elapsedNarrativeLines` when any line was spoken, and the Trip tab draws that block between arrival and departure.
3. **Event beats stay chat-only.** Elapsed beats on a trip event are not part of the site recap ([0256](0256-trip-history-dialogue.md) decision 3).
4. **Outcome copy stays chat-only.** A beat's own narrative is the recap line. Narration that an outcome adds (a key's found line, a sign) is not folded into `elapsedNarrative`, matching arrival and departure.

## Consequences

- The published trip summary includes the minute-beats that actually played.
- A show exported before this change does not have `elapsedNarrative` stored. Filling that summary means copying the beats from the map that the room's polls and stay prove fired.
- The Trip tab store grows by those lines. Clients that ignore the new fields still show arrival and departure.

## See also

- [0245. Unified story beats](0245-story-beats.md)
- [0256. Trip history dialogue portraits](0256-trip-history-dialogue.md)
- [0219. Trip timeline in the room export](0219-trip-timeline-room-export.md)
