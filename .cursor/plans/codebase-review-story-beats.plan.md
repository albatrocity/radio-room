---
name: Codebase review — story beats
overview: Runtime work follows ADRs 0222/0251–0253 cleanly. Maintainability risk is editor UI sprawl plus README that still describes the disabled sticky strip and pre-poll story beats.
todos:
  - id: r1
    content: "R1 — Bring Game Studio README in line with minimap, undo, and new beat outcomes"
    status: completed
  - id: r2
    content: "R2 — One shared spine-anchor reader for outline and minimap"
    status: completed
  - id: r3
    content: "R3 — Remove the disabled sticky-strip path from TripOutline"
    status: completed
  - id: r4
    content: "R4 — Split van-effect and poll outcome editors out of TripBranchFields"
    status: completed
isProject: false
---

# Codebase review: story beats (last 5 commits)

**Date:** 2026-12-07
**Boundary:** `c6470657`..`079a6e44` on `feature/road-trip-characters` (undo history, minimap, minimap improvements, van effects, poll and Leave now), plus one hop in the same feature area. Uncommitted schedule-pipeline / minimap-cache work from the performance pass is out of scope.
**Depth:** standard
**Verdict:** Healthy runtime architecture; mixed editor structure. The next authoring feature will trip on a stale README and a ~1k-line outcomes UI file.

## Inventory

| Layer | What landed |
|-------|-------------|
| Schema / lint | `@repo/road-trip-map`: `van-effect`, `poll`, `depart`; `{ chose }` conditions; lint for poll/depart placement |
| Flow | `outcomes.ts` expands the three kinds; `vanEffectHandler`, `openPollHandler` / `storyPollDecidedHandler`, `departSiteHandler`; `story` vote target on the existing vote entity |
| State | `TripState.grants`, `BeatRun.waiting` / `decisions` / `votes`; `factor` thresholds |
| ADRs / flow docs | [0251](docs/adrs/0251-story-beat-van-effects.md), [0252](docs/adrs/0252-story-beat-polls.md), [0253](docs/adrs/0253-story-beat-depart.md); `docs/road-trip-flow.md` updated |
| Editor | Undo (`tripMapHistory.ts`), vertical minimap + clusters/geometry, `TripOutline` sticky path behind a flag, outcome/condition UI in `TripBranchFields` / condition fields |

New public surface is map JSON + trip flow events only (no new Socket events, no core server handlers). Ownership stays in `@repo/road-trip-map` (shape) and `@repo/plugin-road-trip` (runtime), which matches [ADR 0006](docs/adrs/0006-plugin-system-for-room-features.md) / [0215](docs/adrs/0215-trip-maps-portable-json.md).

## Findings

| ID | Sev | Title | Location | Rationale |
|----|-----|-------|----------|-----------|
| F1 | P1 | README describes the sticky condensed outline | `apps/game-studio/README.md` vs `STICKY_STRIP_ENABLED = false` in `TripOutline.tsx` | Docs tell authors the outline sticks and condenses; the shipped UI uses the vertical minimap and leaves the strip off |
| F2 | P1 | README still describes pre-poll story authoring | Same README outcomes / condition bullets | Omits `van-effect`, `poll` / `{ chose }`, Leave now, and undo (⌘Z); still framed around visit/departure narratives and key-only conditions |
| F3 | P1 | Twin spine-anchor readers | `TripOutline.readAnchors`, `TripVerticalMinimap.readSpine` | Near-identical DOM measure of focused `[data-mile]` nodes; a third cousin lives inline in `TripRoadsBoard` |
| F4 | P2 | Disabled sticky-strip code still owns most of `TripOutline` | `TripOutline.tsx` (`STICKY_STRIP_ENABLED`, strip mode, fixed shell, mini offset) | Flag is false with a comment that the minimap replaced it; ~half the component is a dormant second UI |
| F5 | P2 | `TripOutcomesEditor` absorbs three new outcome UIs inline | `TripBranchFields.tsx` (~982 lines) | Van-effect / poll / depart editors landed as more branches in one already-large file; next outcome kind will grow it again |
| F6 | P3 | Event story-poll `votable` has a redundant clause | `vote.ts` `storySpec.votable` | After finding the beat run, `beatRuns.some(...)` for the same target is almost always true, which hides the intended incident/narrative-only rule |

## Refactor plan (opt-out)

