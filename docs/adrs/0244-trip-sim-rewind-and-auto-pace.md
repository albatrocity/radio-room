# 0244. Trip simulator checkpoint rewind and auto pace

**Date:** 2026-12-04
**Status:** Accepted (amends [0221](0221-game-studio-trip-simulator.md))

## Context

[ADR 0221](0221-game-studio-trip-simulator.md) established that Game Studio's Trip sim steps the pure `TripSim` runtime one event at a time via `stepNext()`, posting a frozen `TripStore` to `studio-bridge` after each step.

When iterating on a Trip Map, designers often want to step back to an earlier decision (e.g., to test the other branch of a poll or unlock a layer before a stop passes) or let a trip play through at a chosen pace while watching the route strip progress. Because `TripSim` is append-only, neither rewind nor continuous playback was possible without reloading the map from scratch.

## Decision

1. **Checkpoint capture and restore.** `TripSim` and `TripSimRoom` expose `capture()` and `restore(checkpoint)` so callers can snapshot and roll back all mutable simulation state (trip state, legs, log, effects, polls, votes, tallies, pledges, wallets, messages, sounds, poll cursors, and `pollSeq`). Game Studio maintains a checkpoint stack in `tripSimStore.ts`, pushing before each history-producing action and popping on **Previous**. Restoring resyncs the sandbox Item Shops round (closing the current shop scope and reopening the restored stop's shop request if one was open) and posts the restored snapshot to `studio-bridge`.
2. **Timed auto-play on the sim page.** The sim page may run a local auto-play clock at a chosen multiple (`1x`, `1.5x`, `2x`, `4x`, `8x`) where `1x` advances one sim second per wall second from the last committed step. While playing, the sim page's route strip projects the van's position from the running sim clock; when the clock reaches `peekNext().at`, it commits the event via `stepNext()`.
3. **Committed steps and frozen Room preview remain unchanged.** Every committed event still flows through `TripSim.stepNext()`, and `POST /trip-sim` still sends `freezeStoreForRoom` only on committed steps (not on intermediate auto-play ticks).

## Consequences

- Designers can rewind any step or decision without reloading the map, and can watch a trip unfold at `1x`–`8x` pace on the sim page's route strip.
- Auto-play does not auto-vote: open polls close at `closesAt` with their authored default unless the designer clicks an option during the window.
- `studio-bridge` and the Room UI require no protocol changes.
