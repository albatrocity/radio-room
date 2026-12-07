---
name: Performance review — story beats
overview: Van grants, story polls, and Leave now stay O(1) per beat at current show size. A speed grant rewrites every mile schedule one Redis pair at a time; the editor minimap remeasures every stop on scroll.
todos:
  - id: p2
    content: P2 — Pipeline mile-schedule rewrites when a speed grant changes mph
    status: completed
  - id: p3
    content: P3 — Cache minimap mile anchors across scroll frames
    status: completed
isProject: false
---

# Performance review: story beats (last 5 commits)

**Date:** 2026-12-07
**Boundary:** `c6470657`..`079a6e44` on `feature/road-trip-characters` (undo history, minimap, minimap improvements, van effects, poll and Leave now), plus one hop into threshold arming and trip publish.
**Scale lens:** current ≈ 1 room/month, &lt;100 concurrent; growth possible
**Verdict:** Healthy at current load. Nothing new ticks per user or per second. The hottest new server path is a speed `van-effect` shifting every future arrival time.

## Inventory

| Layer               | What these commits touch                                                                                                                                                                                                                                        |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Outcomes            | `outcomes.ts` expands `van-effect`, `poll`, and `depart` only ([ADR 0222](docs/adrs/0222-trip-flow.md), [ADR 0251](docs/adrs/0251-story-beat-van-effects.md), [ADR 0252](docs/adrs/0252-story-beat-polls.md), [ADR 0253](docs/adrs/0253-story-beat-depart.md)). |
| Van grants          | `vanEffectHandler` appends one `TripState.grants` row. `solveThresholds` arms one `factor` schedule per grant. `expireGrant` drops that row; a speed or economy change opens one new leg in `commitTransition`.                                                 |
| Story polls         | `openPollHandler` plus `storySpec` on the existing vote entity. One room poll. Elapsed beats that read `{ chose }` stay in `BeatRun.waiting` and are not scheduled until the poll closes.                                                                       |
| Depart              | `departSiteHandler` calls `endParkedStay` (the park timer's leave). An open gas fund for that stop bails out.                                                                                                                                                   |
| Publish (one hop)   | Every mutation, including grant apply/expiry, still builds one `TRIP_UPDATED` in `RoadTripPlugin.publish`.                                                                                                                                                      |
| Schedules (one hop) | `armThresholds` still `await`s `schedule()` per changed id. Each call is `HSET` + `ZADD` in `schedulePluginCallback`.                                                                                                                                           |
| Editor              | Session undo keeps 100 draft refs (`tripMapHistory.ts`). `TripVerticalMinimap` draws one marker cluster per stop and remeasures `[data-mile]` on scroll. Lint of the new poll/depart rules runs on the existing debounced parse.                                |

Hot-path shape: a beat fires a handful of outcomes, one mutation, one publish. Grants are capped at 60 minutes and cleared at trip end. Story polls do not fan out per listener; votes stay on the core poll. `holly-jollys.json` is 20 sites, 4 events, 38 beats, 1 poll (~59KB).

## Findings

| ID  | Sev | When  | Title                                             | Location                                                                     | Failure mode                                       |
| --- | --- | ----- | ------------------------------------------------- | ---------------------------------------------------------------------------- | -------------------------------------------------- |
| F1  | P2  | Near  | Speed grant rewrites every mile schedule serially | `vanEffectHandler`, `expireGrant`, `armThresholds`, `schedulePluginCallback` | Redis RTT × remaining sites, twice per speed grant |
| F2  | P3  | Later | Minimap measures every stop on each scroll frame  | `TripVerticalMinimap.readSpine`                                              | Layout reads × stops while scrolling the editor    |

## Fix plan (opt-out)

P2 is the only item with a real show-time cost, and only when a map grants speed. P3 is editor-only and cheap to skip until a map is much longer than today's.

### P2 — Pipeline mile-schedule rewrites when a speed grant changes mph

- **Addresses:** F1
- **When:** Near
- **Depends:** none
- **Files:** `packages/plugin-road-trip/index.ts` (`armThresholds`), `packages/server/operations/data/pluginSchedules.ts`, `packages/server/lib/plugins/PluginScheduleAPI.ts`
- **Change:** A speed grant (and its expiry) changes `cruisingMph`, so `timeToMile` moves for every site, fork, reveal, and scripted event still ahead. `armThresholds` already skips ids whose fire time did not change (`REARM_SLACK_MS`), which keeps immunity, headway, and fee grants to a single schedule add/cancel, and keeps an economy grant to the two fuel thresholds. Speed does not get that skip: each shifted id is its own awaited `HSET` + `ZADD`. On a 20-site map that is on the order of a hundred serial Redis commands, twice (grant on, grant off). Add a pipelined multi-schedule write and call it from `armThresholds` for the ids whose `at` actually changed. Keep solving every threshold ([ADR 0213](docs/adrs/0213-road-trips-v1.md)). Do not coalesce grants; [ADR 0251](docs/adrs/0251-story-beat-van-effects.md) says each application is its own timer and overlapping speed factors multiply.
- **Done means:** Applying and expiring a speed grant still moves arrival thresholds to the new mph, and the Redis commands for that re-arm go out in one pipeline (or a small fixed batch) rather than one round trip per site. A non-speed grant still adds or cancels only its `factor:` id.
- **Risk:** A partial pipeline failure could leave a schedule at the old fire time until the next mutation re-arms it. Same recovery the current loop has if one `schedule()` throws mid-way.

### P3 — Cache minimap mile anchors across scroll frames

- **Addresses:** F2
- **When:** Later
- **Depends:** none
- **Files:** `apps/game-studio/src/components/tripMap/TripVerticalMinimap.tsx`
- **Change:** `paintBand` calls `readSpine` on every scroll frame: `querySelectorAll("[data-mile]")` and `getBoundingClientRect` per anchor, including while dragging the minimap. `TripOutline` already splits this: refresh anchors on draft/resize, and on scroll only move the band from the cached list. Do the same here. `mileAtY` / `yAtMile` also copy and sort anchors that `readSpine` already sorted; sort once at refresh.
- **Done means:** Scrolling the editor does not walk `[data-mile]` nodes. A draft edit, resize, or board resize still refreshes the band and the scrub target. Today's ~20-stop map will not feel different.
- **Risk:** A stale anchor cache would misplace the band until the next resize. Tie the refresh to the same draft/resize signals the outline uses.

## Measurement / validation notes

- P2: count Redis commands in `armThresholds` around one speed `van-effect` apply and one `factor` expiry. Before, command count scales with sites still ahead. After, one pipeline per re-arm. Confirm an immunity grant does not reschedule `arrive:` ids.
- P3: none required at current map size. If implemented, a scroll of the roads board should not call `getBoundingClientRect` inside the minimap's scroll `rAF`.

## Explicit non-actions

- **Full `TRIP_UPDATED` on each grant.** `publish` → `buildPayload` still `LRANGE`s the whole trip log (capped at `MAX_LOG_ENTRIES` = 3000) and sends `store.events` to the room. A previous review deferred "stop rereading the trip log on every publish" (`.cursor/plans/review-performance-road-trip.plan.md`, P2 cancelled). These commits add a few extra publishes (grant on/off, poll close, Leave now). The payload grows by one van-factor row, not a new log shape. Leave the snapshot as it is.
- **Grant rows in Redis.** Each grant is a small object with a TTL of at most 60 minutes, cleared in `closeOpenWork`. Separate from incident `speedFactors` so ids cannot collide ([ADR 0251](docs/adrs/0251-story-beat-van-effects.md)). Not a blob, not an unbounded keyspace ([ADR 0186](docs/adrs/0186-redis-coordination-s3-media.md) does not apply).
- **Overlapping grants.** They multiply and never refresh. That is the accepted decision. Coalescing would be a superseding ADR, and it is not justified at a handful of live grants.
- **Story polls.** Deferred beats are not given `beat` timers until `STORY_POLL_DECIDED`. Closing them on leave is depth-first inside one `dispatch` (`MAX_FLOW_EVENTS` = 64), not a per-listener loop. Room votes stay on the existing single-poll path (`openVote` / 409 defer).
- **Leave now.** Same `endParkedStay` as the park timer. A gas fund for that site returns before any extra work.
- **Undo history.** `HISTORY_CAP` = 100 stores the draft object from each edit. `updateSite` / `updateEvent` share unchanged entity refs, and `editSignature` only walks collections whose array identity changed. A 59KB map does not become 100 full copies. `structuredClone` runs only when Scale locations re-anchors after undo/redo.
- **Lint.** `lintStoryPolls` and `lintDepart` walk beats on the debounced editor parse (`LINT_DEBOUNCE_MS`), not on each keystroke.
- **`effectiveGpm(state)` default `now = 0`.** Live callers in this diff pass `now`. A forgotten argument would treat every unexpired-looking grant as live (timestamps are &gt; 0). That is a correctness footgun, not a hot-path cost.

## Opt-out checklist

Reply with decisions (keep is the default for a Now/Near P0–P1; there are none here, so both items are defer-friendly):

- [ ] P2 — keep / drop / defer
- [ ] P3 — keep / drop / defer
