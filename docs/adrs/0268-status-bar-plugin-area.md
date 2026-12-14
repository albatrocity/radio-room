# 0268. Status bar plugin area

**Date:** 2026-12-14
**Status:** Partially superseded by [0269](0269-status-bar-in-reactions-row.md) (phone slot); the rest stands

## Context

The road-trip strip ([0213](0213-road-trips-v1.md) decision 9) is declared in `aboveChat`. On a phone it needs to sit flush under the playback controls, and on a wider screen it needs to stay above the chat. A component has one `area`, and `playerControls` is the inline slot after playlist / play / volume, not a full-width row.

A first pass portaled the strip from inside `RoadTripStrip` into a hard-coded element id, then hid the original host with a component-id rule in global CSS. The template knew about the player DOM, and the next plugin that wanted the same spot would copy both.

## Decision

1. **New component area `statusBar`.** A full-width row for a slim status line. It is not `playerControls`.

2. **The host places it, once.** `StatusBarArea` is the only mount.
   - Below the `sm` breakpoint (30em), it portals into `#status-bar-slot`. Amended by [0269](0269-status-bar-in-reactions-row.md): that slot is the track-reactions row, not a row under the transport.
   - From `sm` up, the same mount renders at the top of `.chat-above`, before `aboveChat`.
   - The media query is `(max-width: 29.99em)`, the same cutoff as `hideFrom="sm"`. The move happens in `useLayoutEffect`, so the strip does not paint in the chat and then jump.

3. **Templates render in place.** They do not look up DOM nodes, portal themselves, or match on viewport. Padding for the row lives on `PluginArea` for this area.

4. **The road-trip strip uses `statusBar`.** The pool card and every other above-chat card stay in `aboveChat`.

## Consequences

- A plugin opts in by setting `area: "statusBar"`. One instance stays mounted, so the shared van-motion actor ([0227](0227-road-trip-van-motion-and-refill-window.md)) is not doubled by a hidden copy.
- The phone and wide placements can diverge only by changing `StatusBarArea`. A second component in the area gets the same placement.
- [0213](0213-road-trips-v1.md) decision 9's sentence that the strip lives in `aboveChat` is amended. The strip still taps through to the Trip tab.

## See also

- [0092. `addToQueue` area](0092-plugin-showwhen-membership-and-add-to-queue-area.md)
- [0206. Skipper `playerControls` button](0206-skipper-persona-plugin.md)
- [`docs/plugins/components.md`](../plugins/components.md)
