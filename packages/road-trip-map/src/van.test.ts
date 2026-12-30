import { describe, expect, it } from "vitest"
import { parseTripMap } from "./parseTripMap"
import { SAMPLE_TRIP_MAP } from "./sampleMap"
import { formatShare, incidentCostEstimate, levyRate } from "./incidents"
import { compileVan, productOf, VAN_ITEM_IDS } from "./van"

const parsed = parseTripMap(SAMPLE_TRIP_MAP)
if (!parsed.ok) throw new Error("sample map must parse")
const map = parsed.map

describe("compileVan", () => {
  it("compiles parts to speed and mpg factors, and the fee waiver", () => {
    const van = compileVan([VAN_ITEM_IDS.spoiler, VAN_ITEM_IDS.turbo, VAN_ITEM_IDS.tires])
    expect(productOf(van.speedFactors)).toBeCloseTo(1.05 * 1.25 * 1.04, 9)
    expect(van.mpgFactors).toEqual([
      { source: "turbocharger", label: "Turbocharger", factor: 0.75 },
    ])
    expect(van.waivesNextFee).toBe(false)
    expect(compileVan([VAN_ITEM_IDS.aaa]).waivesNextFee).toBe(true)
  })

  it("ignores unknown ids", () => {
    expect(compileVan(["jetpack"]).speedFactors).toEqual([])
  })
})

describe("incidentCostEstimate", () => {
  it("lists each fund step scaled by costScale", () => {
    expect(incidentCostEstimate(map, "engine-failure", 9, 1.5)).toEqual([
      { purpose: "tow", provider: "the tow truck", cost: 90, waivable: true },
      { purpose: "repair", provider: "Hank's Garage", cost: 150, waivable: false },
    ])
    expect(incidentCostEstimate(map, "blown-tire", 1)).toEqual([
      { purpose: "roadside", provider: "roadside service", cost: 40, waivable: true },
    ])
    expect(incidentCostEstimate(map, "traffic-jam", 1)).toEqual([])
  })
})

describe("levy previews", () => {
  it("levyRate is the same share of every wallet, capped at everything", () => {
    expect(levyRate(120, 6_000)).toBeCloseTo(0.02, 9)
    expect(levyRate(9_000, 6_000)).toBe(1)
    expect(levyRate(0, 6_000)).toBe(0)
    expect(levyRate(50, 0)).toBe(1)
  })

  it("formatShare reads like the levy notice", () => {
    expect(formatShare(0.012)).toBe("1.2%")
    expect(formatShare(0.0001)).toBe("0.1%")
    expect(formatShare(0.256)).toBe("26%")
  })
})
