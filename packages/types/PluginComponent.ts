/**
 * Plugin Component System Types
 *
 * Allows plugins to define declarative UI components that the frontend
 * can interpret and render without plugin-specific React code.
 *
 * Architecture:
 * - Template components define the actual rendering (username, text, emoji, etc.)
 * - Plugin components are template components + placement metadata (area, showWhen)
 * - Frontends implement template components; plugins reference them by name
 */

import type { GameAttributeName } from "./GameSession"
import type { LucideIconName } from "./LucideIconKey"
import type { ItemRarity } from "./ShoppingSession"
import type { ArtworkFrame, MediaCondition, PhysicalMediaFormat } from "./Inventory"

// ============================================================================
// Placement Areas
// ============================================================================

/**
 * Areas where plugin components can be rendered.
 * Each area corresponds to a specific location in the UI.
 */
export type PluginComponentArea =
  | "playlistItem" // Near timestamp/added-by info for each track
  | "nowPlayingInfo" // Below the now playing release info
  | "nowPlayingArt" // Overlay on the release artwork
  | "nowPlayingBadge" // Badges/indicators next to the now playing title
  | "nowPlaying" // General now playing area
  | "playerControls" // Inline with the playlist / play / volume controls bar
  | "statusBar" // Slim status row: under the controls below sm, above chat from sm up (ADR 0268)
  | "userListItem" // Next to each user in the user list
  | "userList" // Top/bottom of the user list
  | "gameStateTab" // Tab content in the user's game state modal
  | "aboveChat" // Above the chat window, alongside the poll card
  | "addToQueue" // Above the search form in the Add to Queue modal

// ============================================================================
// Template Component System
// ============================================================================

/**
 * Built-in template component names that all frontends must implement.
 * These can be referenced in composite templates and plugin components.
 */
export type TemplateComponentName =
  | "username"
  | "text"
  | "text-block"
  | "heading"
  | "emoji"
  | "icon"
  | "button"
  | "badge"
  | "leaderboard"
  | "countdown"
  | "game-leaderboard"
  | "game-attribute"
  | "modifier-badge"
  | "inventory-button"
  | "inventory-grid"
  | "item-badge"
  | "shop-offer-table"
  | "current-shop-offers"
  | "quiz-question-card"
  | "bingo-card"
  | "queue-theme-brief-card"
  | "lyric-hero-card"
  | "slider"
  | "road-trip-strip"
  | "road-trip-trip-panel"
  | "road-trip-site-detail"
  | "road-trip-van-panel"
  | "road-trip-host-board"
  | "pool-card"

/**
 * Props for the username template component.
 */
export interface UsernameComponentProps {
  userId: string
  /** Fallback username to display if user is not found in current users list */
  fallback?: string
}

/**
 * Props for the text template component.
 */
export interface TextComponentProps {
  /** Text content - can be a string or CompositeTemplate for embedded components */
  content: string | CompositeTemplate
  variant?: "default" | "muted" | "bold" | "small"
  /** Font size - overrides variant-based sizing */
  size?: "xs" | "sm" | "md" | "lg"
}

/**
 * Props for text-block component (matches PluginSchemaElement text-block).
 * Renders styled text content with optional visual variants.
 *
 * When `status` is set, the web client renders a Chakra `Alert` (color/background
 * from status + `alertVariant`). Without `status`, `variant` controls a light background only.
 */
export interface TextBlockComponentProps {
  /** Content to display - string with {{placeholders}} or CompositeTemplate */
  content: string | CompositeTemplate
  /** Visual variant for plain (non-Alert) text blocks */
  variant?: "info" | "warning" | "example"
  /**
   * When set, render as a Chakra Alert with this semantic status
   * (colors background, indicator, and text).
   */
  status?: "info" | "warning" | "success" | "error"
  /** Chakra Alert visual style when `status` is set. Defaults to `subtle`. */
  alertVariant?: "subtle" | "surface" | "outline" | "solid"
  /** Show the Alert status indicator icon. Defaults to true when `status` is set. */
  showIndicator?: boolean
  /** Font size */
  size?: "xs" | "sm" | "md" | "lg"
  /** Font weight for the text content */
  fontWeight?: "normal" | "medium" | "semibold" | "bold"
}

