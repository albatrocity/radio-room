# 0272. Trip summary speech quotes

**Date:** 2026-12-18
**Status:** Accepted

## Context

A trip summary in the room export ([0219](0219-trip-timeline-room-export.md)) prints each stop's narrative as paragraphs. Spoken lines are the recap string from [0256](0256-trip-history-dialogue.md): `Name: ` plus the line. The Trip tab draws those lines as portrait bubbles. The export is the copy that gets published, and a published page can render a bubble only if the markdown still says who is speaking when the bubble component is absent.

## Decision

1. **Spoken lines are blockquotes.** `formatNarrativeBodies` writes a narrator line as a paragraph. A line with a speaker is a blockquote: the name in bold, then the line, with markdown in the line left as authored (`_hoping_`). An `https` portrait is a markdown image above the name. Otherwise the character's icon sits in front of the name. The `Name: ` prefix is not repeated inside the quote.
2. **The quote is the fallback.** A renderer that does not know about speech still shows a quote, the speaker's name, the portrait when there is one, and the line. The archive turns a blockquote of that shape into a `SpeechBubble`: portrait (image, else icon, else the name's first letter), the name, and the line in a bubble.
3. **Same lines as the Trip tab.** The summary uses `arrivalLines`, `elapsedLines`, and `departLines` when they were stored, and otherwise recovers speakers from the recap string against the map roster. A visit that was all narrator stays paragraphs. Fire times on those lines are [0273](0273-trip-summary-beat-timestamps.md).

## Consequences

- A published trip summary can show the same character bubbles as the Trip tab, and the markdown still reads as dialogue without that component.
- A character with no stored portrait and no match on the roster is still a named quote. The bubble uses the name's first letter.
- Only an `https` portrait URL is written. Any other `imageUrl` is left off the quote.

## See also

- [0219. Trip timeline in the room export](0219-trip-timeline-room-export.md)
- [0256. Trip history dialogue portraits](0256-trip-history-dialogue.md)
