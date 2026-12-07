# 0258. Queue rewards plugin

**Date:** 2026-12-07
**Status:** Accepted

## Context

Rooms want to pay listeners `score` and `coin` when a song they queue lands in the room queue, with an optional logarithmic drop so later queues in the same game session are worth less than the first. The loyalty program already awards coins on a time-in-room tick and can scale later interval payouts *up*. Folding a per-song, decaying bounty into that plugin would force every room to host both knobs and would mix opposite triggers and opposite curves.

There is no dedicated "user queued a track" system event. `DJService.queueSongAs` writes Redis, then one `QUEUE_CHANGED` snapshot goes out ([0200](0200-queue-follow-ups-before-queue-changed.md)). `validateQueueRequest` is a gate and also runs for holds that never enter the queue, so it is the wrong place to award.

## Decision

1. **Separate plugin.** `@repo/plugin-queue-rewards` (`queue-rewards`) awards points and coins for human queue adds. Do not extend `@repo/plugin-loyalty-program`. Loyalty stays "coins for time in the room."
2. **Pay on `QUEUE_CHANGED`.** Diff newcomers against a plugin-storage ledger of seen keys. Mark plugin-attributed rows (`addedBy.userId` starting with `plugin:`) as seen without paying. Do not award inside `validateQueueRequest`.
3. **Game-session scope.** Counts reset when the active game session id changes. No active session means mark seen only, no `addScores`.
4. **Payout curve.** `round(base / (1 + decay * ln(n)))` with 1-based `n` in the session. `decay: 0` (default) pays the flat base every time.
5. **Earn path.** Use `context.game.addScores` with default earn intent so session `earnScale` and modifiers apply ([0042](0042-game-sessions-and-inventory.md)).

## Consequences

- Idle-time coins and queue bounties can be enabled independently.
- A song already in the queue when the plugin first baselines is never paid; that avoids dumping the whole existing queue into wallets.
- Round-robin holds pay when the follow-up enters the queue, not when the listener picks; a cancelled hold never pays.
- Trade-off: the ledger's `seen` list grows with every song for the room plugin lifetime. Show-sized queues stay a small JSON blob.

## See also

- [0042. Game sessions and inventory](0042-game-sessions-and-inventory.md)
- [0048. Plugin user-targeted chat](0048-plugin-user-targeted-chat.md)
- [0200. Queue follow-ups before QUEUE_CHANGED](0200-queue-follow-ups-before-queue-changed.md)
- [0202. Plugin registry package](0202-plugin-registry-package-and-generic-settings-state.md)
- `packages/plugin-queue-rewards/`