/**
 * Props for heading component (matches PluginSchemaElement heading).
 */
export interface HeadingComponentProps {
  /** Heading text content */
  content: string | CompositeTemplate
  /** Heading level (visual size) */
  level?: 1 | 2 | 3 | 4
}

/**
 * Props for the emoji template component.
 */
export interface EmojiComponentProps {
  emoji: string
  size?: "xs" | "sm" | "md" | "lg"
}

/**
 * Props for the icon template component.
 */
export interface IconComponentProps {
  icon: LucideIconName
  size?: "sm" | "md" | "lg"
  color?: string
}

/**
 * Chakra `colorPalette` values for plugin buttons.
 * Prefer theme palettes (`primary`, `secondary`, `action`) for branded UI;
 * use semantic palettes (`red`, `green`, etc.) for status/destructive actions.
 */
export type PluginButtonColorPalette =
  | "primary"
  | "secondary"
  | "action"
  | "gray"
  | "red"
  | "orange"
  | "yellow"
  | "green"
  | "teal"
  | "blue"
  | "cyan"
  | "purple"
  | "pink"

/**
 * Props for the button template component.
 *
 * A button may either open a modal (`opensModal`) or invoke a plugin action
 * (`action`). When `action` is provided, the frontend emits
 * `EXECUTE_PLUGIN_ACTION` so the plugin's `executeAction(action, initiator)`
 * runs server-side with the clicking user as the initiator. Use
 * `confirmMessage` to gate destructive or expensive actions behind a
 * confirmation popover.
 */
export interface ButtonComponentProps {
  /** Visible text; with `iconOnly`, the accessible name only. */
  label: string
  icon?: LucideIconName
  /** Render just the icon (requires `icon`). */
  iconOnly?: boolean
  opensModal?: string
  /** Plugin action identifier - dispatched via `EXECUTE_PLUGIN_ACTION`. */
  action?: string
  /** If set, the user is asked to confirm before the action runs. */
  confirmMessage?: string
  /** Confirmation button label (defaults to "Confirm"). */
  confirmText?: string
  variant?: "solid" | "ghost" | "outline" | "link"
  size?: "xs" | "sm" | "md" | "lg"
  /** Chakra color palette (see `PluginButtonColorPalette`). */
  colorPalette?: PluginButtonColorPalette
  /** When true, the button is non-interactive. */
  disabled?: boolean
  /** When true, only room admins see this button (server must still enforce in executeAction). */
  adminOnly?: boolean
}

/**
 * Leaderboard entry format.
 */
export interface LeaderboardEntry {
  value: string
  score: number
  username?: string
}

// Forward declare CompositeTemplate (defined below)
export type CompositeTemplate = (TemplateTextPart | TemplateComponentPart)[]

/**
 * Props for the leaderboard template component.
 */
export interface LeaderboardComponentProps {
  dataKey: string
  title?: string
  rowTemplate?: string | CompositeTemplate
  maxItems?: number
  showRank?: boolean
}

/**
 * Props for the countdown template component.
 */
export interface CountdownComponentProps {
  /** Store key containing the start timestamp (ISO string or unix ms) */
  startKey: string
  /** Duration in milliseconds, or config key like "config.timeLimit" */
  duration: number | string
  /**
   * Store key holding remaining ms while the countdown is paused (e.g. a
   * playback-anchored schedule, ADR 0196). A number freezes the display at that
   * value; null/absent runs from `startKey`.
   */
  pausedRemainingKey?: string
  /**
   * Optional text/instructions to display with the countdown.
   * Can be:
   * - A string with template placeholders like {{config.fieldName}}
   * - A CompositeTemplate array (text mixed with components like emoji)
   */
  text?: string | CompositeTemplate
}

/**
 * Props for the badge template component.
 */
export interface BadgeComponentProps {
  /** Badge label text (supports template interpolation) */
  label: string | CompositeTemplate
  /** Visual variant */
  variant?: "success" | "warning" | "error" | "info"
  /** Icon name (e.g., "skip-forward", "heart", "star") */
  icon?: LucideIconName
  /** Tooltip text on hover (supports template interpolation) */
  tooltip?: string
}

