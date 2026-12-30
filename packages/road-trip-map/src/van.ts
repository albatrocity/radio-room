/**
 * Van parts and consumables (M3). Pure catalog data shared by the plugin
 * (item definitions, `compileVan`), Game Studio (offers picker, presets), and
 * web (Van tab slots). Item behavior lives in `plugin-road-trip/items`.
 */

export const ROAD_TRIP_PLUGIN_NAME = "road-trip"

/** Full item definition id for a road-trip item. */
export function roadTripItemId(shortId: string): string {
  return `${ROAD_TRIP_PLUGIN_NAME}:${shortId}`
}

/**
 * What an item does for a challenge or a tow that lists it as gear (ADR 0295).
 * `use`: ends the challenge when someone uses it. `fitted`: ends it at once if
 * it's on the van. `ease`: the van crawls no slower than `factor`, for this
 * share of the time limit. `repairs`: a tow's waits take this share of the time.
 */
export type GearBehavior =
  | { kind: "use" }
  | { kind: "fitted" }
  | { kind: "ease"; factor: number; durationScale: number }
  | { kind: "repairs"; timeScale: number }

export type PartSlot = "aero" | "engine" | "tires" | "horn" | "membership"

export const PART_SLOTS: readonly { slot: PartSlot; label: string }[] = [
  { slot: "aero", label: "Aero" },
  { slot: "engine", label: "Engine" },
  { slot: "tires", label: "Tires" },
  { slot: "horn", label: "Horn" },
  { slot: "membership", label: "Membership" },
]

export type VanPartSpec = {
  shortId: string
  slot: PartSlot
  name: string
  emoji: string
  description: string
  coinValue: number
  /** Chat copy after the installer's name: "Sam bolted on a turbocharger". */
  installed: string
  speed?: number
  /** Fuel economy multiplier: 0.75 burns a third more per mile. */
  mpg?: number
  gear?: GearBehavior
  /** `fitted` gear: the sign posted when it handles a challenge. */
  fittedCopy?: { title: string; body: string }
  /** Spent on the next waivable fee (roadside, tow), which then costs nothing. */
  waivesNextFee?: true
}

export type VanConsumableSpec = {
  shortId: string
  name: string
  emoji: string
  description: string
  coinValue: number
  gear: GearBehavior
  /** The sign when it ends a challenge; `title` follows the user's name ("Sam patched the tire"). */
  resolvedCopy: { title: string; body: string }
  /** Refusal when no open challenge lists it. */
  saveFor: string
  /** Teaser on a crawl's start sign when this item can end it. */
  hint?: string
}

export const VAN_ITEM_IDS = {
  spoiler: "aero-spoiler",
  turbo: "turbocharger",
  tires: "road-grip-tires",
  horn: "obnoxious-horn",
  aaa: "aaa-card",
  fixAFlat: "fix-a-flat",
  cbRadio: "cb-radio",
  tripGuide: "trip-guide",
} as const

export const VAN_PARTS: readonly VanPartSpec[] = [
  {
    shortId: VAN_ITEM_IDS.spoiler,
    slot: "aero",
    name: "Aerodynamic Spoiler",
    emoji: "🪽",
    description: "Bolt it on for a little extra speed (×1.05).",
    coinValue: 60,
    installed: "bolted on an aerodynamic spoiler",
    speed: 1.05,
  },
  {
    shortId: VAN_ITEM_IDS.turbo,
    slot: "engine",
    name: "Turbocharger",
    emoji: "🔥",
    description: "Much faster (×1.25), but it drinks gas (mpg ×0.75).",
    coinValue: 150,
    installed: "bolted on a turbocharger",
    speed: 1.25,
    mpg: 0.75,
  },
  {
    shortId: VAN_ITEM_IDS.tires,
    slot: "tires",
    name: "Deluxe Tires",
    emoji: "🛞",
    description: "Slightly faster (×1.04) and they never blow out.",
    coinValue: 90,
    installed: "fitted Deluxe tires",
    speed: 1.04,
    gear: { kind: "fitted" },
    fittedCopy: {
      title: "Deluxe Tires took the hit and kept on rolling",
      body: "Something sharp on the road. The enhanced tires handle it without a problem.",
    },
  },
  {
    shortId: VAN_ITEM_IDS.horn,
    slot: "horn",
    name: "Obnoxious Horn",
    emoji: "📯",
    description: "Traffic jams crawl at ×0.55 instead of ×0.4 and clear a quarter sooner.",
    coinValue: 40,
    installed: "wired up an obnoxious horn",
    gear: { kind: "ease", factor: 0.55, durationScale: 0.75 },
  },
  {
    shortId: VAN_ITEM_IDS.aaa,
    slot: "membership",
    name: "AAA Card",
    emoji: "💳",
    description: "Covers the next roadside service or tow in full (the wait still applies).",
    coinValue: 50,
    installed: "tucked a AAA card in the glovebox",
    waivesNextFee: true,
  },
]

