# Plugin Components


Define declarative UI components that render in the frontend without React code in your plugin.

### Component Schema

```typescript
import type { PluginComponentSchema, PluginComponentState } from "@repo/types"

getComponentSchema(): PluginComponentSchema {
  return {
    components: [
      // Text with countdown timer
      {
        id: "countdown-text",
        type: "text-block",
        area: "nowPlaying",
        showWhen: { field: "showCountdown", value: true },
        content: [
          { type: "text", content: "React with " },
          { type: "component", name: "emoji", props: { emoji: "{{config.reactionType}}" } },
          { type: "text", content: " to keep playing" },
        ],
      },

      // Countdown timer
      {
        id: "countdown-timer",
        type: "countdown",
        area: "nowPlaying",
        showWhen: { field: "showCountdown", value: true },
        startKey: "trackStartTime",      // Read from store
        duration: "config.timeLimit",     // Read from config
      },

      // Badge
      {
        id: "skipped-badge",
        type: "badge",
        area: "nowPlayingBadge",
        showWhen: { field: "isSkipped", value: true },
        label: "Skipped",
        variant: "warning",
        icon: "skip-forward",
        tooltip: "{{voteCount}}/{{requiredCount}} votes",
      },

      // Button that opens modal
      {
        id: "leaderboard-button",
        type: "button",
        area: "userList",
        showWhen: { field: "enabled", value: true },
        label: "{{config.wordLabel:pluralize:2}} Leaderboard",
        icon: "trophy",
        opensModal: "leaderboard-modal",
      },

      // Modal with nested components
      {
        id: "leaderboard-modal",
        type: "modal",
        area: "userList",
        title: "{{config.wordLabel:pluralize:2}} Leaderboard",
        size: "lg",
        children: [
          {
            id: "users-leaderboard",
            type: "leaderboard",
            area: "userList",
            dataKey: "usersLeaderboard",
            title: "Top Users",
            rowTemplate: [
              { type: "component", name: "username", props: { userId: "{{value}}" } },
              { type: "text", content: ": {{score}} {{config.wordLabel:pluralize:score}}" },
            ],
            maxItems: 10,
            showRank: true,
          },
        ],
      },
    ],

    // Keys that trigger component updates from plugin events
    storeKeys: ["showCountdown", "trackStartTime", "isSkipped", "voteCount", "requiredCount"],
  }
}
```

### Component Areas

| Area              | Location                             | Item Context Available |
| ----------------- | ------------------------------------ | ---------------------- |
| `nowPlaying`      | Below now playing info               | No                     |
| `nowPlayingInfo`  | Inline with now playing details      | No                     |
| `nowPlayingBadge` | Badge area near title                | No                     |
| `nowPlayingArt`   | Overlay on album art                 | No                     |
| `playerControls`  | Player controls bar, after playlist / play / volume (desktop and mobile) | No |
| `statusBar`       | Slim status row in the track-reactions bar below `sm` ([ADR 0269](../adrs/0269-status-bar-in-reactions-row.md)), and above the chat from `sm` up ([ADR 0268](../adrs/0268-status-bar-plugin-area.md)) | No |
| `playlistItem`    | Per-track in playlist                | Yes (track data)       |
| `userList`        | User list section                    | No                     |
| `userListItem`    | Per-user in list                     | Yes (user data)        |
| `gameStateTab`    | Tab content in user game state modal | No                     |
| `aboveChat`       | Above the chat window                | No                     |
| `addToQueue`      | Above the search form in Add to Queue | No (use `viewer.*`)   |

### Component Types