/**
 * Props for the game-leaderboard template component.
 *
 * Backed by an active game session's `LeaderboardConfig.id`. The frontend
 * subscribes to `GAME_STATE_CHANGED` events to keep entries fresh.
 */
export interface GameLeaderboardComponentProps {
  /** Reference to a `LeaderboardConfig.id` on the active session. */
  leaderboardId: string
  /** Optional title override (defaults to `LeaderboardConfig.displayName`). */
  title?: string
  maxItems?: number
  showRank?: boolean
}

/**
 * Props for the game-attribute template component.
 *
 * Renders a single attribute value for a user (intended for `userListItem`).
 */
export interface GameAttributeComponentProps {
  /**
   * Attribute name (e.g. `"score"`, `"coin"`, `"potion-shop:potions-used"`).
   * Supports template interpolation (`{{userId}}` etc.).
   */
  attribute: string
  /** Display format hint. */
  format?: "number" | "currency" | "health-bar"
  /** Optional icon shown alongside the value. */
  icon?: LucideIconName
  /** Optional label displayed next to the value. */
  label?: string
}

/**
 * Props for the modifier-badge template component.
 * Shows a badge for the named modifier when active for the contextual user.
 */
export interface ModifierBadgeComponentProps {
  /** Modifier name to watch for (e.g. `"poisoned"`). */
  modifier: string
  /** Visual variant. */
  variant?: "success" | "warning" | "error" | "info"
  /** Optional label/icon overrides. */
  label?: string
  icon?: LucideIconName
}

/**
 * Props for the inventory-button template component.
 * Opens the inventory grid in a modal when clicked.
 */
export interface InventoryButtonComponentProps {
  label: string
  icon?: LucideIconName
  /** Modal id to open (must reference a modal containing an inventory-grid). */
  opensModal: string
}

/**
 * Props for the inventory-grid template component.
 *
 * Renders the current user's inventory. Designed to be placed inside a modal.
 */
export interface InventoryGridComponentProps {
  showQuantity?: boolean
  allowUse?: boolean
  allowTrade?: boolean
  /** Optional filter by source plugin. */
  filterSourcePlugin?: string
}

/**
 * Props for the item-badge template component.
 *
 * Renders a small badge on a user list row when the contextual user owns at
 * least one of the referenced item.
 */
export interface ItemBadgeComponentProps {
  /** Fully-qualified `ItemDefinition.id` (e.g. `"potion-shop:speed-potion"`). */
  definitionId: string
  showQuantity?: boolean
}

/** One row in a `shop-offer-table` (game shop / catalog UI). */
export interface ShopOfferTableRow {
  /** Lucide icon key (e.g. `disc-2`). */
  icon: LucideIconName
  name: string
  description: string
  /** Price in `balanceAttribute` units (e.g. coins). Displayed in the UI and used for afford checks. */
  price: number
  /** Plugin component store key for in-stock quantity (e.g. `skipTokenStock`). */
  quantityStoreKey: string
  /** Plugin action dispatched when Buy is clicked (`EXECUTE_PLUGIN_ACTION`). */
  action: string
  /** Buy button label (default `Buy`). */
  buyLabel?: string
  /**
   * If set, opening the buy flow shows a confirmation popover before
   * `EXECUTE_PLUGIN_ACTION` runs (same behavior as `button.confirmMessage`).
   */
  confirmMessage?: string
  /** Label on the popover confirm button (defaults to `Confirm` in the template). */
  confirmText?: string
  /**
   * Attribute compared against `price` for afford checks (default `coin`).
   */
  balanceAttribute?: GameAttributeName
  /** Item rarity for display styling (e.g. color-coded tag). */
  itemRarity?: ItemRarity
  /** Physical Media wear tier when this row is a record offer (ADR 0155). */
  condition?: MediaCondition
  /** Format token for condition-specific artwork frames (ADR 0155). */
  mediaFormat?: PhysicalMediaFormat
  /** Physical Media presentation overlay when cover art is present. */
  artworkFrame?: ArtworkFrame
}

