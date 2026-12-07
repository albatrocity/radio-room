import { z } from "zod"
import { presentationThemeSchema } from "./PresentationTheme"
import { reactionSchema } from "./Reaction"
import { userSchema } from "./User"

// =============================================================================
// ChatMessage Meta Schema
// =============================================================================

/** Baked speaker for `meta.type: "dialogue"` (ADR 0254). */
export const chatDialogueSpeakerSchema = z.object({
  name: z.string().min(1).max(40),
  icon: z.string().max(16).optional(),
  imageUrl: z.string().url().optional(),
})
export type ChatDialogueSpeaker = z.infer<typeof chatDialogueSpeakerSchema>

export const chatMessageMetaSchema = z.object({
  status: z.enum(["error", "success", "warning", "info"]).optional(),
  /**
   * `alert` is a notice. `prose` is a wrapping paragraph, not a road sign.
   * `site` is a site's arrival or departure narrative: the info-alert row,
   * with `icon` as the site glyph instead of the status indicator (ADR 0238).
   * `dialogue` is a named character speech bubble (ADR 0254).
   */
  type: z.enum(["alert", "prose", "site", "dialogue"]).nullable().optional(),
  title: z.string().nullable().optional(),
  /**
   * User ids whose public label was masked in `content`, in left-to-right order
   * of `maskedLabel` (default `PRESENTED_IDENTITY_ANONYMOUS_LABEL`, `"Somebody"`)
   * occurrences. X-Ray viewers substitute real names (ADR 0149 / 0150).
   */
  maskedUserIds: z.array(z.string()).optional(),
  /** Label token replaced when piercing `maskedUserIds` (default `"Somebody"`). */
  maskedLabel: z.string().optional(),
  /** Themed rendering for alert messages (ADR 0216); `status` picks the variant. */
  theme: presentationThemeSchema.optional(),
  /** Short glyph shown by themed renderers: an emoji, or a Lucide icon name ("Van"). */
  icon: z.string().max(16).optional(),
  /** Baked character for `type: "dialogue"` (ADR 0254). */
  speaker: chatDialogueSpeakerSchema.optional(),
  /** A button under a system message that opens part of the room UI. */
  action: z
    .object({
      label: z.string().max(40),
      /** Game modal tab, keyed `${pluginName}:${schemaTabId}`. */
      target: z.object({ surface: z.literal("gameState"), tabId: z.string() }),
    })
    .optional(),
})

export type ChatMessageAction = NonNullable<z.infer<typeof chatMessageMetaSchema>["action"]>

// =============================================================================
// Text effects & segments (plugin-driven rich chat; client maps to styles)
// =============================================================================

export const textEffectSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("size"),
    /** Maps to Chakra font sizes in `textEffectStyles` (`4xs`-`7xl`) plus legacy `small`/`normal`/`large`. */
    value: z.enum([
      "4xs",
      "3xs",
      "2xs",
      "xs",
      "sm",
      "small",
      "normal",
      "large",
      "lg",
      "xl",
      "2xl",
      "3xl",
      "4xl",
      "5xl",
      "6xl",
      "7xl",
    ]),
  }),
  z.object({
    type: z.literal("font"),
    /** Maps to font stacks in `textEffectStyles` on the web client. */
    value: z.enum(["comicSans", "monospace", "serif", "papyrus", "cursive"]),
  }),
  z.object({
    type: z.literal("color"),
    /** Chakra v3 palette — pairs with `token` for semantic colors (see theming/colors). */
    palette: z.enum([
      "gray",
      "red",
      "pink",
      "purple",
      "cyan",
      "blue",
      "teal",
      "green",
      "yellow",
      "orange",
      "brown",
    ]),
    /**
     * Semantic token within the palette; Chakra resolves light/dark.
     * Defaults to `solid` when omitted.
     */
    token: z
      .enum(["subtle", "muted", "emphasized", "solid", "fg", "contrast", "focusRing", "border"])
      .optional(),
  }),
])
export type TextEffect = z.infer<typeof textEffectSchema>

export const textSegmentSchema = z.object({
  text: z.string(),
  effects: z.array(textEffectSchema).optional(),
})
export type TextSegment = z.infer<typeof textSegmentSchema>

// =============================================================================
// ChatMessage Schema & Type
// =============================================================================

export const chatMessageSchema = z.object({
  content: z.string(),
  /** When set, the client prefers this for rendering; `content` remains the canonical string. */
  contentSegments: z.array(textSegmentSchema).optional(),
  timestamp: z.string(),
  user: userSchema,
  mentions: z.array(z.string()).optional(),
  reactions: z.array(reactionSchema).optional(),
  meta: chatMessageMetaSchema.optional(),
  /** Unix epoch (ms) when this message should be hidden (ephemeral / sender-only previews). */
  expiresAt: z.number().optional(),
  /** Unix epoch (ms) when this ephemeral message was created (pairs with expiresAt for progress bar). */
  createdAt: z.number().optional(),
})

export type ChatMessage = z.infer<typeof chatMessageSchema>
