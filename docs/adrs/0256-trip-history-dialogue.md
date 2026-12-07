# 0256. Trip history dialogue portraits

**Date:** 2026-12-07
**Status:** Accepted

## Context

[0254](0254-site-dialogue.md) posts character speech as chat bubbles and keeps the Trip tab recap as one string, with spoken lines prefixed `Name: `. That string is what the Trip tab history renders, so a spoken line has no portrait even though the character has an `imageUrl` or `icon`. The joined string is still what markdown export and older clients read.

## Decision

1. **Record lines when the beats post.** Arrival and departure each store `arrivalLines` / `departLines` on the site runtime: the line text, plus a baked speaker snapshot (`name`, optional `icon`, optional `imageUrl`) when the beat's speaker resolves. The joined `Name: ` string is derived from those lines and stays the export text.
2. **Project them only when someone spoke.** `buildTripStore` copies the lines onto `TripStoreSite.narrativeLines` / `departNarrativeLines` when at least one line has a speaker. A visit that was all narrator keeps sending the string alone. A site visited before this field existed is recovered by splitting the recap on blank lines and matching a `Name: ` prefix against the live roster, longest name first. A stored snapshot wins over that parse, so a later rename does not rewrite history.
3. **The Trip tab draws the chat portrait.** A spoken line is a left-aligned portrait (`imageUrl`, else `icon`) with the character's name and a rounded bubble of the line text. The `Name: ` prefix is not repeated inside the bubble. Narrator lines in the same block stay plain prose. Event dialogue stays chat-only.

## Consequences

- The Trip tab shows who is speaking with the same portrait chat already uses.
- The store grows by the spoken lines already present in the string, plus the portrait fields. Clients that ignore the new fields still show the prefixed string.
- A renamed or removed character cannot be recovered from an old recap that no longer matches the roster. Lines posted after this change keep the snapshot from post time.

## See also

- [0254. Site dialogue](0254-site-dialogue.md)
- `packages/road-trip-map/src/storeTypes.ts` (`TripStoreNarrativeLine`)
- `apps/web/src/components/PluginComponents/templates/roadTrip/TripNarrativeLines.tsx`