| Type               | Description                | Key Props                                                       |
| ------------------ | -------------------------- | --------------------------------------------------------------- |
| `text`             | Inline text                | `content`, `variant`                                            |
| `text-block`       | Block text / Alert         | `content`, `variant`, `status?`, `alertVariant?`, `fontWeight?`, `showIndicator?`, `size` |
| `heading`          | Section heading            | `content`, `level`                                              |
| `emoji`            | Emoji display              | `emoji`, `size`                                                 |
| `icon`             | Icon display               | `icon`, `size`, `color`                                         |
| `button`           | Clickable button           | `label`, `icon`, `iconOnly`, `opensModal`, `action`, `confirmMessage` |
| `badge`            | Status badge               | `label`, `variant`, `icon`, `tooltip`                           |
| `leaderboard`      | Ranked list                | `dataKey`, `title`, `rowTemplate`, `maxItems`                   |
| `countdown`        | Timer display              | `startKey`, `duration`, `text`, `pausedRemainingKey?`           |
| `modal`            | Dialog container           | `title`, `size`, `children`                                     |
| `tab`              | Tab in game state modal    | `label`, `icon?`, `children` (only in `gameStateTab`)           |
| `game-leaderboard` | Session leaderboard        | `leaderboardId`, `title?`, `maxItems`, `showRank`               |
| `game-attribute`   | One attribute value        | `attribute`, `format?`, `icon?`, `label?`                       |
| `modifier-badge`   | Active modifier hint       | `modifier`, `variant?`, `label?`, `icon?`                       |
| `inventory-button` | Opens inventory modal      | `label`, `opensModal`, `icon?`                                  |
| `inventory-grid`   | Item grid (often in modal) | `showQuantity`, `allowUse`, `allowTrade`, `filterSourcePlugin?` |
| `item-badge`       | Owns-item indicator        | `definitionId`, `showQuantity`                                  |
| `quiz-question-card` | Quiz above-chat card     | `questionKey?`, `hint?` (input placeholder)                     |
| `pool-card`        | Coin pool card (`aboveChat`) | `pledgeAction`, `poolKey?` (store key with a `PoolCardView`, default `"pool"`), `pledgeLabel?`, `defaultAmount?`. Pledges call `pledgeAction` with `{ amount }` ([ADR 0217](../adrs/0217-trip-funds-escrow-pool-and-levy.md)) |
| `lyric-hero-card`  | Lyric Hero above-chat card | `hint?` (guess-input placeholder); per-phrase copy is `store.puzzle.hint` |
| `queue-theme-brief-card` | Queue Theme brief     | (none — reads `pluginUserState`)                                |
| `bingo-card`       | Playlist Bingo card        | (none — reads `pluginUserState`)                                |
| `slider`           | Value slider + action      | `dataKey`, `action`, `paramKey?`                                |

**Available Icons:**

`trophy`, `star`, `medal`, `award`, `heart`, `skip-forward`, `swords`,
`coins`, `shopping-cart`, `package`

### Per-Item Components

Components in `userListItem` or `playlistItem` areas render once per item (user or track). These areas provide an `itemContext` with item-specific data that can be used in `showWhen` conditions.

#### User List Item Context

For `userListItem` components, the following fields are available:

| Field        | Type      | Description                      |
| ------------ | --------- | -------------------------------- |
| `userId`     | `string`  | The user's unique ID             |
| `isDeputyDj` | `boolean` | Whether the user is a deputy DJ  |
| `isDj`       | `boolean` | Whether the user is currently DJ |
| `isAdmin`    | `boolean` | Whether the user is room admin   |

#### Using Item Context in showWhen

Use the `item.` prefix to check item context values:

```typescript
{
  id: "deputy-badge",
  type: "icon",
  area: "userListItem",
  icon: "star",
  color: "yellow.400",
  showWhen: [
    { field: "enabled", value: true },           // Check plugin config
    { field: "item.isDeputyDj", value: true },   // Check item context
  ],
}
```

#### Viewer Context and Membership Operators

Plugin component stores are room-wide. For per-viewer visibility (e.g. Add to Queue entitlement copy), use the `viewer.*` prefix and optional membership operators on `showWhen`:

| Path / operator | Meaning |
| --------------- | ------- |
| `viewer.userId` | Current viewing user's id |
| `viewer.isAdmin` | Whether the viewer is a room admin |
| `{ field, includes: "viewer.userId" }` | `field` (array in config/store) contains the viewer id |
| `{ field, notIncludes: "viewer.userId" }` | `field` does not contain the viewer id |

When `includes` or `notIncludes` is set, equality `value` is ignored. Membership paths may also be `item.*` or bare config/store keys.

```typescript
{
  id: "your-turn",
  type: "text-block",
  area: "addToQueue",
  status: "success",           // Chakra Alert status (info | warning | success | error)
  alertVariant: "subtle",      // subtle | surface | outline | solid
  fontWeight: "semibold",
  content: "It's your turn",
  showWhen: [
    { field: "enabled", value: true },
    { field: "eligibleUserIds", includes: "viewer.userId" },
  ],
}
```

