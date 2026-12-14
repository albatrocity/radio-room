# 0269. Status bar takes the phone reactions row

**Date:** 2026-12-14
**Status:** Accepted

## Context

[0268](0268-status-bar-plugin-area.md) put `statusBar` under the playback controls on a phone. That saved the above-chat padding, and it still added a row. The track-reactions bar above those controls is the same height. Listeners can live without the reaction chips on that bar during a trip, as long as they can still react and save the track.

## Decision

1. **On a phone, `#status-bar-slot` replaces the track-reactions bar** while it has content. The host hides `[data-mobile-track-reactions]`. From `sm` up, nothing changes: the status bar stays above the chat, and the reactions bar stays where it was.

2. **Library and reactions stay on the row.** The heart and the smile sit at the end of the route. The smile opens the existing picker, and the chips that used to sit on the bar are inside that picker. A count on the smile shows how many reactions the track has.

3. **The row collapses when the slot is empty,** so a room without a status bar keeps the reactions bar.

## Consequences

- A phone trip drops one row, the reactions bar, instead of stacking the status bar under the transport.
- Reaction chips are one tap away for the length of the trip. The smile still adds and removes them.
- Desktop and the wide reactions bar are unchanged.

## See also

- [0268. Status bar plugin area](0268-status-bar-plugin-area.md)
