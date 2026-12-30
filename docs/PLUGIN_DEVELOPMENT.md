# Plugin Development Guide

This guide explains how to create plugins for Listening Room. Plugins extend room functionality through an event-driven architecture with support for custom UI components, configuration forms, and data augmentation.

Documentation is split into focused guides below. Start with [Getting Started](plugins/getting-started.md) if you are new to plugin development.

## Adding a plugin

A new plugin is a `packages/plugin-{name}` package (with `"type": "module"`) plus one line in `pluginFactories` (`packages/plugins/index.ts`) and its dependency in `packages/plugins/package.json`. The API registers that list, studio-bridge serves the same schemas to Game Studio, and Admin Settings opens any plugin's form through the shared `settings.plugin` state, so no web or studio edit is needed ([ADR 0202](adrs/0202-plugin-registry-package-and-generic-settings-state.md)).

Host code changes only for a new component template, a new `PluginContext` capability, or a plugin event that core UI handles. See [Getting Started §6](plugins/getting-started.md#6-when-a-plugin-needs-a-host-change).

## Guides

### Essentials

| Guide | Topics |
| ----- | ------ |
| [Getting Started](plugins/getting-started.md) | Architecture overview, quick start, package setup, registration in `@repo/plugins`, when a plugin needs a host change |
| [BasePlugin Reference](plugins/base-plugin.md) | Properties, methods, lifecycle hooks, optional overrides |
| [Event System](plugins/events.md) | System events, game/inventory events, handler examples |
| [Storage API](plugins/storage.md) | Redis namespacing, `getJson` / `updateJson` / `appendCapped`, plugin vs session leaderboards ([ADR 0192](adrs/0192-plugin-storage-and-leaderboard-helpers.md)) |

**Config caching:** `BasePlugin.getConfig()` keeps the merged room config in memory and invalidates it on `CONFIG_CHANGED` for that plugin. Prefer `getConfig()` on chat/track hot paths instead of a subclass-local cache or calling Redis on every event.

### Admin & UI

| Guide | Topics |
| ----- | ------ |
| [Admin Configuration](plugins/admin-config.md) | Config schema, field types, layout, action buttons, Quick Access (`quickAccess`), config import (`configImport` / `parseConfigImportRows`) |
| [Plugin Components](plugins/components.md) | Declarative UI, areas, templates, game state tabs |

### Behavior & Data

| Guide | Topics |
| ----- | ------ |
| [Queue Validation](plugins/queue-validation.md) | Intercepting enqueue requests, fail-open semantics |
| [Metadata Source Access](plugins/metadata-source-access.md) | Restricted sources, plugin grants, `context.catalog` (`listMetadataSources` / `canAccessMetadataSource` / `getEffectiveMetadataSourceIds`); browse / Search entities use `search` access ([ADR 0089](adrs/0089-metadata-source-content-browse.md), [ADR 0090](adrs/0090-hybrid-metadata-catalog-browse.md)) |
| [Data & Export](plugins/data-and-export.md) | Playlist/now-playing augmentation, room exports |
| [Timer API](plugins/timers.md) | Durable `this.schedule` / `onScheduled` (`context.schedule`, [ADR 0190](adrs/0190-durable-plugin-scheduler.md)); `startTimer` for short in-memory UI only |

**Timed polls:** Pass `closesAt` or `durationMs` to `context.polls.createPoll` ([ADR 0189](adrs/0189-poll-closes-at-auto-close.md), [ADR 0201](adrs/0201-plugin-capability-interfaces.md)). Core schedules auto-close in Redis and emits `POLL_CLOSED` with `reason: "expired"` (or `"manual"`). Listen for `POLL_CLOSED` instead of running your own close timer. Bounds: 5 seconds–24 hours. For option counts use `context.polls.tallyPoll(pollId, { excludeUserIds? })` or `results.optionTallies` on close. See [API Reference](plugins/api-reference.md).

### Game Systems

| Guide | Topics |
| ----- | ------ |
| [Game Sessions & Inventory](plugins/game-sessions.md) | Shared score/coin, modifiers, items, defense, `onItemUsed`, declarative **`useForm`** / `formValues` composed with entity pickers ([ADR 0187](adrs/0187-declarative-item-use-forms.md), [ADR 0193](adrs/0193-item-use-forms-composed-with-target-pickers.md)); **`context.artifacts`** for cross-room passworded storage ([ADR 0052](adrs/0052-global-artifacts-api.md), [ADR 0179](adrs/0179-reusable-multi-slot-password-stashes.md)) |
| [Per-User State](plugins/per-user-state.md) | `contributeToUserGameState`, `pluginUserState`, invalidation, tab attention; Lyric Hero cooperative mode: [ADR 0172](adrs/0172-cooperative-participation-mode.md) |
| [User Personas](plugins/user-personas.md) | Identity labels, badges, admin assignment |
| [Shop Helper](plugins/shop-helper.md) | `ShopHelper`, `ShopPlugin`, coin shops, stock management |

### Reference

| Guide | Topics |
| ----- | ------ |
| [Plugin API Reference](plugins/api-reference.md) | `context.api` plus polls, schedule, queue, playback, and catalog ([ADR 0201](adrs/0201-plugin-capability-interfaces.md)) |
| [Best Practices & Examples](plugins/best-practices.md) | Patterns, reference plugins, testing |

## Related Documentation

- [Item Shops Development](SHOP_ITEM_DEVELOPMENT.md) — authoring items and shops in `@repo/plugin-item-shops`
- Playlist Bingo — `@repo/plugin-playlist-bingo` (private cards via `contributeToUserGameState`; [ADR 0096](adrs/0096-playlist-bingo-per-user-cards.md), [ADR 0097](adrs/0097-plugin-contribute-to-user-game-state.md))
- Queue Theme — `@repo/plugin-queue-theme` (per-track theme polls + decoy themes; [ADR 0152](adrs/0152-plugin-authored-core-polls.md), [ADR 0153](adrs/0153-plugin-authored-queue-split.md))
- Road Trip — `@repo/plugin-road-trip` + `@repo/road-trip-map` (van drives a Trip Map in real time; ledger of legs on durable schedules; site shops (custom offers and a filtered physical media bin, [ADR 0222](adrs/0222-physical-media-carry.md)) through Item Shops' `shopAccess` capability; the van plays the map's record formats while loaded ([ADR 0223](adrs/0223-van-shared-playback-formats.md)); road-sign theme; gas and incident funds on the shared `EscrowPoolHelper` / `collectShares`; van parts and consumables as road-trip-owned items; a map is one list of `stops`, each a `site` (a road sign the van can park at) or an `event` (something that happens on the road), and both tell their story in `beats` whose `outcomes` do the work. A `challenge` holds the van, or slows it with `pace` on an event, until someone answers in chat, uses an item from its `gear`, or its time runs out. Events can also `charge`, `wait`, `tow`, and `refuel`, in order. What each piece of gear does is on the item ([gear.ts](../packages/road-trip-map/src/gear.ts)). Read stops with `mapSites` and `mapEvents` ([ADR 0295](adrs/0295-one-stop-list-and-event-challenges.md)). Trip state changes only through the trip flow: flat typed machines (trip, site, junction, layer, vote) behind one `dispatch` in `plugin-road-trip/trip/flow/`, documented in the generated [road-trip-flow.md](road-trip-flow.md). Maps branch with layers, alternate routes, and outcomes ([ADR 0231](adrs/0231-trip-flow-and-branches.md)); [ADR 0213](adrs/0213-road-trips-v1.md)–[0217](adrs/0217-trip-funds-escrow-pool-and-levy.md), [0219](adrs/0219-trip-timeline-room-export.md); Game Studio trip simulator: [0221](adrs/0221-game-studio-trip-simulator.md))
- The Fed — `@repo/plugin-the-fed` (optional `costScale` controller; [ADR 0162](adrs/0162-economy-scale-for-game-sessions.md), [ADR 0163](adrs/0163-the-fed-economy-controller.md))
- [ADR 0006: Plugin system](adrs/0006-plugin-system-for-room-features.md)
- [ADR 0201: Plugin capability interfaces](adrs/0201-plugin-capability-interfaces.md) — `context.polls`, `schedule`, `queue`, `playback`, `catalog`
- [ADR 0202: Plugin registry package and generic settings state](adrs/0202-plugin-registry-package-and-generic-settings-state.md) — `@repo/plugins`, `EDIT_PLUGIN_SETTINGS`
- [ADR 0042: Game sessions and inventory](adrs/0042-game-sessions-and-inventory.md)
- [ADR 0097: Plugin contributeToUserGameState](adrs/0097-plugin-contribute-to-user-game-state.md)
- [ADR 0154: Plugin emit may skip USER_GAME_STATE_INVALIDATED](adrs/0154-plugin-emit-invalidates-user-state-opt-out.md)
- [ADR 0057: User personas](adrs/0057-user-personas-system.md)
- [ADR 0088: Metadata source access grants](adrs/0088-metadata-source-access-grants.md)
- [ADR 0091: Round Robin DJ plugin](adrs/0091-round-robin-dj-plugin.md) — turn eligibility, Robin persona, `DEPUTY_DJ_CHANGED`
- [ADR 0074: Quick Access admin panels](adrs/0074-quick-access-admin-panels.md) — opt-in room FloatingPanels for curated config actions
- [ADR 0075: Plugin config import actions](adrs/0075-plugin-config-import-actions.md) — schema `configImport`, plugin-owned paste parsers, web execute vs scheduler dry-run API
- [Backend Development](BACKEND_DEVELOPMENT.md) — server architecture, SystemEvents, broadcasters
