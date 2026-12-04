/**
 * Screen Effects Utility Library
 *
 * - animate.css helpers for ephemeral plugin-driven animations (`ScreenEffectsProvider`).
 * - Modifier-driven viewport visuals (e.g. stackable blur overlay).
 */

import type { CSSProperties } from "react"
import type { ScreenEffectName, ScreenEffectTarget } from "@repo/types"

// Import animate.css styles
import "animate.css"

// ============================================================================
// Constants
// ============================================================================

/**
 * Default animation durations for each effect (in milliseconds)
 * These match the default animate.css durations
 */
export const DEFAULT_EFFECT_DURATIONS: Record<ScreenEffectName, number> = {
  bounce: 1000,
  flash: 1000,
  pulse: 1000,
  rubberBand: 1000,
  shakeX: 1000,
  shakeY: 1000,
  headShake: 1000,
  swing: 1000,
  tada: 1000,
  wobble: 1000,
  jello: 1000,
  heartBeat: 1300, // heartBeat is slightly longer
}

/**
 * The animate.css class prefix
 */
const ANIMATE_PREFIX = "animate__"

// ============================================================================
// DOM Utilities
// ============================================================================

/**
 * Find the target element for a screen effect based on target type and optional ID.
 *
 * @param target - The type of target ('room', 'nowPlaying', 'message', 'plugin')
 * @param targetId - Optional ID (timestamp for messages, componentId for plugins, or "latest")
 * @returns The DOM element or null if not found
 */
export function findTargetElement(
  target: ScreenEffectTarget,
  targetId?: string,
): HTMLElement | null {
  switch (target) {
    case "room":
      return document.querySelector('[data-screen-effect-target="room"]')

    case "nowPlaying":
      return document.querySelector('[data-screen-effect-target="nowPlaying"]')

    case "message":
      if (targetId === "latest") {
        // Find the most recent message
        const messages = document.querySelectorAll('[data-screen-effect-target="message"]')
        return messages.length > 0 ? (messages[messages.length - 1] as HTMLElement) : null
      }
      // Find by specific timestamp
      return document.querySelector(
        `[data-screen-effect-target="message"][data-message-id="${targetId}"]`,
      )

    case "plugin":
      if (!targetId) return null
      return document.querySelector(
        `[data-screen-effect-target="plugin"][data-plugin-component-id="${targetId}"]`,
      )

    case "user":
      if (!targetId) return null
      return document.querySelector(
        `[data-screen-effect-target="user"][data-user-id="${targetId}"]`,
      )

    default:
      return null
  }
}

// ============================================================================
// Animation Functions
// ============================================================================

/**
 * Apply an animation effect to an element.
 *
 * @param element - The DOM element to animate
 * @param effect - The animation effect name
 * @param duration - Optional custom duration in milliseconds
 * @returns A promise that resolves when the animation ends
 */
export function applyAnimation(
  element: HTMLElement,
  effect: ScreenEffectName,
  duration?: number,
): Promise<void> {
  return new Promise((resolve) => {
    const animatedClass = `${ANIMATE_PREFIX}animated`
    const effectClass = `${ANIMATE_PREFIX}${effect}`

    // Set custom duration if provided
    if (duration) {
      element.style.setProperty("--animate-duration", `${duration}ms`)
    }

    // Apply animation classes
    element.classList.add(animatedClass, effectClass)

    // Handle animation end
    const handleAnimationEnd = (event: AnimationEvent) => {
      if (event.target !== element) return
      event.stopPropagation()
      removeAnimation(element, effect, duration)
      resolve()
    }

    element.addEventListener("animationend", handleAnimationEnd, { once: true })

    // Fallback timeout in case animationend doesn't fire
    const fallbackDuration = duration || DEFAULT_EFFECT_DURATIONS[effect] || 1000
    setTimeout(() => {
      if (element.classList.contains(effectClass)) {
        removeAnimation(element, effect, duration)
        resolve()
      }
    }, fallbackDuration + 100)
  })
}

/**
 * Remove animation classes and custom properties from an element.
 *
 * @param element - The DOM element
 * @param effect - The animation effect name
 * @param hadCustomDuration - Whether a custom duration was set
 */
export function removeAnimation(
  element: HTMLElement,
  effect: ScreenEffectName,
  hadCustomDuration?: number,
): void {
  const animatedClass = `${ANIMATE_PREFIX}animated`
  const effectClass = `${ANIMATE_PREFIX}${effect}`

  element.classList.remove(animatedClass, effectClass)

  if (hadCustomDuration) {
    element.style.removeProperty("--animate-duration")
  }
}

/**
 * Get the duration for an effect (custom or default).
 *
 * @param effect - The animation effect name
 * @param customDuration - Optional custom duration in milliseconds
 * @returns The duration in milliseconds
 */
export function getEffectDuration(effect: ScreenEffectName, customDuration?: number): number {
  return customDuration || DEFAULT_EFFECT_DURATIONS[effect] || 1000
}

/** Client-only room edge glow when a poll is published (not an animate.css ScreenEffectName). */
export type ClientPollEffectName = "pollPulse"

export const POLL_PULSE_DURATION_MS = 600

export function applyPollPulse(
  element: HTMLElement,
  duration = POLL_PULSE_DURATION_MS,
): Promise<void> {
  if (typeof element.animate !== "function") {
    return Promise.resolve()
  }
  return element
    .animate(
      [
        { boxShadow: "0 0 0 0 rgba(99, 102, 241, 0)" },
        { boxShadow: "0 0 28px 6px rgba(99, 102, 241, 0.35)" },
        { boxShadow: "0 0 0 0 rgba(99, 102, 241, 0)" },
      ],
      { duration, easing: "ease-out", fill: "forwards" },
    )
    .finished.then(() => undefined)
    .catch(() => undefined)
}

