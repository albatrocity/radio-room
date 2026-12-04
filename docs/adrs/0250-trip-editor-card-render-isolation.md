# 0250. Trip editor card render isolation

**Date:** 2026-12-04
**Status:** Accepted

## Context

Typing in the Game Studio trip editor felt sluggish. Text fields already wait for typing to pause before writing the draft (`DraftInput`, 300 ms). Each write still re-rendered every site and event card, including every story beat, outcome, and condition editor, and did so twice: once on the write and again when the debounced `resolved` map settled. `TripSiteCard` and `TripEventCard` were wrapped in `memo`, but every prop defeated it. Cards received the whole `draft`, fresh inline callbacks, a JSX `art` element, the whole `resolved` map, and a newly computed `estimateEvent(...)` object.

## Decision

1. **Cards take a draft slice, not the draft.** `TripCardDraft` (`apps/game-studio/src/tripMap/stableProps.ts`) is `Pick<TripMapInput, "keyItems" | "layers" | "routes" | "maps">`, which covers everything the card subtree reads. `useCardDraft` memoizes it on those four lists. The draft helpers share structure (`updateSite` spreads the draft), so the slice keeps its identity while a site or event is edited.
2. **Callbacks take ids and are stable.** Cards accept `onUpdate(id, patch)`, `onRemove(id)`, `onSelect(selection)`, `onUploadAsset(siteId, …)`, and `onToggleStory(key)`, and build their own closures. `TripMapEditor` defines them with `useCallback` over functional `setDraft` / `setSelection`. Where the source function isn't stable (`uploadAsset`), it uses `useStableCallback`.
3. **Derived per-card values keep their identity when unchanged.** The board computes `tuning`, `pollPreview`, fuel `gasStop`, and the event `estimate` per card. `useStableById` and `useStableValue` reuse the previous object when its JSON is unchanged. Cards never receive `resolved`, and the site card renders `TripSiteArt` itself.
4. **Story sections collapse.** `StorySection` (in `StoryBeatList.tsx`) is a toggle heading. When collapsed, it unmounts the beat editors and shows a one-line summary ("2 beats · start, 3 min"). The board has a Collapse all / Expand all control. Collapsed keys (`site:{id}` / `event:{id}`) are remembered per browser in `localStorage`. Adding a beat to a collapsed card expands it.

## Consequences

- A draft write re-renders the board shell and the edited card. Other cards are skipped, which was confirmed in the studio by counting renders.
- New card props must stay referentially stable, or memoization silently stops working: no inline closures or objects at the call site, and no whole `draft` / `resolved`. If a card needs another part of the draft, add that field to `TripCardDraft`.
- Number inputs and selects still write the draft on every change, but now only the edited card re-renders.
