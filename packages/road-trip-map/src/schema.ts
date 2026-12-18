import { z } from "zod"
import {
  PHYSICAL_MEDIA_FORMATS,
  physicalMediaCarrySchema,
  physicalMediaPickSchema,
  physicalMediaStockSchema,
} from "@repo/types"
import { USER_EFFECT_CATALOG } from "./userEffects"

/**
 * Trip Map v1 (ADR 0215).
 */

export const TRIP_MAP_SCHEMA_VERSION = 1 as const

/** Upper bound on the JSON an admin can load (bytes of UTF-8). */
export const TRIP_MAP_MAX_BYTES = 800 * 1024

export const siteIdSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9][a-z0-9-]*$/, "Site ids are lowercase letters, digits, and dashes")

export const skipDefaultSchema = z.enum(["stop", "skip"])
export type SkipDefault = z.infer<typeof skipDefaultSchema>

export const revealMilesSchema = z.union([z.number().min(0), z.literal("always")])
export type RevealMiles = z.infer<typeof revealMilesSchema>

const httpsUrlSchema = z
  .string()
  .url()
  .refine((value) => value.startsWith("https://"), "Asset URLs must be absolute https URLs")

const glbUrlSchema = httpsUrlSchema.refine((value) => {
  try {
    return new URL(value).pathname.toLowerCase().endsWith(".glb")
  } catch {
    return false
  }
}, "3D models must be .glb files")

/** A site's 3D model (glTF Binary), shown in site detail once visited (D12a). */
export const siteModelSchema = z.object({ url: glbUrlSchema })
export type SiteModel = z.infer<typeof siteModelSchema>

export const siteSkipPollSchema = z.object({
  question: z.string().min(1).max(120).optional(),
  leadMinutes: z.number().positive().max(30).optional(),
  default: skipDefaultSchema.optional(),
  mystery: z.boolean().optional(),
})
export type SiteSkipPoll = z.infer<typeof siteSkipPollSchema>

/**
 * A condition on site behavior (ADR 0230, 0252, 0274): an outcome, a narrative
 * case, or a shop offer applies only when it holds. Leaves ask a fact: `has`
 * (the van holds that key item), `chose` (a story-beat poll on this stop or
 * event picked that option), or `solved` (a stop challenge on this beat run).
 * `not`, `all`, and `any` combine them, at most 4 levels deep with 8 children
 * per list.
 */
export type TripCondition =
  | { has: string }
  | { chose: string; option: string }
  | { solved: string; via?: string }
  | { not: TripCondition }
  | { all: TripCondition[] }
  | { any: TripCondition[] }

export const TRIP_CONDITION_MAX_DEPTH = 4
export const TRIP_CONDITION_MAX_CHILDREN = 8

/** How many levels a condition nests: a leaf is 1. */
export function conditionDepth(condition: TripCondition): number {
  if ("not" in condition) return 1 + conditionDepth(condition.not)
  if ("all" in condition) return 1 + Math.max(0, ...condition.all.map(conditionDepth))
  if ("any" in condition) return 1 + Math.max(0, ...condition.any.map(conditionDepth))
  return 1
}

const conditionNodeSchema: z.ZodType<TripCondition, TripCondition> = z.lazy(() =>
  z.union([
    z.object({ has: siteIdSchema }).strict(),
    z.object({ chose: siteIdSchema, option: siteIdSchema }).strict(),
    z.object({ solved: siteIdSchema, via: siteIdSchema.optional() }).strict(),
    z.object({ not: conditionNodeSchema }).strict(),
    z.object({ all: z.array(conditionNodeSchema).min(1).max(TRIP_CONDITION_MAX_CHILDREN) }).strict(),
    z.object({ any: z.array(conditionNodeSchema).min(1).max(TRIP_CONDITION_MAX_CHILDREN) }).strict(),
  ]),
)