// ============================================================================
// Interface viewport modifiers (blur + saturation stacks — see `@repo/game-logic`)
// ============================================================================

/** Blur radius added per concurrent modifier carrying `INTERFACE_BLUR_FLAG`. */
export const INTERFACE_BLUR_PER_STACK_PX = 2

/** Upper bound for blur radius (px). */
export const INTERFACE_BLUR_MAX_PX = 14

/** Base `saturate()` % at one stack (`INTERFACE_SATURATE_FLAG`). */
export const INTERFACE_SATURATE_BASE_PERCENT = 260

/** Extra `saturate()` % per additional stack (until cap). */
export const INTERFACE_SATURATE_PER_EXTRA_STACK_PERCENT = 40

/** Upper bound for `saturate()` percentage. */
export const INTERFACE_SATURATE_MAX_PERCENT = 300

export function interfaceBlurPx(stackCount: number): number {
  if (stackCount <= 0) return 0
  return Math.min(stackCount * INTERFACE_BLUR_PER_STACK_PX, INTERFACE_BLUR_MAX_PX)
}

/**
 * Maps stack count to CSS `saturate()` percentage (strong boost, stacks feel “cranked”).
 */
export function interfaceSaturatePercent(stackCount: number): number {
  if (stackCount <= 0) return 100
  return Math.min(
    INTERFACE_SATURATE_BASE_PERCENT + (stackCount - 1) * INTERFACE_SATURATE_PER_EXTRA_STACK_PERCENT,
    INTERFACE_SATURATE_MAX_PERCENT,
  )
}

export type InterfaceModifierBackdropParams = {
  /** Resolved blur radius in px (0 when reduced motion disables blur). */
  blurPx: number
  /** Concurrent modifiers carrying `INTERFACE_SATURATE_FLAG`. */
  saturateStackCount: number
}

/**
 * Full-viewport overlay using `backdrop-filter`: optional blur + optional saturation.
 * Pair with `position: fixed`; `pointer-events: none` keeps the UI interactive.
 */
export function interfaceModifierBackdropStyle(
  params: InterfaceModifierBackdropParams,
): CSSProperties {
  const { blurPx, saturateStackCount } = params
  const filters: string[] = []
  if (blurPx > 0) {
    filters.push(`blur(${blurPx}px)`)
  }
  if (saturateStackCount > 0) {
    filters.push(`saturate(${interfaceSaturatePercent(saturateStackCount)}%)`)
  }
  if (filters.length === 0) {
    return { pointerEvents: "none" }
  }
  const backdrop = filters.join(" ")
  return {
    position: "fixed",
    inset: 0,
    pointerEvents: "none",
    backdropFilter: backdrop,
    WebkitBackdropFilter: backdrop,
    transition: "backdrop-filter 0.35s ease-out, -webkit-backdrop-filter 0.35s ease-out",
  }
}

// ============================================================================
// Interface groove (whole-app slow scale + rotate sway — `INTERFACE_GROOVE_FLAG`)
// ============================================================================

/** Visual stack cap for `INTERFACE_GROOVE_FLAG`. */
export const INTERFACE_GROOVE_MAX_STACKS = 5

export type InterfaceGrooveParams = {
  /** Fractional scale delta (e.g. `0.008` => `0.992`..`1.008`). */
  scaleAmplitude: number
  /** Rotation amplitude in degrees (e.g. `0.3` => `-0.3deg`..`+0.3deg`). */
  rotateDeg: number
  /** Scale loop duration in seconds. */
  scaleDurationSec: number
  /** Rotation loop duration in seconds (coprime-ish with scale so they drift). */
  rotateDurationSec: number
}

const GROOVE_MIN_SCALE = 0.008
const GROOVE_MAX_SCALE = 0.07
const GROOVE_MIN_ROTATE_DEG = 0.3
const GROOVE_MAX_ROTATE_DEG = 3.2
const GROOVE_MAX_SCALE_DURATION_SEC = 16
const GROOVE_MIN_SCALE_DURATION_SEC = 8
const GROOVE_MAX_ROTATE_DURATION_SEC = 11
const GROOVE_MIN_ROTATE_DURATION_SEC = 6

/**
 * Maps `INTERFACE_GROOVE_FLAG` stack count to whole-app sway parameters.
 * Quadratic ramp from stack 1 (barely there) to stack 5 (uncomfortable) so
 * intermediate stacks stay mild. Returns `null` when inactive.
 */
export function interfaceGrooveParams(stackCount: number): InterfaceGrooveParams | null {
  if (stackCount <= 0) return null
  const clamped = Math.min(stackCount, INTERFACE_GROOVE_MAX_STACKS)
  const t = (clamped - 1) / (INTERFACE_GROOVE_MAX_STACKS - 1)
  const q = t * t
  return {
    scaleAmplitude: GROOVE_MIN_SCALE + q * (GROOVE_MAX_SCALE - GROOVE_MIN_SCALE),
    rotateDeg: GROOVE_MIN_ROTATE_DEG + q * (GROOVE_MAX_ROTATE_DEG - GROOVE_MIN_ROTATE_DEG),
    scaleDurationSec:
      GROOVE_MAX_SCALE_DURATION_SEC -
      q * (GROOVE_MAX_SCALE_DURATION_SEC - GROOVE_MIN_SCALE_DURATION_SEC),
    rotateDurationSec:
      GROOVE_MAX_ROTATE_DURATION_SEC -
      q * (GROOVE_MAX_ROTATE_DURATION_SEC - GROOVE_MIN_ROTATE_DURATION_SEC),
  }
}
