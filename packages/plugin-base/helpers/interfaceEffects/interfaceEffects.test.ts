import { describe, expect, test } from "vitest"
import type { GameStateModifier } from "@repo/types"
import {
  INTERFACE_BLUR_FLAG,
  INTERFACE_DARK_FLAG,
  INTERFACE_GROOVE_FLAG,
  INTERFACE_SATURATE_FLAG,
  countInterfaceBlurStacks,
  countInterfaceGrooveStacks,
  countInterfaceSaturateStacks,
  hasInterfaceDarkMode,
} from "./index"

describe("countInterfaceBlurStacks", () => {
  test("counts one stack per active modifier with blur flag", () => {
    const now = 1000
    const modifiers: GameStateModifier[] = [
      {
        id: "b1",
        name: "blur1",
        source: "test",
        stackBehavior: "stack",
        startAt: 0,
        endAt: 2000,
        effects: [{ type: "flag", name: INTERFACE_BLUR_FLAG, value: true }],
      },
      {
        id: "b2",
        name: "blur2",
        source: "test",
        stackBehavior: "stack",
        startAt: 500,
        endAt: 1500,
        effects: [{ type: "flag", name: INTERFACE_BLUR_FLAG, value: true }],
      },
    ]
    expect(countInterfaceBlurStacks(modifiers, now)).toBe(2)
  })

  test("ignores expired modifiers and false flag values", () => {
    const now = 3000
    const modifiers: GameStateModifier[] = [
      {
        id: "expired",
        name: "blur-expired",
        source: "test",
        stackBehavior: "stack",
        startAt: 0,
        endAt: 2000,
        effects: [{ type: "flag", name: INTERFACE_BLUR_FLAG, value: true }],
      },
      {
        id: "off",
        name: "blur-off",
        source: "test",
        stackBehavior: "stack",
        startAt: 0,
        endAt: 5000,
        effects: [{ type: "flag", name: INTERFACE_BLUR_FLAG, value: false }],
      },
    ]
    expect(countInterfaceBlurStacks(modifiers, now)).toBe(0)
  })
})

describe("countInterfaceSaturateStacks", () => {
  test("counts one stack per active modifier with saturate flag", () => {
    const now = 1000
    const modifiers: GameStateModifier[] = [
      {
        id: "s1",
        name: "sat1",
        source: "test",
        stackBehavior: "stack",
        startAt: 0,
        endAt: 2000,
        effects: [{ type: "flag", name: INTERFACE_SATURATE_FLAG, value: true }],
      },
      {
        id: "s2",
        name: "sat2",
        source: "test",
        stackBehavior: "stack",
        startAt: 500,
        endAt: 1500,
        effects: [{ type: "flag", name: INTERFACE_SATURATE_FLAG, value: true }],
      },
    ]
    expect(countInterfaceSaturateStacks(modifiers, now)).toBe(2)
  })

  test("ignores expired modifiers and false flag values", () => {
    const now = 3000
    const modifiers: GameStateModifier[] = [
      {
        id: "expired",
        name: "sat-expired",
        source: "test",
        stackBehavior: "stack",
        startAt: 0,
        endAt: 2000,
        effects: [{ type: "flag", name: INTERFACE_SATURATE_FLAG, value: true }],
      },
      {
        id: "off",
        name: "sat-off",
        source: "test",
        stackBehavior: "stack",
        startAt: 0,
        endAt: 5000,
        effects: [{ type: "flag", name: INTERFACE_SATURATE_FLAG, value: false }],
      },
    ]
    expect(countInterfaceSaturateStacks(modifiers, now)).toBe(0)
  })

  test("sums multiple occurrences of the same flag within a single modifier", () => {
    const now = 1000
    const modifiers: GameStateModifier[] = [
      {
        id: "joint-1",
        name: "caviar_joint",
        source: "test",
        stackBehavior: "stack",
        startAt: 0,
        endAt: 5000,
        effects: [
          { type: "flag", name: INTERFACE_SATURATE_FLAG, value: true },
          { type: "flag", name: INTERFACE_SATURATE_FLAG, value: true },
          { type: "flag", name: INTERFACE_SATURATE_FLAG, value: true },
        ],
      },
    ]
    expect(countInterfaceSaturateStacks(modifiers, now)).toBe(3)
    expect(countInterfaceSaturateStacks(modifiers, 6000)).toBe(0)
  })
})

describe("countInterfaceGrooveStacks", () => {
  test("counts active groove flag occurrences across modifiers", () => {
    const now = 1000
    const modifiers: GameStateModifier[] = [
      {
        id: "g1",
        name: "groove1",
        source: "test",
        stackBehavior: "stack",
        startAt: 0,
        endAt: 2000,
        effects: [{ type: "flag", name: INTERFACE_GROOVE_FLAG, value: true }],
      },
      {
        id: "g2",
        name: "groove2",
        source: "test",
        stackBehavior: "stack",
        startAt: 0,
        endAt: 2000,
        effects: [
          { type: "flag", name: INTERFACE_GROOVE_FLAG, value: true },
          { type: "flag", name: INTERFACE_GROOVE_FLAG, value: true },
        ],
      },
      {
        id: "expired",
        name: "groove-expired",
        source: "test",
        stackBehavior: "stack",
        startAt: 0,
        endAt: 500,
        effects: [{ type: "flag", name: INTERFACE_GROOVE_FLAG, value: true }],
      },
    ]
    expect(countInterfaceGrooveStacks(modifiers, now)).toBe(3)
  })
})

describe("hasInterfaceDarkMode", () => {
  test("returns true while an active modifier carries interface_dark", () => {
    const now = 1000
    const modifiers: GameStateModifier[] = [
      {
        id: "d1",
        name: "indica_gummies",
        source: "test",
        stackBehavior: "stack",
        startAt: 0,
        endAt: 2000,
        effects: [{ type: "flag", name: INTERFACE_DARK_FLAG, value: true }],
      },
    ]
    expect(hasInterfaceDarkMode(modifiers, now)).toBe(true)
    expect(hasInterfaceDarkMode(modifiers, 2000)).toBe(false)
    expect(hasInterfaceDarkMode(undefined, now)).toBe(false)
  })
})
