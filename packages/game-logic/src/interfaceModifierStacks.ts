import type { GameStateModifier } from "@repo/types"

/** Timed modifier flag: stackable UI blur on the web client (`apps/web` overlay). */
export const INTERFACE_BLUR_FLAG = "interface_blur"

/** Timed modifier flag: stackable viewport saturation on the web client (`backdrop-filter`). */
export const INTERFACE_SATURATE_FLAG = "interface_saturate"

/** Timed modifier flag: stackable slow whole-app sway/scale on the web client. */
export const INTERFACE_GROOVE_FLAG = "interface_groove"

/** Timed modifier flag: forces dark color mode on the web client while active. */
export const INTERFACE_DARK_FLAG = "interface_dark"

function countModifierStacksForFlag(
  modifiers: GameStateModifier[] | undefined,
  now: number,
  flagName: string,
): number {
  let stacks = 0
  for (const modifier of modifiers ?? []) {
    if (modifier.startAt > now || modifier.endAt <= now) continue
    for (const effect of modifier.effects) {
      if (effect.type === "flag" && effect.name === flagName && effect.value === true) {
        stacks += 1
      }
    }
  }
  return stacks
}

/**
 * Count active flag occurrences that apply the interface blur flag.
 */
export function countInterfaceBlurStacks(
  modifiers: GameStateModifier[] | undefined,
  now: number,
): number {
  return countModifierStacksForFlag(modifiers, now, INTERFACE_BLUR_FLAG)
}

/**
 * Count active flag occurrences that apply the interface saturation flag.
 */
export function countInterfaceSaturateStacks(
  modifiers: GameStateModifier[] | undefined,
  now: number,
): number {
  return countModifierStacksForFlag(modifiers, now, INTERFACE_SATURATE_FLAG)
}

/**
 * Count active flag occurrences that apply the interface groove flag.
 */
export function countInterfaceGrooveStacks(
  modifiers: GameStateModifier[] | undefined,
  now: number,
): number {
  return countModifierStacksForFlag(modifiers, now, INTERFACE_GROOVE_FLAG)
}

/**
 * Whether any active modifier forces dark mode on the web client.
 */
export function hasInterfaceDarkMode(
  modifiers: GameStateModifier[] | undefined,
  now: number,
): boolean {
  return countModifierStacksForFlag(modifiers, now, INTERFACE_DARK_FLAG) > 0
}