When `status` is set, `text-block` renders as a Chakra `Alert` (colored background + optional indicator). Without `status`, the legacy `variant` (`info` / `warning` / `example`) only tweaks a light background.

#### Example: Competitive Mode Icon

Show a sword icon next to deputy DJs when competitive mode is enabled:

```typescript
getComponentSchema(): PluginComponentSchema {
  return {
    components: [
      {
        id: "competitive-user-icon",
        type: "icon",
        area: "userListItem",
        icon: "swords",
        size: "sm",
        color: "orange.400",
        showWhen: [
          { field: "enabled", value: true },
          { field: "competitiveModeEnabled", value: true },
          { field: "item.isDeputyDj", value: true },
        ],
      },
      // ... other components
    ],
    storeKeys: ["competitiveModeEnabled"],
  }
}
```

The icon will only appear for users where:

1. The plugin is enabled (`config.enabled === true`)
2. Competitive mode is on (`config.competitiveModeEnabled === true` or `store.competitiveModeEnabled === true`)
3. The specific user is a deputy DJ (`itemContext.isDeputyDj === true`)

### Component State

Provide initial state for components:

```typescript
async getComponentState(): Promise<PluginComponentState> {
  if (!this.context) return {}

  const config = await this.getConfig()
  if (!config?.enabled) {
    return { showCountdown: false }
  }

  const nowPlaying = await this.context.queue.getNowPlaying(this.context.roomId)

  return {
    showCountdown: true,
    trackStartTime: nowPlaying?.playedAt
      ? new Date(nowPlaying.playedAt).getTime()
      : null,
    isSkipped: false,
    voteCount: 0,
    requiredCount: 5,
  }
}
```

### Updating Component State

Emit plugin events to update component state. The frontend automatically updates `storeKeys` from event payloads:

```typescript
// When track starts
await this.emit("TRACK_STARTED", {
  showCountdown: true,
  trackStartTime: Date.now(),
})

// When track is skipped
await this.emit("TRACK_SKIPPED", {
  isSkipped: true,
  voteCount: 3,
  requiredCount: 5,
})

// When plugin is disabled
await this.emit("PLUGIN_DISABLED", {
  showCountdown: false,
})
```

### Template Interpolation

Use `{{field}}` syntax in component props:

| Syntax                      | Description              |
| --------------------------- | ------------------------ |
| `{{field}}`                 | Simple value             |
| `{{field:duration}}`        | Format as duration       |
| `{{field:percentage}}`      | Format as percentage     |
| `{{field:pluralize:count}}` | Pluralize based on count |
| `{{config.fieldName}}`      | Value from plugin config |

### Composite Templates

Mix text and components:

```typescript
content: [
  { type: "text", content: "User " },
  { type: "component", name: "username", props: { userId: "{{value}}" } },
  { type: "text", content: " scored {{score}} points" },
]
```


## Game State Tabs

The user's **Game State modal** (opened via the game state button in the room header) is a tabbed container. The first tab is always the built-in **Inventory** tab (with attribute stats, items, and Use / Sell buttons). Plugins can register additional tabs declaratively.

### Registering a tab

Use the `gameStateTab` area together with the `tab` component type in `getComponentSchema()`:

```typescript
getComponentSchema(): PluginComponentSchema {
  return {
    components: [
      {
        id: "music-shop-tab",
        type: "tab",
        area: "gameStateTab",
        label: "Shop",
        icon: "shopping-cart",
        // Tab is hidden when these conditions don't match.
        showWhen: [
          { field: "enabled", value: true },
          { field: "isSellingItems", value: true },
        ],
        children: [
          // Anything renderable in `gameStateTab`. Reuse template
          // components like `text-block`, `heading`, `button`,
          // `game-attribute`, etc.
          {
            id: "shop-coin-balance",
            type: "game-attribute",
            area: "gameStateTab",
            attribute: "coin",
            label: "Your balance",
            icon: "coins",
          },
          {
            id: "shop-skip-token-stock",
            type: "text-block",
            area: "gameStateTab",
            content: "{{skipTokenStock}} in stock",
          },
          {
            id: "shop-buy-skip-token",
            type: "button",
            area: "gameStateTab",
            label: "Buy ({{config.skipTokenPrice}} coins)",
            action: "buySkipToken",
          },
        ],
      },
    ],
    storeKeys: ["skipTokenStock"],
  }
}
```