### R1 — Bring Game Studio README in line with minimap, undo, and new beat outcomes
- **Addresses:** F1, F2
- **Depends:** none
- **Files:** `apps/game-studio/README.md`
- **Change:** Replace the sticky condensed-outline sentence with the vertical minimap (sticky beside the board, scrub to scroll, clustered markers). Mention session undo/redo. Extend the story-beat / outcomes / condition copy for `van-effect`, mid-stop `poll` + `{ chose }`, and Leave now (`depart`), with ADR links 0251–0253. Drop or relabel leftover “On visit / On departure” framing that belongs to superseded narrative moments.
- **Done means:** A new map author reading the README alone would find the minimap, undo, and the three new outcome kinds; no mention of the outline sticking under the file bar.
- **Risk:** Low — docs only.

### R2 — One shared spine-anchor reader for outline and minimap
- **Addresses:** F3
- **Depends:** none
- **Files:** `apps/game-studio/src/tripMap/minimapGeometry.ts` (or a small `spineAnchors.ts`), `TripOutline.tsx`, `TripVerticalMinimap.tsx`; optionally thin the duplicated measure in `TripRoadsBoard.tsx` if it can call the same helper without fighting rail layout
- **Change:** Move the focused-lane / spine / `[data-mile]` → `{ anchors, routeId, spineOffset }` logic into one exported function. Both overview UIs call it. Keep sorting by mile once at measure time.
- **Done means:** `readAnchors` / `readSpine` local copies are gone; outline and minimap still paint and scrub correctly.
- **Risk:** Low if the helper returns the same shape both already use.

### R3 — Remove the disabled sticky-strip path from TripOutline
- **Addresses:** F4
- **Depends:** R1 (so docs do not still sell the strip)
- **Files:** `TripOutline.tsx`, possibly `tripOutlineMotion.ts` / `tripBoard.css` if only used by the strip
- **Change:** Delete `STICKY_STRIP_ENABLED`, strip mode, fixed positioning, `--trip-mini-h` from the outline, and the scroll hysteresis that only existed to enter strip mode. Keep the in-flow expanded overview (zoom, drag pins, gas curve, click-to-scroll if still useful). The vertical minimap remains the sticky comparison.
- **Done means:** `TripOutline` is expanded-only; no `strip` mode or mini-offset CSS vars from this component; editor scroll behavior unchanged aside from removing dead strip transitions.
- **Risk:** Medium — easy to drop a still-needed resize listener. Grep for `--trip-mini-h` (minimap sticky top) before deleting; if the minimap still reads that var, leave a tiny setter or stop depending on it.

### R4 — Split van-effect and poll outcome editors out of TripBranchFields
- **Addresses:** F5
- **Depends:** none
- **Files:** `TripBranchFields.tsx` → e.g. `TripVanEffectFields.tsx`, `TripPollOutcomeFields.tsx` (depart can stay a one-liner)
- **Change:** Extract the large `outcome.kind === "van-effect"` and `"poll"` field trees (and their local helpers / labels) into colocated components. `TripOutcomesEditor` keeps the kind switch and shared condition/remove chrome.
- **Done means:** `TripBranchFields.tsx` no longer contains the van-effect factor/family UI or the poll options editor; behavior in the card UI is unchanged.
- **Risk:** Low — pure move; watch shared `draft` / `onChange` props.

## Documentation updates
- [ ] R1 covers `apps/game-studio/README.md`
- [ ] No AGENTS.md / PLUGIN_DEVELOPMENT change required (road-trip map authoring, not a new host plugin surface)
- [ ] ADRs 0251–0253 and `docs/road-trip-flow.md` already match the flow; leave them

## Explicit non-actions
- **Flow layering.** Outcomes still expand only in `outcomes.ts`; polls reuse the vote entity; grants are separate from `speedFactors` ([ADR 0222](docs/adrs/0222-trip-flow.md), [0251](docs/adrs/0251-story-beat-van-effects.md), [0252](docs/adrs/0252-story-beat-polls.md)). No pattern violation.
- **Closing story polls on leave vs incident clear.** Site leave uses `interpret` → `then: VOTE_CLOSED…`; `finishIncident` closes event polls in a loop. Parallel but target-specific; extracting a helper is optional polish (skip unless touching both again).
- **F6 `votable` clarity.** Note only; fix when next editing story polls, not as its own keep item unless you want it.
- **`TripMapEditor` size.** Mostly pre-existing; these commits wired history + outline/minimap composition without a new ownership leak.
- **XState vs `useState`.** Game Studio editor state is out of the web-app XState preference ([ADR 0004](docs/adrs/0004-state-machines-for-ui-and-socket-events.md) targets `apps/web`). Undo correctly uses a reducer, not a machine.
- **Uncommitted performance work** (`scheduleMany`, minimap anchor cache). Outside this commit boundary; already covered by the performance plan.
- **Superseding ADRs.** None proposed; 0251–0253 align with the code.

## Opt-out checklist

User kept all items (2026-12-07):

- [x] R1 — keep
- [x] R2 — keep
- [x] R3 — keep
- [x] R4 — keep