export const tripConditionSchema: z.ZodType<TripCondition, TripCondition> =
  conditionNodeSchema.superRefine((condition, ctx) => {
    if (conditionDepth(condition) > TRIP_CONDITION_MAX_DEPTH) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Conditions nest at most 4 levels deep.`,
      })
    }
  })

/** Full item definition id, e.g. `road-trip:fix-a-flat`. */
const itemDefinitionIdSchema = z
  .string()
  .min(3)
  .max(128)
  .regex(/^[a-z0-9-]+:[A-Za-z0-9_.-]+$/, "Name a full item id like road-trip:fix-a-flat")

/** Any registered item by full definition id (D14), e.g. `road-trip:fix-a-flat`. */
export const shopOfferSchema = z.object({
  definitionId: z
    .string()
    .min(3)
    .max(128)
    .regex(/^[a-z0-9-]+:[A-Za-z0-9_.-]+$/, "Offers name a full item id like road-trip:fix-a-flat"),
  /** Unscaled price; defaults to the item's `coinValue`. */
  basePrice: z.number().int().min(0).max(100_000).optional(),
  /** Units each traveler can buy per stop (default 1). */
  stock: z.number().int().min(1).max(99).optional(),
  /** Listed only when this holds as the shop opens (ADR 0230). */
  when: tripConditionSchema.optional(),
})
export type SiteShopOffer = z.infer<typeof shopOfferSchema>

export const siteShopSampleSchema = z.object({
  /** How many offers each traveler sees. */
  count: z.number().int().min(1).max(8),
  /** Default rarity weights, or the same weight for every offer. */
  weights: z.enum(["rarity", "even"]).default("rarity"),
})
export type SiteShopSample = z.infer<typeof siteShopSampleSchema>

/** A shelf lists at most 12 offers. A sampled pool lists at most 40. */
export const SITE_SHOP_SHELF_CAP = 12
export const SITE_SHOP_POOL_CAP = 40

/**
 * A site's composed shop (ADR 0222, 0224): custom offers, plus the record bin
 * from `services.physicalMedia`. Sites never open Item Shops catalog shops.
 */
export const siteShopSchema = z
  .object({
    title: z.string().min(1).max(60).optional(),
    offers: z.array(shopOfferSchema).max(SITE_SHOP_POOL_CAP).optional(),
    /**
     * When set, `offers` is a candidate pool and each traveler sees `count` picks.
     * Without it, every traveler sees every offer.
     */
    sample: siteShopSampleSchema.optional(),
    /**
     * The shop buys back at this fraction of the item's price (0–1), default 0.
     * Listed offers use their `basePrice`; anything else uses `coinValue`.
     */
    buybackRate: z.number().min(0).max(1).optional(),
    openingMessage: z.string().min(1).max(200).optional(),
  })
  .superRefine((shop, ctx) => {
    const count = shop.offers?.length ?? 0
    const cap = shop.sample ? SITE_SHOP_POOL_CAP : SITE_SHOP_SHELF_CAP
    if (count > cap) {
      ctx.addIssue({
        path: ["offers"],
        code: z.ZodIssueCode.custom,
        message: shop.sample
          ? `A sampled pool can list at most ${SITE_SHOP_POOL_CAP} offers.`
          : `A shelf can list at most ${SITE_SHOP_SHELF_CAP} offers.`,
      })
    }
  })
export type SiteShop = z.infer<typeof siteShopSchema>

export const siteServicesSchema = z.object({
  /** A gas site: stopping fills the tank at this base price (× the session's `costScale`). */
  gas: z.object({ pricePerGallon: z.number().positive().max(1000) }).optional(),
  /** A Mechanic: Engine Failure tows here (M4). */
  mechanic: z.literal(true).optional(),
  /**
   * The record bin (ADR 0222, 0224, 0267): designer `picks` plus, with
   * `library`, derived records matching its formats and genres
   * (`library: {}` = every record). Optional `count` (1–8 or `"all"`) is how
   * many each traveler sees; omitted draws 3. Beside the site's `shop.offers`.
   */
  physicalMedia: z
    .union([
      physicalMediaStockSchema.strict(),
      // Maps written before picks put the library filter at the top level.
      // Trips haven't shipped, so lift it rather than migrate.
      physicalMediaCarrySchema.strict().transform((library) => ({ library })),
    ])
    .optional(),
})
export type SiteServices = z.infer<typeof siteServicesSchema>

export const incidentIdSchema = z.enum([
  "traffic-jam",
  "blown-tire",
  "engine-failure",
  "out-of-gas",
])
export type IncidentId = z.infer<typeof incidentIdSchema>

/** Out of Gas only follows an empty tank, so hosts can't trigger it. */
export const triggerableIncidentIdSchema = z.enum(["traffic-jam", "blown-tire", "engine-failure"])
export type TriggerableIncidentId = z.infer<typeof triggerableIncidentIdSchema>
export const TRIGGERABLE_INCIDENT_IDS = triggerableIncidentIdSchema.options

/** System-alert status for chat narrative. Omitted posts the paragraph on its own. */
export const narrativeVariantSchema = z.enum(["info", "success", "warning", "error"])
export type NarrativeVariant = z.infer<typeof narrativeVariantSchema>
export const NARRATIVE_VARIANTS = narrativeVariantSchema.options

/**
 * A site's arrival or departure line (ADR 0238). `site` posts the info-alert
 * row with the site's icon. The other values are alert statuses. Omitted is plain.
 */
export const siteNarrativeVariantSchema = z.enum(["info", "success", "warning", "error", "site"])
export type SiteNarrativeVariant = z.infer<typeof siteNarrativeVariantSchema>
export const SITE_NARRATIVE_VARIANTS = siteNarrativeVariantSchema.options

/**
 * When a narrative sound plays (ADR 0240). Distinct from an event's `trigger`
 * (`mile` | `fuel`).
 */
export const siteNarrativeSoundTriggerSchema = z.enum(["arrival", "departure"])
export type SiteNarrativeSoundTrigger = z.infer<typeof siteNarrativeSoundTriggerSchema>
export const SITE_NARRATIVE_SOUND_TRIGGERS = siteNarrativeSoundTriggerSchema.options

/** Trip departure only; an arrival sting belongs on the destination site. */
export const tripNarrativeSoundTriggerSchema = z.enum(["departure"])
export type TripNarrativeSoundTrigger = z.infer<typeof tripNarrativeSoundTriggerSchema>

export const NARRATIVE_SOUNDS_MAX = 8

export const siteNarrativeSoundSchema = z.object({
  trigger: siteNarrativeSoundTriggerSchema,
  url: httpsUrlSchema,
})
export type SiteNarrativeSound = z.infer<typeof siteNarrativeSoundSchema>

export const tripNarrativeSoundSchema = z.object({
  trigger: tripNarrativeSoundTriggerSchema,
  url: httpsUrlSchema,
})
export type TripNarrativeSound = z.infer<typeof tripNarrativeSoundSchema>

/**
 * Which van parts and consumables an event answers to (ADR 0228): `jam` (horn,
 * CB Radio), `flat` (Deluxe Tires, Fix-a-Flat), `engine`, or `none`.
 */
export const eventFamilySchema = z.enum(["jam", "flat", "engine", "none"])
export type EventFamily = z.infer<typeof eventFamilySchema>
export const EVENT_FAMILIES = eventFamilySchema.options

/** `mile`: fires when the van reaches `mile`. `fuel`: replaces Out of Gas when the tank runs dry. */
export const eventTriggerSchema = z.enum(["mile", "fuel"])
export type EventTrigger = z.infer<typeof eventTriggerSchema>

export const eventEffectSchema = z.discriminatedUnion("kind", [
  /** The van crawls at `factor` × its speed for the event's `durationMinutes`. */
  z.object({
    kind: z.literal("slow"),
    factor: z.number().gt(0).lt(1),
    label: z.string().min(1).max(60).optional(),
  }),
  /** The van is held until the resolution chain finishes. */
  z.object({ kind: z.literal("stop") }),
])
export type EventEffect = z.infer<typeof eventEffectSchema>

export const incidentFundPurposeSchema = z.enum(["roadside", "tow", "repair", "delivery"])

/** `"main"` names `map.route`; alternate routes use their own ids (ADR 0222). */
export const MAIN_ROUTE_ID = "main" as const

/**
 * A state change a site visit, event, choice option, or item applies (ADR 0222).
 * Closed list, applied in order by the trip flow's `outcomes.ts` only.
 */
/** Most copies of an item one `give-item` hands each recipient. */
export const GIVE_ITEM_MAX_QTY = 3

/**
 * Most stacks any `apply-effect` outcome can apply (7 × 2px = 14px blur cap).
 * Each effect has its own lower cap in `USER_EFFECT_CATALOG`.
 */
export const USER_EFFECT_MAX_STACKS = 7

/**
 * Closed catalog of ambient user effects a story beat or choice can apply
 * (ADR 0247, 0249): the interface and chat-text effects Item Shops items apply
 * on use. Labels, flags, and stack caps live in `USER_EFFECT_CATALOG`.
 */
export const userEffectKindSchema = z.enum([
  "interface-blur",
  "interface-saturate",
  "interface-groove",
  "interface-dark",
  "text-grow",
  "text-shrink",
  "text-echo",
  "text-caps",
  "text-z-bang",
  "text-snooze",
  "text-gate",
  "text-scramble",
  "text-joker",
  "text-crunch",
  "text-green-words",
  "text-neapolitan",
  "text-red-o",
  "text-orange-i",
  "text-green-p",
  "text-green-c",
  "text-yellow-ad",
  "text-pink-e",
  "text-blue-punctuation",
])
export type UserEffectKind = z.infer<typeof userEffectKindSchema>
export const USER_EFFECT_KINDS = userEffectKindSchema.options

const eventMinutesSchema = z.number().positive().max(60)

/** Applied only when this holds as the outcome list starts (ADR 0230). */
const outcomeWhenSchema = tripConditionSchema.optional()

/**
 * Designer-chosen playable track (ADR 0274). Title and artist travel with the
 * pick so another room can find it when the authoring id is missing.
 */
export const tripTrackPickSchema = z.object({
  source: z.string().trim().min(1).max(64),
  id: z.string().trim().min(1).max(200),
  title: z.string().trim().min(1).max(200),
  artist: z.string().trim().min(1).max(200),
  imageUrl: z.string().url().max(2000).optional(),
})
export type TripTrackPick = z.infer<typeof tripTrackPickSchema>

/** How a challenge can be solved (ADR 0274). Combined with OR; first match wins. */
export const challengeResolutionSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("answer"),
    id: siteIdSchema.optional(),
    /** Empty parses so an editor can save a draft; lint flags it (`answer-without-accepted-answers`). */
    acceptedAnswers: z.array(z.string().trim().min(1).max(120)).max(12),
  }),
])
export type ChallengeResolution = z.infer<typeof challengeResolutionSchema>

/** `via` recorded on a solve: the resolution id, or its kind when there is none. */
export function resolutionVia(resolution: ChallengeResolution): string {
  return resolution.id ?? resolution.kind
}

/**
 * Timed van grants from story beats (ADR 0251). Matches lasting effects
 * installed parts compile to in `compileVan`, plus engine immunity.
 */
export const vanEffectKindSchema = z.enum([
  "speed",
  "economy",
  "immune",
  "headway",
  "waive-fee",
])
export type VanEffectKind = z.infer<typeof vanEffectKindSchema>
export const VAN_EFFECT_KINDS = vanEffectKindSchema.options

/** Event families a beat can grant immunity to (`none` is never immune). */
export const vanImmuneFamilySchema = z.enum(["jam", "flat", "engine"])
export type VanImmuneFamily = z.infer<typeof vanImmuneFamilySchema>

/** Speed/economy multiplier: boost or penalty, never a no-op. */
const vanRateFactorSchema = z
  .number()
  .gt(0)
  .lte(4)
  .refine((n) => n !== 1, { message: "factor must not be 1" })

/** Headway crawl floor and duration share (Obnoxious Horn defaults: 0.55 / 0.75). */
const vanHeadwayFactorSchema = z.number().gt(0).lte(1)
const vanHeadwayDurationScaleSchema = z.number().gt(0).lte(1)

const vanEffectLabelSchema = z.string().min(1).max(40).optional()

export const giveMediaConditionSchema = z.enum(["mint", "good", "poor"])
export type GiveMediaCondition = z.infer<typeof giveMediaConditionSchema>

export const physicalMediaGiveSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("pick"),
    pick: physicalMediaPickSchema,
    condition: giveMediaConditionSchema.optional(),
  }),
  z.object({
    mode: z.literal("library"),
    library: physicalMediaCarrySchema.strict(),
    distinct: z.boolean().optional(),
    condition: giveMediaConditionSchema.optional(),
  }),
])
export type PhysicalMediaGive = z.infer<typeof physicalMediaGiveSchema>

/**
 * A story-beat outcome (ADR 0222, 0274). Declared before the schema so nested
 * `onSolve.outcomes` can recurse without making `TripOutcome` `any`.
 */
export type TripOutcome =
  | { kind: "unlock"; layer: string; when?: TripCondition }
  | { kind: "lock"; layer: string; when?: TripCondition }
  | { kind: "divert"; route: string; when?: TripCondition }
  | { kind: "give-key"; key: string; narrative?: string; when?: TripCondition }
  | { kind: "take-key"; key: string; when?: TripCondition }
  | {
      kind: "give-item"
      item?: string
      physicalMedia?: PhysicalMediaGive
      to: "everyone" | "random"
      qty?: number
      when?: TripCondition
    }
  | { kind: "give-coin"; amount: number; to: "everyone" | "random"; when?: TripCondition }
  | { kind: "adjust-price"; percent: number; when?: TripCondition }
  | {
      kind: "apply-effect"
      effect: UserEffectKind
      minutes: number
      stacks?: number
      to: "everyone" | "random"
      when?: TripCondition
    }
  | {
      kind: "van-effect"
      effect: VanEffectKind
      factor?: number
      durationScale?: number
      family?: VanImmuneFamily
      minutes: number
      label?: string
      when?: TripCondition
    }
  | { kind: "install-part"; part: string; by?: string; when?: TripCondition }
  | { kind: "remove-part"; part: string; by?: string; when?: TripCondition }
  | { kind: "depart"; when?: TripCondition }
  | { kind: "reveal"; site: string; when?: TripCondition }
  | {
      kind: "poll"
      id: string
      question: string
      options: { id: string; label: string }[]
      default: string
      minutes: number
      when?: TripCondition
    }
  | {
      kind: "challenge"
      id: string
      prompt?: string
      resolutions: ChallengeResolution[]
      expectedMinutes?: number
      holdUntilMinutes?: number
      onSolve?: {
        narrative?: string
        narrativeVariant?: SiteNarrativeVariant
        speaker?: string
        outcomes?: TripOutcome[]
      }
      when?: TripCondition
    }
  | { kind: "enqueue"; at: "next" | "last"; track: TripTrackPick; when?: TripCondition }

export const tripOutcomeSchema: z.ZodType<TripOutcome, TripOutcome> = z
  .discriminatedUnion("kind", [
    /** Make a layer's sites and events ahead of the van live. */
    z.object({ kind: z.literal("unlock"), layer: siteIdSchema, when: outcomeWhenSchema }),
    /** Make a layer inert again; commitments (a decided stop, a running event) carry on. */
    z.object({ kind: z.literal("lock"), layer: siteIdSchema, when: outcomeWhenSchema }),
    /** Decide a fork ahead as "take". */
    z.object({ kind: z.literal("divert"), route: siteIdSchema, when: outcomeWhenSchema }),
    /**
     * Put a key item (`map.keyItems`) in the van (ADR 0230). `narrative` is
     * posted instead of the key's `foundNarrative`. A key already held stays put.
     */
    z.object({
      kind: z.literal("give-key"),
      key: siteIdSchema,
      narrative: z.string().min(1).max(2000).optional(),
      when: outcomeWhenSchema,
    }),
    /** Take a key item out of the van. */
    z.object({ kind: z.literal("take-key"), key: siteIdSchema, when: outcomeWhenSchema }),
    /**
     * Hand an inventory item or physical media record to people (ADR 0230, 0246):
     * every online room user, or one of them at random. Key items go in the van
     * with `give-key` instead.
     */
    z.object({
      kind: z.literal("give-item"),
      item: itemDefinitionIdSchema.optional(),
      physicalMedia: physicalMediaGiveSchema.optional(),
      to: z.enum(["everyone", "random"]),
      qty: z.number().int().min(1).max(GIVE_ITEM_MAX_QTY).default(1),
      when: outcomeWhenSchema,
    }),
    /**
     * Credit coins to online travelers (ADR 0255): every online room user, or
     * one of them at random. Earn scale and positive coin modifiers apply.
     */
    z.object({
      kind: z.literal("give-coin"),
      amount: z.number().int().min(1).max(100_000),
      to: z.enum(["everyone", "random"]),
      when: outcomeWhenSchema,
    }),
    /**
     * Scale every buy price at the parked site's shop for the rest of the stay
     * (ADR 0262). `percent` is relative to current prices: -25 is 25% off,
     * +50 is 50% more, -100 is free. Zero is rejected (a no-op).
     */
    z.object({
      kind: z.literal("adjust-price"),
      percent: z.number().int().min(-100).max(300).refine((n) => n !== 0, {
        message: "percent must not be 0",
      }),
      when: outcomeWhenSchema,
    }),
    /** Apply a timed ambient UI effect to online travelers (ADR 0247). */
    z.object({
      kind: z.literal("apply-effect"),
      effect: userEffectKindSchema,
      minutes: eventMinutesSchema,
      /** Omitted: the effect's `defaultStacks`. At most its `maxStacks`. */
      stacks: z.number().int().min(1).max(USER_EFFECT_MAX_STACKS).optional(),
      to: z.enum(["everyone", "random"]),
      when: outcomeWhenSchema,
    }),
    /**
     * Timed grant on the van (ADR 0251): speed, economy, immunity, headway
     * through traffic, or a waived roadside/tow fee. Fields depend on `effect`.
     */
    z.object({
      kind: z.literal("van-effect"),
      effect: vanEffectKindSchema,
      /** `speed` / `economy` / `headway`. */
      factor: z.number().gt(0).lte(4).optional(),
      /** `headway` only: share of the jam's authored duration. */
      durationScale: z.number().gt(0).lte(1).optional(),
      /** `immune` only. */
      family: vanImmuneFamilySchema.optional(),
      minutes: eventMinutesSchema,
      /** Van-tab and immunity-sign copy. */
      label: vanEffectLabelSchema,
      when: outcomeWhenSchema,
    }),
    /**
     * Fit a lasting van part into its slot (ADR 0260). Same slot rules as a
     * traveler install. `by` credits the Van tab and the chat sign.
     */
    z.object({
      kind: z.literal("install-part"),
      part: itemDefinitionIdSchema,
      by: z.string().min(1).max(40).optional(),
      when: outcomeWhenSchema,
    }),
    /** Take a lasting van part out of its slot (ADR 0260). */
    z.object({
      kind: z.literal("remove-part"),
      part: itemDefinitionIdSchema,
      by: z.string().min(1).max(40).optional(),
      when: outcomeWhenSchema,
    }),
    /**
     * End this site's stay now (ADR 0253). Elapsed beats that have not fired
     * are skipped. Departure beats still run. Not valid on a departure beat.
     * An open gas payment still holds the van until the tank is paid for.
     */
    z.object({ kind: z.literal("depart"), when: outcomeWhenSchema }),
    /**
     * Reveal a stop by name (ADR 0259), including a secret one. Fog of war
     * otherwise waits for `revealMiles` or the skip poll. Reveals never undo.
     */
    z.object({ kind: z.literal("reveal"), site: siteIdSchema, when: outcomeWhenSchema }),
    /**
     * Open a room poll for this stop or event (ADR 0252). The winner is a
     * stop-local fact later beats can require with `{ chose, option }`.
     */
    z.object({
      kind: z.literal("poll"),
      id: siteIdSchema,
      question: z.string().min(1).max(120),
      options: z
        .array(
          z.object({
            id: siteIdSchema,
            label: z.string().min(1).max(60),
          }),
        )
        .min(2)
        .max(4),
      default: siteIdSchema,
      /** How long the poll stays open. */
      minutes: z.number().positive().max(10),
      when: outcomeWhenSchema,
    }),
    /**
     * Hold the van until the room solves a challenge (ADR 0274). Site story
     * beats only. Later beats can require `{ solved }`.
     */
    z.object({
      kind: z.literal("challenge"),
      id: siteIdSchema,
      prompt: z.string().min(1).max(500).optional(),
      resolutions: z.array(challengeResolutionSchema).min(1).max(4),
      /** ETA and park plan only; never a timeout. */
      expectedMinutes: z.number().positive().max(60).optional(),
      /** Optional authored failsafe. No silent default. */
      holdUntilMinutes: z.number().positive().max(240).optional(),
      onSolve: z
        .object({
          narrative: z.string().min(1).max(2000).optional(),
          narrativeVariant: siteNarrativeVariantSchema.optional(),
          speaker: siteIdSchema.optional(),
          outcomes: z
            .array(z.lazy((): z.ZodType<TripOutcome, TripOutcome> => tripOutcomeSchema))
            .max(8)
            .optional(),
        })
        .optional(),
      when: outcomeWhenSchema,
    }),
    /**
     * Queue an author-picked track (ADR 0274). `"last"` is the tail (`enqueueTracks`
     * `"end"`); `"next"` is the head of the waiting queue.
     */
    z.object({
      kind: z.literal("enqueue"),
      at: z.enum(["next", "last"]),
      track: tripTrackPickSchema,
      when: outcomeWhenSchema,
    }),
  ])
  .superRefine((val, ctx) => {
    if (val.kind === "apply-effect") {
      const max = USER_EFFECT_CATALOG[val.effect].maxStacks
      if (val.stacks !== undefined && val.stacks > max) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["stacks"],
          message: `${val.effect} stacks at most ${max} time${max === 1 ? "" : "s"}`,
        })
      }
      return
    }
    if (val.kind === "van-effect") {
      if (val.effect === "speed" || val.effect === "economy") {
        const parsed = vanRateFactorSchema.safeParse(val.factor)
        if (!parsed.success) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["factor"],
            message: parsed.error.issues[0]?.message ?? "invalid factor",
          })
        }
        if (val.durationScale !== undefined) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["durationScale"],
            message: `${val.effect} does not take durationScale`,
          })
        }
        if (val.family !== undefined) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["family"],
            message: `${val.effect} does not take family`,
          })
        }
        return
      }
      if (val.effect === "headway") {
        const factor = vanHeadwayFactorSchema.safeParse(val.factor)
        if (!factor.success) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["factor"],
            message: "headway factor must be > 0 and ≤ 1",
          })
        }
        const scale = vanHeadwayDurationScaleSchema.safeParse(val.durationScale)
        if (!scale.success) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["durationScale"],
            message: "headway durationScale must be > 0 and ≤ 1",
          })
        }
        if (val.family !== undefined) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["family"],
            message: "headway does not take family",
          })
        }
        return
      }
      if (val.effect === "immune") {
        if (val.family === undefined) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["family"],
            message: "immune requires family",
          })
        }
        if (val.factor !== undefined) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["factor"],
            message: "immune does not take factor",
          })
        }
        if (val.durationScale !== undefined) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["durationScale"],
            message: "immune does not take durationScale",
          })
        }
        return
      }
      // waive-fee
      if (val.factor !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["factor"],
          message: "waive-fee does not take factor",
        })
      }
      if (val.durationScale !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["durationScale"],
          message: "waive-fee does not take durationScale",
        })
      }
      if (val.family !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["family"],
          message: "waive-fee does not take family",
        })
      }
      return
    }
    if (val.kind === "poll") {
      const ids = val.options.map((option) => option.id)
      if (new Set(ids).size !== ids.length) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["options"],
          message: "poll option ids must be unique",
        })
      }
      if (!ids.includes(val.default)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["default"],
          message: "poll default must be one of the option ids",
        })
      }
      return
    }
    if (val.kind !== "give-item") return
    const hasItem = val.item !== undefined
    const hasMedia = val.physicalMedia !== undefined
    if (hasItem === hasMedia) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "give-item must specify either item or physicalMedia (not both)",
      })
    }
  })
export const tripOutcomesSchema: z.ZodType<TripOutcome[], TripOutcome[]> = z
  .array(tripOutcomeSchema)
  .max(8)

export type StoryChallengeOutcome = Extract<TripOutcome, { kind: "challenge" }>
export type StoryEnqueueOutcome = Extract<TripOutcome, { kind: "enqueue" }>

/** Every `challenge` outcome on `beats`, with its beat index. */
export function storyChallengesOnBeats(
  beats: readonly StoryBeat[] | undefined,
): { index: number; challenge: StoryChallengeOutcome }[] {
  const out: { index: number; challenge: StoryChallengeOutcome }[] = []
  ;(beats ?? []).forEach((beat, index) => {
    for (const outcome of beat.outcomes ?? []) {
      if (outcome.kind === "challenge") out.push({ index, challenge: outcome })
    }
  })
  return out
}

export const choiceOptionSchema = z.object({
  id: siteIdSchema,
  label: z.string().min(1).max(60),
  outcomes: tripOutcomesSchema.default([]),
  /** Chat prose posted when this option wins. */
  narrative: z.string().max(2000).optional(),
})
export type ChoiceOption = z.infer<typeof choiceOptionSchema>

const eventLabelSchema = z.string().min(1).max(60)
const eventCostSchema = z.number().min(0).max(100_000)

/** One link of an event's resolution chain; compiled to incident steps when it starts. */
export const eventResolutionSchema = z.discriminatedUnion("kind", [
  /**
   * Items that end the event. On a slow effect they end it early; on a stop
   * they open a window. `items` defaults to the family's consumables.
   */
  z.object({
    kind: z.literal("item"),
    items: z.array(z.string().min(1).max(64)).min(1).max(8).optional(),
    windowMinutes: eventMinutesSchema.optional(),
    label: eventLabelSchema.optional(),
  }),
  /** A cost step; omitted fields default by purpose. */
  z.object({
    kind: z.literal("fund"),
    purpose: incidentFundPurposeSchema,
    baseCost: eventCostSchema.optional(),
    provider: eventLabelSchema.optional(),
    waivable: z.boolean().optional(),
  }),
  /**
   * `status` is the headline while this wait runs ("Refuelling", "Fixing the flat").
   * The strip keeps the event name and shows this beside the countdown.
   */
  z.object({
    kind: z.literal("wait"),
    minutes: eventMinutesSchema,
    label: eventLabelSchema.optional(),
    status: z.string().min(1).max(40).optional(),
  }),
  /** A tow to the nearest Mechanic ahead and repairs there, or repairs on the shoulder. */
  z.object({
    kind: z.literal("tow"),
    towCost: eventCostSchema.optional(),
    towWaitMinutes: eventMinutesSchema.optional(),
    repairCost: eventCostSchema.optional(),
    repairMinutes: eventMinutesSchema.optional(),
  }),
  /** A fuel truck delivers a full tank. The only resolution that fills the tank. */
  z.object({
    kind: z.literal("refuel"),
    fee: eventCostSchema.optional(),
    pricePerGallon: z.number().min(0).max(1000).optional(),
    waitMinutes: eventMinutesSchema.optional(),
    status: z.string().min(1).max(40).optional(),
  }),
  /**
   * A room vote whose winning option applies outcomes (ADR 0222). On a stop it
   * holds the van; a slow step hosts it; with no effect the van keeps driving.
   */
  z.object({
    kind: z.literal("choice"),
    question: z.string().min(1).max(120),
    seconds: z.number().int().min(10).max(600).optional(),
    default: siteIdSchema,
    options: z.array(choiceOptionSchema).min(2).max(4),
  }),
])
export type EventResolution = z.infer<typeof eventResolutionSchema>

export const STORY_BEATS_MAX = 12

/** When a story beat fires: on arrival/start, after N minutes, or on departure/clear (ADR 0245). */
export const storyBeatAtSchema = z.union([
  z.literal("arrival"),
  z.literal("departure"),
  z.number().max(240),
])
export type StoryBeatAt = z.infer<typeof storyBeatAtSchema>

/**
 * When an elapsed beat's `when` is judged (ADR 0261). Absent = `"arrival"`.
 * Ignored on arrival/departure beats and on poll-gated `when`s.
 */
export const beatWhenAtSchema = z.enum(["arrival", "now"])
export type BeatWhenAt = z.infer<typeof beatWhenAtSchema>
export const BEAT_WHEN_ATS = beatWhenAtSchema.options

/** Resolved moment for a beat's `when` (ADR 0261). */
export function beatWhenAt(beat: { whenAt?: BeatWhenAt }): BeatWhenAt {
  return beat.whenAt ?? "arrival"
}

/** A story beat on an event (ADR 0245): optional condition, chat line, and outcomes. */
export const eventBeatSchema = z.object({
  at: storyBeatAtSchema,
  when: tripConditionSchema.optional(),
  /** When `when` is judged for an elapsed beat (ADR 0261). */
  whenAt: beatWhenAtSchema.optional(),
  narrative: z.string().min(1).max(2000).optional(),
  narrativeVariant: narrativeVariantSchema.optional(),
  /** Character id from `map.characters`; posts as dialogue (ADR 0254). */
  speaker: siteIdSchema.optional(),
  outcomes: tripOutcomesSchema.optional(),
})
export type EventBeat = z.infer<typeof eventBeatSchema>

/** A story beat on a site (ADR 0245): optional condition, chat line (including `site` variant), and outcomes. */
export const siteBeatSchema = z.object({
  at: storyBeatAtSchema,
  when: tripConditionSchema.optional(),
  /** When `when` is judged for an elapsed beat (ADR 0261). */
  whenAt: beatWhenAtSchema.optional(),
  narrative: z.string().min(1).max(2000).optional(),
  narrativeVariant: siteNarrativeVariantSchema.optional(),
  /** Character id from `map.characters`; posts as dialogue (ADR 0254). */
  speaker: siteIdSchema.optional(),
  outcomes: tripOutcomesSchema.optional(),
})
export type SiteBeat = z.infer<typeof siteBeatSchema>

export type StoryBeat = SiteBeat | EventBeat

/** Order for comparing when beats fire: arrival, then minutes, then departure. */
export function beatAtOrder(at: StoryBeatAt): number {
  if (at === "arrival") return Number.NEGATIVE_INFINITY
  if (at === "departure") return Number.POSITIVE_INFINITY
  return at
}

/** True when `later` fires strictly after `earlier` on the same stop or event. */
export function beatIsStrictlyAfter(later: StoryBeatAt, earlier: StoryBeatAt): boolean {
  return beatAtOrder(later) > beatAtOrder(earlier)
}

/** A `poll` outcome authored on a story beat. */
export type StoryPollOutcome = Extract<TripOutcome, { kind: "poll" }>

/** Every `poll` outcome on `beats`, with its beat index. */
export function storyPollsOnBeats(
  beats: readonly StoryBeat[] | undefined,
): { index: number; poll: StoryPollOutcome }[] {
  const out: { index: number; poll: StoryPollOutcome }[] = []
  ;(beats ?? []).forEach((beat, index) => {
    for (const outcome of beat.outcomes ?? []) {
      if (outcome.kind === "poll") out.push({ index, poll: outcome })
    }
  })
  return out
}

/** Sort key for chronological beat display: arrival, then ascending minutes, then departure. */
export function compareBeatAt(a: StoryBeatAt, b: StoryBeatAt): number {
  if (a === b) return 0
  if (a === "arrival") return -1
  if (b === "arrival") return 1
  if (a === "departure") return 1
  if (b === "departure") return -1
  return a - b
}

/** A trip event (ADR 0228, 0245), composed like a site. Server-only: never sent to clients. */
export const tripEventSchema = z.object({
  id: siteIdSchema,
  /** Provenance only: which incident preset the designer started from. */
  presetId: z.string().max(64).optional(),
  name: z.string().min(1).max(60),
  icon: z.string().min(1).max(16),
  /** Defaults to `mile`. */
  trigger: eventTriggerSchema.optional(),
  /** Where a `mile` event fires. */
  mile: z.number().min(0).optional(),
  /** Defaults to `none`. */
  family: eventFamilySchema.optional(),
  /** Omitted: the event only narrates; the van keeps driving. */
  effect: eventEffectSchema.optional(),
  /** Length of a `slow` effect. */
  durationMinutes: eventMinutesSchema.optional(),
  resolution: z.array(eventResolutionSchema).max(8).optional(),
  beats: z.array(eventBeatSchema).max(STORY_BEATS_MAX).optional(),
  /** The route its `mile` is on (default `main`); the mile is local to that route. */
  route: siteIdSchema.optional(),
  /** Inert until this layer unlocks. */
  layer: siteIdSchema.optional(),
  /**
   * Gate on the whole event (ADR 0248): checked when the van reaches its mile
   * (or the tank runs dry). When it fails the event is skipped entirely: no
   * narrative, effect, resolution, or beats.
   */
  when: tripConditionSchema.optional(),
})
export type TripEvent = z.infer<typeof tripEventSchema>

export const siteSchema = z.object({
  id: siteIdSchema,
  /** Provenance only: which site-library preset the designer started from. */
  presetId: z.string().max(64).optional(),
  name: z.string().min(1).max(60),
  description: z.string().min(1).max(160),
  icon: z.string().min(1).max(16),
  imageUrl: httpsUrlSchema.optional(),
  lore: z.string().max(4000).optional(),
  model: siteModelSchema.optional(),
  mile: z.number().min(0),
  role: z.literal("destination").optional(),
  mandatory: z.boolean().optional(),
  revealMiles: revealMilesSchema.optional(),
  /** Hidden from players until revealed (default). `false` shows a `?` marker for it up ahead. */
  secret: z.boolean().optional(),
  skipPoll: siteSkipPollSchema.optional(),
  parkMinutes: z.number().positive().max(60).optional(),
  /** Replaces the van's "Parked" status while stopped here (ADR 0224). */
  parkedStatus: z.string().trim().min(1).max(40).optional(),
  shop: siteShopSchema.optional(),
  services: siteServicesSchema.optional(),
  /** The route its `mile` is on (default `main`); the mile is local to that route. */
  route: siteIdSchema.optional(),
  /** Inert until this layer unlocks. */
  layer: siteIdSchema.optional(),
  /** Story beats: arrival, elapsed minutes while parked, and departure (ADR 0245). */
  beats: z.array(siteBeatSchema).max(STORY_BEATS_MAX).optional(),
  /**
   * Sound effects queued on arrival or site departure (ADR 0240). Several may
   * share a trigger; they play in array order even when the prose is blank.
   */
  narrativeSounds: z.array(siteNarrativeSoundSchema).max(NARRATIVE_SOUNDS_MAX).optional(),
})
export type TripSite = z.infer<typeof siteSchema>

/** A named group of sites and events, inert until unlocked (ADR 0222). */
export const tripLayerSchema = z.object({
  id: siteIdSchema,
  name: z.string().min(1).max(60),
  icon: z.string().min(1).max(16),
  /** Sign body when it unlocks. */
  unlockedNarrative: z.string().max(500).optional(),
  /** Sign body when it locks. */
  lockedNarrative: z.string().max(500).optional(),
  /** Ids of the trip's `maps` that unlock it on use (ADR 0227). */
  maps: z.array(siteIdSchema).max(8).optional(),
})
export type TripLayer = z.infer<typeof tripLayerSchema>

/**
 * A map this trip sells (ADR 0227): the inventory item `road-trip:map-{id}`.
 * Using one unlocks every locked layer that lists it in `maps`.
 */
export const TRIP_MAP_DEFAULT_ICON = "🗺️"
export const TRIP_MAP_DEFAULT_COIN_VALUE = 25

export const tripMapItemSchema = z.object({
  id: siteIdSchema,
  name: z.string().min(1).max(60),
  icon: z.string().min(1).max(16).default(TRIP_MAP_DEFAULT_ICON),
  description: z.string().min(1).max(160).optional(),
  coinValue: z.number().int().min(0).max(100_000).default(TRIP_MAP_DEFAULT_COIN_VALUE),
})
export type TripMapItem = z.infer<typeof tripMapItemSchema>

/**
 * A key item this trip defines (ADR 0230): the inventory item
 * `road-trip:key-{id}`. It lives in the van, does nothing by itself, and is
 * what `{ has }` conditions read. Held once: giving it again does nothing.
 */
export const TRIP_KEY_ITEM_DEFAULT_ICON = "🔑"

export const tripKeyItemSchema = z.object({
  id: siteIdSchema,
  name: z.string().min(1).max(60),
  icon: z.string().min(1).max(16).default(TRIP_KEY_ITEM_DEFAULT_ICON),
  description: z.string().min(1).max(160).optional(),
  /** Chat prose posted when it lands in the van. */
  foundNarrative: z.string().min(1).max(2000).optional(),
  /** Price when a shop sells it without a `basePrice`. */
  coinValue: z.number().int().min(0).max(100_000).default(0),
})
export type TripKeyItem = z.infer<typeof tripKeyItemSchema>

/**
 * A named speaker for story-beat dialogue (ADR 0254). Portrait is a still
 * (`imageUrl`) or the `icon`; no 3D model. `homeSiteId` is editor grouping only.
 */
export const TRIP_CHARACTER_DEFAULT_ICON = "🗣️"
/** Roster cap (ADR 0265). Key items and trip maps stay at 16. */
export const TRIP_CHARACTERS_MAX = 24

export const tripCharacterSchema = z.object({
  id: siteIdSchema,
  name: z.string().min(1).max(40),
  icon: z.string().min(1).max(16).default(TRIP_CHARACTER_DEFAULT_ICON),
  imageUrl: httpsUrlSchema.optional(),
  /** Optional site this character is associated with in the editor. */
  homeSiteId: siteIdSchema.optional(),
})
export type TripCharacter = z.infer<typeof tripCharacterSchema>

export const junctionDecisionSchema = z.enum(["take", "stay"])
export type JunctionDecision = z.infer<typeof junctionDecisionSchema>

/**
 * Alternate geometry that forks off a parent route (ADR 0222). It rejoins a
 * route at a mile (the fork mile on the parent = "return") or ends at its own
 * destination. The van is on one route at a time.
 */
export const tripAltRouteSchema = z.object({
  id: siteIdSchema.refine((id) => id !== MAIN_ROUTE_ID, `"${MAIN_ROUTE_ID}" names map.route`),
  name: z.string().min(1).max(60),
  icon: z.string().min(1).max(16).optional(),
  /** Its own length, authored in minutes at the map's base speed (ADR 0207 d3). */
  driveMinutes: z
    .number()
    .positive()
    .max(24 * 60),
  from: z.object({ route: siteIdSchema.optional(), mile: z.number().min(0) }),
  end: z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("rejoin"),
      route: siteIdSchema.optional(),
      mile: z.number().min(0),
    }),
    z.object({ kind: z.literal("destination") }),
  ]),
  /** The fork exists only while this layer is unlocked. */
  layer: siteIdSchema.optional(),
  entry: z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("vote"),
      question: z.string().min(1).max(120).optional(),
      leadMinutes: z.number().positive().max(30).optional(),
      default: junctionDecisionSchema.default("stay"),
      mystery: z.boolean().optional(),
    }),
    /** Only a `divert` outcome takes it. */
    z.object({ kind: z.literal("outcome") }),
  ]),
})
export type TripAltRoute = z.infer<typeof tripAltRouteSchema>

export const tripRouteSchema = z.object({
  driveMinutes: z
    .number()
    .positive()
    .max(24 * 60),
  baseMph: z.number().positive().max(200).default(55),
  /** Full tanks the whole route burns at base economy (D6); mpg is derived from it. */
  tanksPerTrip: z.number().positive().max(20).default(1.6),
  deadlineAt: z.string().datetime({ offset: true }).optional(),
})
export type TripRoute = z.infer<typeof tripRouteSchema>

export const fundsModeSchema = z.enum(["automatic", "voluntary"])
export type FundsMode = z.infer<typeof fundsModeSchema>

const DEFAULT_SKIP_POLL = { leadMinutes: 1.5, durationSec: 45, default: "skip" as const }
const DEFAULT_FUNDS = { mode: "automatic" as const, windowMinutes: 3 }
const DEFAULT_VAN_PLAYBACK = { formats: [...PHYSICAL_MEDIA_FORMATS], gentle: false }

export const tripTuningSchema = z.object({
  /** Cosmetic tank size: the gauge and gas quotes are in gallons. */
  tankGallons: z.number().positive().max(500).default(15),
  /** Below this share of a tank, gas sites default to "stop" and the copy turns urgent. */
  lowFuelPct: z.number().min(0).max(0.9).default(0.15),
  parkMinutes: z.number().positive().max(60).default(4),
  revealMiles: revealMilesSchema.default(10),
  skipPoll: z
    .object({
      leadMinutes: z.number().positive().max(30).default(DEFAULT_SKIP_POLL.leadMinutes),
      durationSec: z.number().int().min(5).max(600).default(DEFAULT_SKIP_POLL.durationSec),
      default: skipDefaultSchema.default(DEFAULT_SKIP_POLL.default),
    })
    .default(DEFAULT_SKIP_POLL),
  /** How trip costs are paid (D15–D17): a proportional levy, or a pool the room chips into. */
  funds: z
    .object({
      mode: fundsModeSchema.default(DEFAULT_FUNDS.mode),
      /** Voluntary pools stay open this long unless the goal is met first. */
      windowMinutes: z.number().positive().max(30).default(DEFAULT_FUNDS.windowMinutes),
    })
    .default(DEFAULT_FUNDS),
  /**
   * The van counts as a playback device while the map is loaded (ADR 0223).
   * `gentle` plays records without wear, like a hi-fi device.
   */
  vanPlayback: z
    .object({
      formats: z
        .array(z.enum(PHYSICAL_MEDIA_FORMATS))
        .max(PHYSICAL_MEDIA_FORMATS.length)
        .default([...PHYSICAL_MEDIA_FORMATS]),
      gentle: z.boolean().default(false),
    })
    .default(DEFAULT_VAN_PLAYBACK),
  /** Flavor-copy picks only. */
  seed: z.number().int().optional(),
})
export type TripTuning = z.infer<typeof tripTuningSchema>

export const tripMapSchema = z.object({
  schemaVersion: z.literal(TRIP_MAP_SCHEMA_VERSION),
  id: siteIdSchema,
  title: z.string().min(1).max(80),
  revision: z.number().int().min(1).default(1),
  route: tripRouteSchema,
  tuning: tripTuningSchema.default({
    tankGallons: 15,
    lowFuelPct: 0.15,
    parkMinutes: 4,
    revealMiles: 10,
    skipPoll: DEFAULT_SKIP_POLL,
    funds: DEFAULT_FUNDS,
    vanPlayback: DEFAULT_VAN_PLAYBACK,
  }),
  sites: z.array(siteSchema).min(1).max(64),
  events: z.array(tripEventSchema).max(32).optional(),
  layers: z.array(tripLayerSchema).max(8).optional(),
  routes: z.array(tripAltRouteSchema).max(8).optional(),
  maps: z.array(tripMapItemSchema).max(16).optional(),
  keyItems: z.array(tripKeyItemSchema).max(16).optional(),
  /** Named speakers for beat dialogue (ADR 0254). */
  characters: z.array(tripCharacterSchema).max(TRIP_CHARACTERS_MAX).optional(),
  /**
   * Sound effects queued on trip departure (ADR 0240). Trigger is only
   * `departure`; an arrival clip belongs on the destination site.
   */
  narrativeSounds: z.array(tripNarrativeSoundSchema).max(NARRATIVE_SOUNDS_MAX).optional(),
})

/** A parsed map with defaults applied. */
export type TripMap = z.infer<typeof tripMapSchema>
/** The authored JSON shape (defaults optional). */
export type TripMapInput = z.input<typeof tripMapSchema>