export const VAN_CONSUMABLES: readonly VanConsumableSpec[] = [
  {
    shortId: VAN_ITEM_IDS.fixAFlat,
    name: "Fix-a-Flat",
    emoji: "🧴",
    description: "Use during a blown tire to patch it on the spot.",
    coinValue: 30,
    gear: { kind: "use" },
    saveFor: "Save it for a blown tire.",
    resolvedCopy: {
      title: "patched the tire",
      body: "Fix-a-Flat to the rescue. Back on the road.",
    },
  },
  {
    shortId: VAN_ITEM_IDS.cbRadio,
    name: "CB Radio",
    emoji: "📻",
    description: "Use during a traffic jam to find a way around it.",
    coinValue: 35,
    gear: { kind: "use" },
    saveFor: "Save it for a traffic jam.",
    resolvedCopy: {
      title: "found a way around",
      body: "A trucker on channel 19 knew a back road. Back to cruising speed.",
    },
    hint: "Maybe some radio communication will help.",
  },
]

/**
 * Trip knowledge items (ADR 0222): they change what the van knows, not how it
 * drives. Spent only when they change something. Maps that unlock layers are
 * authored per trip (`tripMaps.ts`, ADR 0227).
 */
export type TripGuideItemSpec = {
  shortId: string
  name: string
  emoji: string
  description: string
  coinValue: number
  /** `reveal-ahead`: every non-secret site ahead. */
  effect: "reveal-ahead"
  /** Refusal copy when there's nothing for it to do. */
  idle: string
}

export const TRIP_GUIDE_ITEMS: readonly TripGuideItemSpec[] = [
  {
    shortId: VAN_ITEM_IDS.tripGuide,
    name: "Trip Guide",
    emoji: "📘",
    description: "Use it on a trip to name every stop still ahead (secrets stay secret).",
    coinValue: 25,
    effect: "reveal-ahead",
    idle: "The guide has nothing new to tell you.",
  },
]

/**
 * Fuel the van carries (ADR 0228): poured in while driving, never more than
 * the tank holds. It never ends an incident or a fund.
 */
export type VanFuelSpec = {
  shortId: string
  name: string
  emoji: string
  description: string
  coinValue: number
  gallons: number
}

export const GAS_CANISTER: VanFuelSpec = {
  shortId: "gas-canister",
  name: "Gas Canister",
  emoji: "⛽",
  description: "Pour 3 gallons into the tank while the van is driving. It won't fill past full.",
  coinValue: 40,
  gallons: 3,
}

export const VAN_FUEL_ITEMS: readonly VanFuelSpec[] = [GAS_CANISTER]

export function vanFuelItem(shortId: string): VanFuelSpec | undefined {
  return VAN_FUEL_ITEMS.find((item) => item.shortId === shortId)
}

export function tripGuideItem(shortId: string): TripGuideItemSpec | undefined {
  return TRIP_GUIDE_ITEMS.find((item) => item.shortId === shortId)
}

export function vanPart(shortId: string): VanPartSpec | undefined {
  return VAN_PARTS.find((part) => part.shortId === shortId)
}

/** True when `definitionId` is a lasting van part (`road-trip:turbocharger`, …). */
export function isVanPartDefinitionId(definitionId: string): boolean {
  return VAN_PARTS.some((part) => roadTripItemId(part.shortId) === definitionId)
}

export function vanConsumable(shortId: string): VanConsumableSpec | undefined {
  return VAN_CONSUMABLES.find((item) => item.shortId === shortId)
}

export type VanFactor = { source: string; label: string; factor: number }

export type CompiledVan = {
  speedFactors: VanFactor[]
  mpgFactors: VanFactor[]
  waivesNextFee: boolean
}

/** Installed parts → the motion primitives they compile to (D4). Pure. */
export function compileVan(partIds: readonly string[]): CompiledVan {
  const out: CompiledVan = {
    speedFactors: [],
    mpgFactors: [],
    waivesNextFee: false,
  }
  for (const id of partIds) {
    const part = vanPart(id)
    if (!part) continue
    if (part.speed !== undefined)
      out.speedFactors.push({ source: part.shortId, label: part.name, factor: part.speed })
    if (part.mpg !== undefined)
      out.mpgFactors.push({ source: part.shortId, label: part.name, factor: part.mpg })
    if (part.waivesNextFee) out.waivesNextFee = true
  }
  return out
}

export function productOf(factors: readonly { factor: number }[]): number {
  return factors.reduce((product, f) => product * f.factor, 1)
}
