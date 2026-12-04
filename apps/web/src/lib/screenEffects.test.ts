import { describe, expect, test } from "vitest"
import { INTERFACE_GROOVE_MAX_STACKS, interfaceGrooveParams } from "./screenEffects"

describe("interfaceGrooveParams", () => {
  test("returns null when stack count is 0 or negative", () => {
    expect(interfaceGrooveParams(0)).toBeNull()
    expect(interfaceGrooveParams(-2)).toBeNull()
  })

  test("returns subtle sway at 1 stack and intense sway at max stack", () => {
    const one = interfaceGrooveParams(1)!
    const max = interfaceGrooveParams(INTERFACE_GROOVE_MAX_STACKS)!

    expect(one.scaleAmplitude).toBeCloseTo(0.008, 5)
    expect(one.rotateDeg).toBeCloseTo(0.3, 5)
    expect(one.scaleDurationSec).toBeCloseTo(16, 5)
    expect(one.rotateDurationSec).toBeCloseTo(11, 5)

    expect(max.scaleAmplitude).toBeCloseTo(0.07, 5)
    expect(max.rotateDeg).toBeCloseTo(3.2, 5)
    expect(max.scaleDurationSec).toBeCloseTo(8, 5)
    expect(max.rotateDurationSec).toBeCloseTo(6, 5)
  })

  test("ramps quadratically so middle stacks stay mild and clamps above max", () => {
    const one = interfaceGrooveParams(1)!
    const three = interfaceGrooveParams(3)!
    const five = interfaceGrooveParams(5)!
    const ten = interfaceGrooveParams(10)!

    const linearMidScale = (one.scaleAmplitude + five.scaleAmplitude) / 2
    expect(three.scaleAmplitude).toBeGreaterThan(one.scaleAmplitude)
    expect(three.scaleAmplitude).toBeLessThan(linearMidScale)
    expect(ten).toEqual(five)
  })
})