/**
 * Tabular shop listing: icon, item (name + description), price, qty, buy action.
 * Intended for `area: "gameStateTab"` inside a plugin tab.
 */
export interface ShopOfferTableComponentProps {
  rows: ShopOfferTableRow[]
}

/**
 * Renders the current user's shopping-session offers from
 * `UserGameStateContext.getPluginState(pluginName)` (`currentShopInstance`).
 * No template props — avoids duplicating offer rows in the schema (ADR 0097).
 */
export type CurrentShopOffersComponentProps = {}

/**
 * Renders the current user's playlist bingo card from
 * `UserGameStateContext.getPluginState(pluginName)` (`card`).
 * No template props — same pattern as `current-shop-offers` (ADR 0097).
 */
export type BingoCardComponentProps = {}

/**
 * Renders the current user's Queue Theme assignment from
 * `UserGameStateContext.getPluginState(pluginName)` (`theme`, `isDecoy`).
 * No template props — same pattern as `bingo-card` (ADR 0097).
 */
export type QueueThemeBriefCardComponentProps = {}

/**
 * Props for the lyric-hero-card template (Lyric Hero plugin).
 * Cooperative mode reads the shared puzzle from the plugin store; competitive /
 * inclusive prefer `pluginUserState` (ADR 0097) with live MY_PUZZLE store merges.
 */
export interface LyricHeroCardComponentProps {
  /** Guess-input placeholder. Per-phrase hint copy is `store.puzzle.hint`. */
  hint?: string
}

/**
 * Room-visible slice of an escrow pool (ADR 0217), built by the owning plugin
 * so `pool-card` stays copy-free. No per-user pledge rows beyond the top few.
 */
export type PoolCardView = {
  id: string
  title: string
  /** Emoji shown before the eyebrow. */
  icon?: string
  /** Small label above the title ("Crowdfunding · Funding", "Gas fund"). */
  eyebrow?: string
  subtitle?: string
  /** Small heading above `body` ("Rewards"). */
  bodyLabel?: string
  /** Longer text under the title (emoji parsed). */
  body?: string
  goal: number
  raised: number
  startedAt: number
  /** Countdown end; null hides the bar. */
  endsAt: number | null
  /** Whether pledges are accepted right now. */
  open: boolean
  topContributors?: { name: string; amount: number }[]
}

/**
 * Props for the shared pool-card (ADR 0217): Kickstarter campaigns and road-trip
 * voluntary funds. The view comes from the plugin store at `poolKey`; pledges
 * call `pledgeAction` with `{ amount }`.
 */
export interface PoolCardComponentProps {
  /** Store key holding a `PoolCardView | null`. Default `"pool"`. */
  poolKey?: string
  pledgeAction: string
  /** Pledge button label. Default "Chip in". */
  pledgeLabel?: string
  /** Prefilled pledge amount. Default 5. */
  defaultAmount?: number
}

/**
 * Props for the road-trip-strip (Road Trip, ADR 0213): the route line in
 * `statusBar` (ADR 0268), with the van dot interpolated locally.
 */
export interface RoadTripStripComponentProps {
  /** Store key holding the `TripStore`. Default `"trip"`. */
  tripKey?: string
  /** Plugin tab id (without the plugin prefix) opened on tap. Default `"trip"`. */
  tabId?: string
}

/** Props for the road-trip Trip tab body: route, site list, and site detail on the nav stack. */
export interface RoadTripTripPanelComponentProps {
  /** Store key holding the `TripStore`. Default `"trip"`. */
  tripKey?: string
}

/** Props for a road-trip site detail frame (Game State nav stack, ADR 0104 / 0106). */
export interface RoadTripSiteDetailComponentProps {
  siteId: string
  /** Store key holding the `TripStore`. Default `"trip"`. */
  tripKey?: string
}

/** Props for the road-trip Van tab body: gas gauge, range, next gas site, and price (M7). */
export interface RoadTripVanPanelComponentProps {
  /** Store key holding the `TripStore`. Default `"trip"`. */
  tripKey?: string
}

