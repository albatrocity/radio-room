import type { UserEffectKind } from "./schema"

/**
 * Ambient user effects an `apply-effect` outcome can apply (ADR 0247, 0249).
 * Each one sets the same timed modifier flag an Item Shops item sets on use, so
 * the web client's interface overlays and Item Shops' chat text pipeline render
 * it with no extra wiring. Text effects need Item Shops enabled in the room.
 *
 * Flag names are opaque strings shared with `@repo/game-logic` (interface) and
 * `@repo/plugin-item-shops` (text); drift tests in both plugins keep them in sync.
 */

export type UserEffectGroup = "interface" | "text"

export type UserEffectInfo = {
  group: UserEffectGroup
  /** Modifier flag name the effect sets (one flag per stack). */
  flag: string
  /** Short editor and road-sign label. */
  label: string
  icon: string
  /** What travelers see. */
  description: string
  /** The item that applies the same effect on use. */
  item: string
  /** Stacks past this change nothing on the client. */
  maxStacks: number
  /** Stacks when the outcome omits `stacks`. */
  defaultStacks: number
  intent: "positive" | "negative" | "neutral"
}

export const USER_EFFECT_CATALOG: Record<UserEffectKind, UserEffectInfo> = {
  "interface-blur": {
    group: "interface",
    flag: "interface_blur",
    label: "Interface blur",
    icon: "🌫️",
    description: "The whole screen goes hazy; more stacks, more blur.",
    item: "Fuzz Pedal",
    maxStacks: 7,
    defaultStacks: 3,
    intent: "negative",
  },
  "interface-saturate": {
    group: "interface",
    flag: "interface_saturate",
    label: "Oversaturated colors",
    icon: "🌈",
    description: "Colors run hot and vivid.",
    item: "Tube Overdrive",
    maxStacks: 2,
    defaultStacks: 1,
    intent: "positive",
  },
  "interface-groove": {
    group: "interface",
    flag: "interface_groove",
    label: "Groovy sway",
    icon: "🌀",
    description: "The whole app slowly sways and breathes.",
    item: "Caviar Joint",
    maxStacks: 5,
    defaultStacks: 2,
    intent: "negative",
  },
  "interface-dark": {
    group: "interface",
    flag: "interface_dark",
    label: "Forced dark mode",
    icon: "🌑",
    description: "The app switches to dark mode.",
    item: "Indica Gummies",
    maxStacks: 1,
    defaultStacks: 1,
    intent: "neutral",
  },
  "text-grow": {
    group: "text",
    flag: "grow",
    label: "Bigger text",
    icon: "🔊",
    description: "Chat messages go up a size per stack.",
    item: "Boost Pedal",
    maxStacks: 4,
    defaultStacks: 2,
    intent: "positive",
  },
  "text-shrink": {
    group: "text",
    flag: "shrink",
    label: "Smaller text",
    icon: "🔉",
    description: "Chat messages go down a size per stack.",
    item: "Compressor Pedal",
    maxStacks: 4,
    defaultStacks: 2,
    intent: "negative",
  },
  "text-echo": {
    group: "text",
    flag: "echo",
    label: "Echoing words",
    icon: "🔁",
    description: "Every word repeats, smaller each time.",
    item: "Analog Delay Pedal",
    maxStacks: 4,
    defaultStacks: 1,
    intent: "negative",
  },
  "text-caps": {
    group: "text",
    flag: "coffee_caps",
    label: "ALL CAPS",
    icon: "☕",
    description: "Everything comes out in caps.",
    item: "Coffee",
    maxStacks: 1,
    defaultStacks: 1,
    intent: "neutral",
  },
  "text-z-bang": {
    group: "text",
    flag: "coffee",
    label: "Z's become !",
    icon: "❗",
    description: "Every Z turns into an exclamation point.",
    item: "Coffee Pedal",
    maxStacks: 1,
    defaultStacks: 1,
    intent: "positive",
  },
  "text-snooze": {
    group: "text",
    flag: "snooze",
    label: "Vowels become Z",
    icon: "💤",
    description: "Every vowel turns into a Z.",
    item: "Snooze Pedal",
    maxStacks: 1,
    defaultStacks: 1,
    intent: "negative",
  },
  "text-gate": {
    group: "text",
    flag: "gate",
    label: "Lowercase gated",
    icon: "🚧",
    description: "Lowercase letters turn into underscores.",
    item: "Gate",
    maxStacks: 1,
    defaultStacks: 1,
    intent: "negative",
  },
  "text-scramble": {
    group: "text",
    flag: "scramble",
    label: "Scrambled letters",
    icon: "🔀",
    description: "Letters scramble within words; more stacks scramble harder.",
    item: "Sample & Hold",
    maxStacks: 3,
    defaultStacks: 1,
    intent: "negative",
  },
  "text-joker": {
    group: "text",
    flag: "joker",
    label: "Joker font",
    icon: "🃏",
    description: "Messages come out in a funny font.",
    item: "Joker Pedal",
    maxStacks: 1,
    defaultStacks: 1,
    intent: "negative",
  },
  "text-crunch": {
    group: "text",
    flag: "crunch",
    label: "CrUnChY letters",
    icon: "🥔",
    description: "Every other letter comes out bigger.",
    item: "Potato Chips",
    maxStacks: 1,
    defaultStacks: 1,
    intent: "neutral",
  },
  "text-green-words": {
    group: "text",
    flag: "matcha",
    label: "Green words",
    icon: "🍵",
    description: "Every word comes out green.",
    item: "Matcha Latte",
    maxStacks: 1,
    defaultStacks: 1,
    intent: "neutral",
  },
  "text-neapolitan": {
    group: "text",
    flag: "neapolitan",
    label: "Neapolitan words",
    icon: "🍨",
    description: "Words cycle through vanilla, chocolate, and strawberry.",
    item: "Neapolitan Ice Cream",
    maxStacks: 1,
    defaultStacks: 1,
    intent: "neutral",
  },
  "text-red-o": {
    group: "text",
    flag: "red_letter",
    label: "Red O's",
    icon: "🍅",
    description: "Every O turns red; more stacks, bolder red.",
    item: "Tomatoes",
    maxStacks: 3,
    defaultStacks: 1,
    intent: "neutral",
  },
  "text-orange-i": {
    group: "text",
    flag: "orange_letter",
    label: "Orange I's",
    icon: "🥕",
    description: "Every I, l, and 1 turns orange.",
    item: "Carrots",
    maxStacks: 3,
    defaultStacks: 1,
    intent: "neutral",
  },
  "text-green-p": {
    group: "text",
    flag: "greenpeas",
    label: "Green P's",
    icon: "🫛",
    description: "Every P turns green.",
    item: "Green Peas",
    maxStacks: 3,
    defaultStacks: 1,
    intent: "neutral",
  },
  "text-green-c": {
    group: "text",
    flag: "cucumber",
    label: "Light green C's",
    icon: "🥒",
    description: "Every C turns light green.",
    item: "Cucumber Slices",
    maxStacks: 3,
    defaultStacks: 1,
    intent: "neutral",
  },
  "text-yellow-ad": {
    group: "text",
    flag: "lemons",
    label: "Yellow A's and D's",
    icon: "🍋",
    description: "Every A and D turns yellow.",
    item: "Lemons",
    maxStacks: 3,
    defaultStacks: 1,
    intent: "neutral",
  },
  "text-pink-e": {
    group: "text",
    flag: "pink_flag",
    label: "Pink E's",
    icon: "🩷",
    description: "Every E turns pink.",
    item: "Lychees",
    maxStacks: 3,
    defaultStacks: 1,
    intent: "neutral",
  },
  "text-blue-punctuation": {
    group: "text",
    flag: "blue_letter",
    label: "Blue punctuation",
    icon: "🫐",
    description: "Periods, commas, colons, and ! ? turn blue.",
    item: "Blueberries",
    maxStacks: 3,
    defaultStacks: 1,
    intent: "positive",
  },
}

/** Stacks an `apply-effect` outcome applies: its own (capped), else the effect's default. */
export function userEffectStacks(outcome: { effect: UserEffectKind; stacks?: number }): number {
  const info = USER_EFFECT_CATALOG[outcome.effect]
  return Math.max(1, Math.min(info.maxStacks, outcome.stacks ?? info.defaultStacks))
}
