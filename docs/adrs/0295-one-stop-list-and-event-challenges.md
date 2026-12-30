# 0295. One stop list, and challenges on events

**Date:** 2026-12-30
**Status:** Accepted

## Context

Challenges ([0274](0274-stop-challenges-and-queued-tracks.md)) worked only on site beats. Authors want them on events too: a cop pulls the van over, and it stays put until the room solves something.

Events were also hard to author. They shared story beats with sites ([0245](0245-story-beats.md)), but kept a second system beside them from [0228](0228-trip-events.md): an `effect`, a `durationMinutes`, an ordered `resolution` chain, and a `family`. `family` silently decided immunity, the default fix items, and book perks. Challenges on events would have been a third way to hold the van.

Alternatives considered:

- **Allow `challenge` on events and keep the rest.** The smallest change, and it leaves three overlapping ways to stop the van.
- **Merge the beats but keep `sites` and `events` as two lists.** A designer still can't read a trip in road order, and every tool that walks the road merges the lists itself.
- **Make an event a site with a flag.** Shops, art, skip polls, and reveals mean nothing on an event, so most of the site's fields would need rules against them.

## Decision

1. **One list with a `kind`.** `map.stops[]` replaces `map.sites` and `map.events`, discriminated on `kind: "site" | "event"`. An event is a stop without a road sign: it is never revealed, polled, or listed. Code reads stops through `mapSites`, `mapEvents`, and `sortStops`. Saved order is by road (main first), then mile, with fuel events last in authored order, because their order is a fallback chain ([0248](0248-key-item-gated-events.md)). Ids are unique across both kinds.
2. **`schemaVersion` is 2, and older maps do not load.** There is no lifting. A stored map with another version counts as no map loaded. Game Studio refuses to import one, and sets an old saved draft aside for download.
3. **`effect`, `durationMinutes`, `resolution`, and `family` are gone.** What an event does follows from its beats:
   - A **challenge** holds the van. On an event, `pace` (0–1) makes the van crawl instead.
   - `parkMinutes` with `parkedStatus` stops the van for a set time.
   - Four outcomes, `charge`, `wait`, `tow`, and `refuel`, are **steps**. They run in order once no stopping challenge or poll is open. They are events-only (lint).
   - An event with none of these only narrates, and never takes the active slot.
4. **Challenge additions.** `gear` lists the items that help, by short id. What an item does is on the item (`gear.ts`): solve when used, solve if fitted, or ease a crawl. `resolutions` is optional. Lint requires at least one way for a challenge to end, by an answer, gear, or a time limit. `onExpire` has the same shape as `onSolve` and runs when `holdUntilMinutes` passes. With no limit the van waits until it is solved or the host releases it.
5. **Poll options carry results.** Each option may have a `narrative` and `outcomes`, applied when the poll closes. This replaces the event `choice` resolution, its vote target, and its flow event.
6. **`loan-part` replaces the `immune` and `headway` van effects** ([0251](0251-story-beat-van-effects.md)). While the loan lasts, challenges that list the part treat it as fitted. Blanket immunity by family has no equivalent; use an event-level `when`.
7. **Runtime.** An event ends when its `parkMinutes` has passed and no challenge, poll, or step is open; then its departure beats run. A poll alone keeps the event going but never stops the van. A `depart` outcome or **Leave now** drops the timed beats still to come. Otherwise a timed beat whose `when` reads a poll or challenge still posts after the event clears, and so does a plain one if the event has only polled. After a stop or a crawl, plain timed lines go with the trouble they describe. Departure beats run once. Open challenges are read from `beatRuns`, not from motion blockers, because a crawl has no blocker and must still hear chat answers. **Leave now** and **Mark solved** work on events. `depart` is allowed on events.
8. **Behavior changes that came with this:**
   - A site challenge's time limit only releases the challenge. The van still leaves when its park time is over.
   - Solving with an item keeps an authored departure line, and drops only the generic "Back on the road".
   - A poll on an event posts its result as a sign. A site poll stays quiet unless the winning option has a line or outcomes.
   - A crawl ends on its own time even while the event waits for a vote.
   - A story poll that finds the room busy retries, and one left open past its end is closed. Without this, a missed poll could hold an event forever. A poll the server never got to open closes at its end time.
   - An empty tank holds the van until its event brings fuel. If the event ends without a `refuel`, the built-in Out of gas starts, so the van never drives on a dry tank.
9. **Player view.** An event challenge shows through the live `incident` view with the event's name and icon, as "Stopped" or cruising while it crawls, and never as "Parked". Answers, `onSolve`, and `onExpire` never reach clients, and upcoming events are still never sent.

This ADR supersedes [0228](0228-trip-events.md). It amends [0215](0215-trip-maps-portable-json.md) (`stops`, version 2), [0231](0231-trip-flow-and-branches.md) (event choices), [0245](0245-story-beats.md) (step outcomes), [0248](0248-key-item-gated-events.md) (a skipped event has no effect or resolution to skip), [0251](0251-story-beat-van-effects.md) (`loan-part`), [0252](0252-story-beat-polls.md) (option results), and [0274](0274-stop-challenges-and-queued-tracks.md) (events, gear, time limits).

## Consequences

- A designer learns one model: a trip is a list of stops, a stop has beats, beats have outcomes, and a challenge is what holds or slows the van.
- A map file reads in the order the van drives it.
- The gear that helps is on the challenge, where the designer can see it. A new jam doesn't get the CB Radio's help unless it lists it.
- Every hosted map must be converted before it loads again. Deploy with no trip running, update the stored maps, then load the map in the room again.
- Both kinds share one id space, so a site and an event can't have the same id.

## See also

- [0213. Road trips v1](0213-road-trips-v1.md)
- [0239. Trip conditions and key items](0239-trip-conditions-and-key-items.md)
- [0253. Leave now from a story beat](0253-story-beat-depart.md)
- [0260. Van parts from story beats](0260-story-beat-van-parts.md)