/**
 * Props for the road-trip admin host board (ADR 0257): switches for layers and
 * key items. Roster comes from the `hostBoard` action, not the public store.
 */
export interface RoadTripHostBoardComponentProps {
  /** Which groups to show. Default `"both"`. */
  group?: "layers" | "keys" | "both"
  /** Store key holding the `TripStore` (used only to refetch after TRIP_UPDATED). Default `"trip"`. */
  tripKey?: string
  /** When true, only room admins see this board. */
  adminOnly?: boolean
}

/**
 * Props for the quiz-question-card template component (Quiz Sessions plugin).
 *
 * The card reads live quiz state from the plugin store; props only tune which
 * store keys it reads and the guest-facing hint. Intended for `area: "aboveChat"`.
 * Renders nothing when there is no active question.
 */
export interface QuizQuestionCardComponentProps {
  /** Store key holding the active `PublicQuizQuestion` (or null). Default `"activeQuestion"`. */
  questionKey?: string
  /** Store key holding the last correct-answer notice `{ userId, questionId }`. Default `"lastCorrectAnswer"`. */
  lastCorrectKey?: string
  /**
   * Store key holding `{ startAt, endAt }` for the auto-advance ExpiryBar.
   * Default `"autoAdvanceDeadline"`.
   */
  autoAdvanceKey?: string
  /** Hint shown to guests who have not answered the active question yet. */
  hint?: string
}

/**
 * Props for the slider template component.
 *
 * Reads its value from the plugin store via `dataKey`. On commit, dispatches
 * `EXECUTE_PLUGIN_ACTION` with `params` containing the new volume (0-100).
 */
export interface SliderComponentProps {
  /** Store key for the current value (e.g. `"volume"`). */
  dataKey: string
  label?: string
  /** Icon shown instead of `label` when present (e.g. a speaker icon for a volume slider). */
  icon?: LucideIconName
  min?: number
  max?: number
  step?: number
  /** Plugin action identifier - dispatched via `EXECUTE_PLUGIN_ACTION`. */
  action: string
  /** Param name sent in EXECUTE_PLUGIN_ACTION params. Defaults to `dataKey`. */
  paramKey?: string
  /** When true, only room admins see this slider. */
  adminOnly?: boolean
}

/**
 * Type-safe mapping of component names to their props.
 */
export interface TemplateComponentPropsMap {
  username: UsernameComponentProps
  text: TextComponentProps
  "text-block": TextBlockComponentProps
  heading: HeadingComponentProps
  emoji: EmojiComponentProps
  icon: IconComponentProps
  button: ButtonComponentProps
  badge: BadgeComponentProps
  leaderboard: LeaderboardComponentProps
  countdown: CountdownComponentProps
  "game-leaderboard": GameLeaderboardComponentProps
  "game-attribute": GameAttributeComponentProps
  "modifier-badge": ModifierBadgeComponentProps
  "inventory-button": InventoryButtonComponentProps
  "inventory-grid": InventoryGridComponentProps
  "item-badge": ItemBadgeComponentProps
  "shop-offer-table": ShopOfferTableComponentProps
  "current-shop-offers": CurrentShopOffersComponentProps
  "quiz-question-card": QuizQuestionCardComponentProps
  "bingo-card": BingoCardComponentProps
  "queue-theme-brief-card": QueueThemeBriefCardComponentProps
  "lyric-hero-card": LyricHeroCardComponentProps
  "pool-card": PoolCardComponentProps
  slider: SliderComponentProps
  "road-trip-strip": RoadTripStripComponentProps
  "road-trip-trip-panel": RoadTripTripPanelComponentProps
  "road-trip-site-detail": RoadTripSiteDetailComponentProps
  "road-trip-van-panel": RoadTripVanPanelComponentProps
  "road-trip-host-board": RoadTripHostBoardComponentProps
}

// ============================================================================
// Composite Template System
// ============================================================================

/**
 * Text part - renders plain text with variable interpolation.
 */
export interface TemplateTextPart {
  type: "text"
  /** Text content with {{variable}} placeholders */
  content: string
}

