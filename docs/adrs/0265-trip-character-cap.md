# 0265. Trip character roster cap

**Date:** 2026-12-11
**Status:** Accepted

## Context

[ADR 0254](0254-site-dialogue.md) capped `map.characters` at 16, the same ceiling as `keyItems` and trip maps. That number was an authoring bound, not a chat or memory limit: a spoken line bakes `{ name, icon?, imageUrl? }` onto the message, so the live roster size does not gate dialogue. A map with one speaker per stop (Holly Jolly's) fills 16 and cannot add another.

## Decision

1. **`TRIP_CHARACTERS_MAX` is 24.** `tripMapSchema` rejects a longer `characters` array. Key items and trip maps stay at 16.
2. **The editor uses that constant.** Game Studio disables Add once the roster reaches 24. Local studio and hosted maps share the same schema.

## Consequences

- **Positive:** A map can name a speaker at more stops without a second document.
- **Negative:** The roster is still capped. A longer list is a schema error, not a silent drop.
- **Amends:** [0254](0254-site-dialogue.md) decision 1, the sentence "Cap 16" only. Dialogue posting, portraits, and the Trip tab are unchanged.

## See also

- [0254. Site dialogue](0254-site-dialogue.md)
- [0256. Trip history dialogue](0256-trip-history-dialogue.md)
