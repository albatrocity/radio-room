# 0245. Unified story beats on sites and events

**Date:** 2026-12-04
**Status:** Accepted. Amended by [0274](0274-stop-challenges-and-queued-tracks.md) (`challenge` and `enqueue` outcomes on beats). Amended by [0295](0295-one-stop-list-and-event-challenges.md) (event step outcomes)

## Context

Previously, sites split story authoring across eight fields (`narrative`, `narrativeVariant`, `narrativeCases`, `onVisit`, `departNarrative`, `departNarrativeVariant`, `departNarrativeCases`, `onDepart`) and could only narrate or apply outcomes at arrival or departure. Events had their own separate fields (`narrative`, `narrativeVariant`, `outcomes`, `clearedNarrative`, and narrative-only `beats`).

Authors want a stop to play out over time while parked — for example, visiting Jarvis' Electronics with an Encrypted CD, having Jarvis take the CD after a minute, work for a few minutes, and hand everyone an item before the van leaves — with departing early skipping any beats that have not fired yet. Unifying sites and events on one chronological beat list removes the duplicate concepts and makes both read in order.

## Decision

1. **One `beats` list on both `siteSchema` and `tripEventSchema`** (`@repo/road-trip-map`), capped at 12 entries (`STORY_BEATS_MAX = 12`). Each beat has:
   - `at`: `"arrival"`, `"departure"`, or a positive number of minutes (`> 0`, `<= 240`) after the stop parks or the event starts.
   - `when?`: optional `TripCondition`.
   - `narrative?` and `narrativeVariant?`: optional chat line (sites allow `siteNarrativeVariantSchema` including `"site"`; events allow `narrativeVariantSchema`).
   - `outcomes?`: optional `tripOutcomesSchema`, each still allowed its own `when`.
2. **Legacy fields removed from the schema and lifted in `parseTripMap`.** Sites drop `narrative`, `narrativeVariant`, `narrativeCases`, `onVisit`, `departNarrative`, `departNarrativeVariant`, `departNarrativeCases`, `onDepart`. Events drop `narrative`, `narrativeVariant`, `outcomes`, `clearedNarrative`, and the old narrative-only `beats`. `liftLegacyTripMap` converts legacy JSON to the new `beats` array once on load:
   - Arrival narrative and `narrativeCases` become `at: "arrival"` beats; when cases exist, the plain narrative gets `when: { not: { any: [...] } }` so first-match behavior is preserved.
   - `onVisit` becomes an `at: "arrival"` beat with no narrative.
   - Departure narrative, `departNarrativeCases`, and `onDepart` follow the same pattern with `at: "departure"`.
   - Event `narrative` + `outcomes` become `at: "arrival"`, old timed beats become `at: atMinutes`, and `clearedNarrative` becomes `at: "departure"`.
3. **Arming and firing semantics.**
   - `when` on `"arrival"` and elapsed-minute beats is evaluated when the stop parks or the event starts (default). Armed elapsed beats remain armed even if a later beat mutates keys (e.g. `take-key`), so a follow-up reward beat still fires. An elapsed beat may set `whenAt: "now"` to re-check live keys when its minute arrives instead ([0261](0261-beat-condition-moment.md)). An outcome's own `when` is still evaluated when that beat fires, using [0239](0239-trip-conditions-and-key-items.md) snapshot semantics.
   - Elapsed beats fire only while the van is still parked at the site (or the event has not cleared). Leaving early, skipping out, or ending the trip drops remaining armed elapsed beats. The park timer does not extend to fit them.
   - `when` on `"departure"` beats is evaluated when the van leaves (or the event clears). The destination never runs departure beats.
   - Every armed beat at a given moment runs in list order; a beat posts its `narrative` first, then applies its `outcomes`.
4. **Runtime and recap.** `TripState.beatRuns` generalizes to `{ target: { kind: "site" | "event"; id: string }; startedAt: number; armed: number[]; fired: number[]; incidentId?: string }`. `thresholds.ts` schedules elapsed beats while `state.status === "driving"`, including while parked. `SiteRuntime` records `arrivalNarrative` and `departNarrative` strings that actually posted so `TripStoreSite.narrative` / `departNarrative` and exports remain an accurate recap. Elapsed-minute beats are recorded the same way when they fire ([0270](0270-elapsed-beat-recap.md)).
5. **Editor.** Game Studio replaces the separate narrative, case, outcome, and beat sections on `TripSiteCard` and `TripEventCard` with one chronological `StoryBeatList` (arrival, then ascending minutes, then departure).

## Consequences

- Partially supersedes [0228](0228-trip-events.md) (event beat shape), [0232](0232-site-departure-outcomes.md) (`onDepart` field), [0235](0235-site-departure-narrative.md) (`departNarrative` field), and [0239](0239-trip-conditions-and-key-items.md) (decision 11, first-match `narrativeCases`).
- Sites and events share one authoring model, one runtime scheduler, and one editor component.
- Existing saved maps and drafts continue to load via `liftLegacyTripMap`.