/**
 * Component part - renders a frontend component with dynamic props.
 */
export interface TemplateComponentPart {
  type: "component"
  /** Component name - must be a registered template component */
  name: TemplateComponentName
  /** Props passed to component - values can use {{variable}} syntax */
  props: Record<string, string>
}

// ============================================================================
// Plugin Component System
// ============================================================================

/**
 * Metadata that plugins add to template components for placement and behavior.
 */
export interface PluginComponentMetadata {
  /** Unique identifier for this component within the plugin */
  id: string
  /** Where the component should be rendered */
  area: PluginComponentArea
  /**
   * Component is only shown when condition(s) are met.
   * Checks both config and store values.
   * If an array is provided, ALL conditions must be true (AND logic).
   *
   * @example
   * // Simple truthy check on config field
   * showWhen: { field: "enabled", value: true }
   *
   * // Check store value
   * showWhen: { field: "isSkipped", value: true }
   *
   * // Multiple conditions (AND)
   * showWhen: [
   *   { field: "enabled", value: true },
   *   { field: "showCountdown", value: true }
   * ]
   */
  showWhen?: import("./Plugin").ShowWhenCondition | import("./Plugin").ShowWhenCondition[]
}

/**
 * Plugin component definition - combines template component props with placement metadata.
 * This is a discriminated union of all template components + metadata.
 */
export type PluginComponentDefinition =
  | (PluginComponentMetadata & { type: "username" } & UsernameComponentProps)
  | (PluginComponentMetadata & { type: "text" } & TextComponentProps)
  | (PluginComponentMetadata & { type: "text-block" } & TextBlockComponentProps)
  | (PluginComponentMetadata & { type: "heading" } & HeadingComponentProps)
  | (PluginComponentMetadata & { type: "emoji" } & EmojiComponentProps)
  | (PluginComponentMetadata & { type: "icon" } & IconComponentProps)
  | (PluginComponentMetadata & { type: "button" } & ButtonComponentProps)
  | (PluginComponentMetadata & { type: "badge" } & BadgeComponentProps)
  | (PluginComponentMetadata & { type: "leaderboard" } & LeaderboardComponentProps)
  | (PluginComponentMetadata & { type: "countdown" } & CountdownComponentProps)
  | (PluginComponentMetadata & { type: "game-leaderboard" } & GameLeaderboardComponentProps)
  | (PluginComponentMetadata & { type: "game-attribute" } & GameAttributeComponentProps)
  | (PluginComponentMetadata & { type: "modifier-badge" } & ModifierBadgeComponentProps)
  | (PluginComponentMetadata & { type: "inventory-button" } & InventoryButtonComponentProps)
  | (PluginComponentMetadata & { type: "inventory-grid" } & InventoryGridComponentProps)
  | (PluginComponentMetadata & { type: "item-badge" } & ItemBadgeComponentProps)
  | (PluginComponentMetadata & { type: "shop-offer-table" } & ShopOfferTableComponentProps)
  | (PluginComponentMetadata & { type: "current-shop-offers" } & CurrentShopOffersComponentProps)
  | (PluginComponentMetadata & { type: "quiz-question-card" } & QuizQuestionCardComponentProps)
  | (PluginComponentMetadata & { type: "bingo-card" } & BingoCardComponentProps)
  | (PluginComponentMetadata & { type: "queue-theme-brief-card" } & QueueThemeBriefCardComponentProps)
  | (PluginComponentMetadata & { type: "lyric-hero-card" } & LyricHeroCardComponentProps)
  | (PluginComponentMetadata & { type: "pool-card" } & PoolCardComponentProps)
  | (PluginComponentMetadata & { type: "slider" } & SliderComponentProps)
  | (PluginComponentMetadata & { type: "road-trip-strip" } & RoadTripStripComponentProps)
  | (PluginComponentMetadata & { type: "road-trip-trip-panel" } & RoadTripTripPanelComponentProps)
  | (PluginComponentMetadata & { type: "road-trip-site-detail" } & RoadTripSiteDetailComponentProps)
  | (PluginComponentMetadata & { type: "road-trip-van-panel" } & RoadTripVanPanelComponentProps)
  | (PluginComponentMetadata & { type: "road-trip-host-board" } & RoadTripHostBoardComponentProps)
  | PluginModalComponent // Modal is special - it contains children
  | PluginTabComponent // Tab is a container for game state modal tabs