Tabs render in **registration order**; the built-in **Inventory** tab is always first.

A tab's `showWhen` checks config fields first, then the plugin's store. So a tab can follow live state, e.g. road-trip's Trip tab uses `showWhen: { field: "tripActive", value: true }` with `tripActive` in `storeKeys` ([ADR 0213](../adrs/0213-road-trips-v1.md)).

By default the whole tab body scrolls. Set `fillHeight: true` on the tab to make its body fill the Game surface's height instead, the way the built-in Storage tab does. Each child is stretched to share that height and must scroll its own overflow. Road-trip's Trip panel uses this to keep its header fixed above a scrolling trip log that stays pinned to the newest entries.

### Plugin detail pages

A tab component can push a detail page onto the Game State nav stack with a generic plugin frame: `{ kind: "plugin", pluginName, view, title, params? }`. `view` is any registered template component name; it renders inside the plugin's component provider with `params` as props, and the breadcrumb returns to the tab. Road-trip's site detail (`road-trip-site-detail`, `params: { siteId }`) uses this via `useOpenTabDetail`.

### `game-attribute` and `UserGameStateContext`

Plugin tab content is rendered inside a `UserGameStateContext`, which exposes the current user's attributes, inventory, and active session. The `game-attribute` template component reads from this context, so `{ type: "game-attribute", attribute: "coin" }` displays the user's live coin balance without any additional wiring.

If you need to read game state from custom React components, import the hook:

```tsx
import { useUserGameState } from "@/components/Modals/UserGameStateContext"

function MyTabContent() {
  const gs = useUserGameState()
  if (!gs) return null
  return <span>{gs.getAttribute("coin")} coins</span>
}
```

The context is `null` outside the game state modal, so components can render meaningful fallbacks when used elsewhere.

Private per-user plugin data arrives in **`pluginUserState`** (keyed by plugin name). Read it with **`gs.getPluginState(pluginName)`** — see [Per-User State](per-user-state.md) and [ADR 0097](../adrs/0097-plugin-contribute-to-user-game-state.md).

For **Item Shops** sell previews, `getPluginState("item-shops")` yields `{ currentShopInstance }`. Persisted fields **`listedShortIds`**, optional **`listedPriceOverrides`**, and **`listedBuybackRate` / `unlistedBuybackRate`** match server sell-back math so the web client can quote refunds (e.g. `quoteItemShopsSellCoins`) without bundling the full shop catalog.

For **Playlist Bingo**, `getPluginState("playlist-bingo")` yields `{ card }` (`PlaylistBingoUserGameState`) when a bingo round is active. The `bingo-card` and `current-shop-offers` templates both use `getPluginState` with the component's `pluginName`.

For **Queue Theme**, `getPluginState("queue-theme")` yields `{ theme, isDecoy }` (`QueueThemeUserGameState` in `@repo/types`) during an active round. The `queue-theme-brief-card` template renders above chat and in Add to Queue; public store only exposes `roundActive` / `decoyMode` / standings (never the real theme string).

### Inventory actions

The built-in Inventory tab exposes per-item buttons:

- **Use** – emitted as `USE_INVENTORY_ITEM { itemId, targetUserId?, …, formValues? }`. Entity targets (`requiresTarget`: `user`, `queueItem`, `inventoryItems`, etc.) add the matching target fields. Authored fields from **`useForm`** arrive as **`formValues`**. When both apply, the picker runs first, then the form ([ADR 0193](../adrs/0193-item-use-forms-composed-with-target-pickers.md)). Passed through as **`callContext`** to `onItemUsed`. See [ADR 0045](../adrs/0045-inventory-item-targeting.md), [ADR 0187](../adrs/0187-declarative-item-use-forms.md).
- **Sell** – emitted as `SELL_INVENTORY_ITEM { itemId }`. Routes to the source plugin's `onItemSold` (typically `ShopHelper.sell`).

The buttons render automatically based on the `ItemDefinition` flags: **Use** appears for `consumable` items, **Sell** appears for `tradeable` items with a positive `coinValue`. For **item-shops** items, the built-in tab only shows **Sell** while a shop visit is open (`getPluginState("item-shops")?.currentShopInstance`); the button label can include the quoted coin refund using instance listing fields above. The server responds with `INVENTORY_ACTION_RESULT { success, message, refund? }`.

---