/**
 * Type aliases for convenience when working with specific component types.
 */
export type PluginTextComponent = PluginComponentMetadata & { type: "text" } & TextComponentProps
export type PluginTextBlockComponent = PluginComponentMetadata & {
  type: "text-block"
} & TextBlockComponentProps
export type PluginHeadingComponent = PluginComponentMetadata & {
  type: "heading"
} & HeadingComponentProps
export type PluginEmojiComponent = PluginComponentMetadata & { type: "emoji" } & EmojiComponentProps
export type PluginIconComponent = PluginComponentMetadata & { type: "icon" } & IconComponentProps
export type PluginButtonComponent = PluginComponentMetadata & {
  type: "button"
} & ButtonComponentProps
export type PluginBadgeComponent = PluginComponentMetadata & { type: "badge" } & BadgeComponentProps
export type PluginLeaderboardComponent = PluginComponentMetadata & {
  type: "leaderboard"
} & LeaderboardComponentProps
export type PluginUsernameComponent = PluginComponentMetadata & {
  type: "username"
} & UsernameComponentProps
export type PluginCountdownComponent = PluginComponentMetadata & {
  type: "countdown"
} & CountdownComponentProps
export type PluginShopOfferTableComponent = PluginComponentMetadata & {
  type: "shop-offer-table"
} & ShopOfferTableComponentProps

/**
 * Modal component - special container that can hold other components.
 * Requires a button with `opensModal` pointing to this modal's ID.
 */
export interface PluginModalComponent extends PluginComponentMetadata {
  type: "modal"
  title: string
  size?: "sm" | "md" | "lg" | "xl"
  children: PluginComponentDefinition[]
}

/**
 * Tab component - registers a tab in the user's game state modal.
 *
 * Plugins can register tabs to provide additional UI within the game state
 * modal (which always has a built-in "Inventory" tab as the first entry).
 * The tab's `children` are rendered when the tab is selected.
 *
 * Tabs are only valid inside `area: "gameStateTab"`.
 *
 * @example
 * ```typescript
 * {
 *   id: "music-shop-tab",
 *   type: "tab",
 *   area: "gameStateTab",
 *   label: "Shop",
 *   icon: "ShoppingCart",
 *   showWhen: { field: "enabled", value: true },
 *   children: [
 *     { id: "shop-stock", type: "text-block", area: "gameStateTab",
 *       content: "{{skipTokenStock}} in stock" },
 *     { id: "buy-skip-token", type: "button", area: "gameStateTab",
 *       label: "Buy ({{config.skipTokenPrice}} coins)", action: "buySkipToken" },
 *   ],
 * }
 * ```
 */
export interface PluginTabComponent extends PluginComponentMetadata {
  type: "tab"
  /** Tab label shown in the tab bar */
  label: string
  /** Optional icon name to display in the tab bar */
  icon?: LucideIconName
  /** Components rendered when this tab is selected */
  children: PluginComponentDefinition[]
  /**
   * The tab body fills the Game surface's height instead of scrolling as a
   * whole, so a child can run its own scroll area (like the Storage tab).
   */
  fillHeight?: boolean
}

// ============================================================================
// Schema Types
// ============================================================================

/**
 * Plugin component schema returned by getComponentSchema().
 * Defines all UI components and their data requirements.
 */
export interface PluginComponentSchema {
  components: PluginComponentDefinition[]
  /**
   * List of keys in the plugin's internal store that should be updated
   * when a plugin event with a matching key in its payload is received.
   */
  storeKeys?: string[]
}

/**
 * Plugin component state - key-value store for component data.
 */
export type PluginComponentState = Record<string, unknown>

/**
 * Combined store for all plugin component states.
 * Structure: { [pluginName]: { [storeKey]: value } }
 */
export type PluginComponentStores = Record<string, PluginComponentState>
