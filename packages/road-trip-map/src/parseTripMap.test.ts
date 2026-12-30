import { describe, expect, it } from "vitest"
import { parseTripMap } from "./parseTripMap"
import { SAMPLE_TRIP_MAP } from "./sampleMap"
import {
  baseGallonsPerMile,
  effectiveSkipDefault,
  fuelPlan,
  gasCost,
  parkPlan,
  physicalMediaStockOf,
  resolveSiteSettings,
  revealMileAtBaseSpeed,
  routeMiles,
  skipPollQuestion,
} from "./derive"
import { tripMapContentHash } from "./hash"
import {
  TRIP_MAP_MAX_BYTES,
  USER_EFFECT_KINDS,
  USER_EFFECT_MAX_STACKS,
  type TripMapInput,
} from "./schema"
import { USER_EFFECT_CATALOG, userEffectStacks } from "./userEffects"
import { GENERIC_SITE_PRESETS, siteFromPreset } from "./presets"
import { eventFromPreset } from "./incidents"
import { mapEvents, mapSites } from "./stops"

function clone(): TripMapInput {
  return structuredClone(SAMPLE_TRIP_MAP)
}

/** Swap the map's events, keeping its sites. */
function setEvents(m: TripMapInput, events: TripMapInput["stops"]): void {
  m.stops = [...mapSites(m), ...events]
}

function codes(result: ReturnType<typeof parseTripMap>): string[] {
  return result.issues.map((i) => i.code)
}

describe("parseTripMap", () => {
  it("accepts the sample map from a JSON string and applies defaults", () => {
    const result = parseTripMap(JSON.stringify(SAMPLE_TRIP_MAP))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(routeMiles(result.map.route)).toBe(12)
    expect(result.hash).toMatch(/^[0-9a-f]{8}$/)
    expect(result.issues).toEqual([])
  })

  it("applies tuning defaults when tuning is omitted", () => {
    const input = clone()
    delete input.tuning
    const result = parseTripMap(input)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.map.tuning).toEqual({
      tankGallons: 15,
      lowFuelPct: 0.15,
      parkMinutes: 4,
      revealMiles: 10,
      skipPoll: { leadMinutes: 1.5, durationSec: 45, default: "skip" },
      funds: { mode: "automatic", windowMinutes: 3 },
      vanPlayback: { formats: ["CD", "LP", "TAPE", "45"], gentle: false },
    })
  })

  it("rejects invalid JSON and oversized input", () => {
    expect(codes(parseTripMap("{nope"))).toEqual(["invalid-json"])
    expect(codes(parseTripMap(" ".repeat(TRIP_MAP_MAX_BYTES + 1)))).toEqual(["too-large"])
  })

  it("reports schema errors with paths", () => {
    const input = clone() as Record<string, unknown>
    input.title = ""
    const result = parseTripMap(input)
    expect(result.ok).toBe(false)
    expect(result.issues[0]?.path).toBe("title")
  })

  it("accepts site story beats and rejects an empty narrative", () => {
    const input = clone()
    mapSites(input)[0]!.beats = [
      { at: "arrival", narrative: "Welcome in.", narrativeVariant: "site" },
      { at: "departure", narrative: "The owner leans in close.", narrativeVariant: "info" },
    ]
    expect(parseTripMap(input).ok).toBe(true)
    mapSites(input)[0]!.beats = [{ at: "departure", narrative: "" }]
    expect(parseTripMap(input).ok).toBe(false)
  })

  it("accepts whenAt on an elapsed beat (ADR 0261)", () => {
    const input = clone()
    input.keyItems = [{ id: "snacks", name: "Snacks" }]
    mapSites(input)[0]!.beats = [
      { at: 1, when: { has: "snacks" }, whenAt: "now", narrative: "Still holding snacks." },
      { at: 2, when: { has: "snacks" }, whenAt: "arrival", narrative: "Had snacks at park." },
    ]
    const parsed = parseTripMap(input)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(mapSites(parsed.map)[0]!.beats?.[0]?.whenAt).toBe("now")
    expect(mapSites(parsed.map)[0]!.beats?.[1]?.whenAt).toBe("arrival")
  })

  it("gives an older map one clear error instead of a page of schema ones (ADR 0295)", () => {
    const old = { ...clone(), schemaVersion: 1, stops: undefined, sites: [], events: [] }
    const result = parseTripMap(old)
    expect(result.ok).toBe(false)
    expect(codes(result)).toEqual(["old-format"])
  })

  it("rejects non-https image URLs", () => {
    const input = clone()
    mapSites(input)[0]!.imageUrl = "http://example.com/a.png"
    expect(parseTripMap(input).ok).toBe(false)
  })

  it("requires exactly one destination at the end of the route", () => {
    const none = clone()
    delete mapSites(none)[4]!.role
    expect(codes(parseTripMap(none))).toContain("no-destination")

    const two = clone()
    mapSites(two)[1]!.role = "destination"
    expect(codes(parseTripMap(two))).toContain("multiple-destinations")

    const short = clone()
    mapSites(short)[4]!.mile = 11
    expect(codes(parseTripMap(short))).toContain("destination-not-at-end")
  })

  it("rejects duplicate ids and sites beyond the route", () => {
    const dup = clone()
    mapSites(dup)[1]!.id = "record-store"
    expect(codes(parseTripMap(dup))).toContain("duplicate-stop-id")

    const beyond = clone()
    mapSites(beyond)[0]!.mile = 20
    expect(codes(parseTripMap(beyond))).toContain("site-beyond-route")
  })

  it("warns when exits are closer than the skip-poll lead", () => {
    const input = clone()
    mapSites(input)[1]!.mile = 5
    const result = parseTripMap(input)
    expect(result.ok).toBe(true)
    expect(codes(result)).toContain("exits-too-close")
  })

  it("warns when a mystery poll question names the site", () => {
    const input = clone()
    mapSites(input)[0]!.skipPoll = { mystery: true, question: "Dusty Boots Records ahead?" }
    expect(codes(parseTripMap(input))).toContain("mystery-names-site")
  })

  it("warns when a poll would open before departure", () => {
    const input = clone()
    mapSites(input)[0]!.mile = 1
    expect(codes(parseTripMap(input))).toContain("poll-before-departure")
  })

  it("blocks unknown items through validateShop", () => {
    const result = parseTripMap(clone(), {
      validateShop: ({ offers }) =>
        offers?.some((o) => o.definitionId === "item-shops:carrots")
          ? { ok: false, errors: ['Unknown item "item-shops:carrots"'] }
          : { ok: true },
    })
    expect(result.ok).toBe(false)
    expect(codes(result)).toContain("unknown-item")
  })

  it("validates a records-only site's bin with no offers", () => {
    const requests: unknown[] = []
    parseTripMap(clone(), {
      validateShop: (req) => {
        requests.push(req)
        return { ok: true }
      },
    })
    expect(requests[0]).toEqual({ physicalMedia: { library: { formats: ["LP", "45"] } } })
  })

  const PICK = {
    source: "spotify" as const,
    id: "harvest",
    title: "Harvest",
    artist: "Neil Young",
    year: 1972,
    trackCount: 10,
    format: "LP" as const,
  }

  it("passes picks beside the library filter to validateShop", () => {
    const input = clone()
    mapSites(input)[0]!.services = {
      physicalMedia: { library: { genres: ["Country"] }, picks: [PICK] },
    }
    const requests: unknown[] = []
    parseTripMap(input, {
      validateShop: (req) => {
        requests.push(req)
        return { ok: true }
      },
    })
    expect(requests[0]).toEqual({
      physicalMedia: { library: { genres: ["Country"] }, picks: [PICK] },
    })
  })

  it("caps picks and rejects an unknown pick source", () => {
    const input = clone()
    mapSites(input)[0]!.services = {
      physicalMedia: { picks: Array.from({ length: 25 }, () => PICK) },
    }
    expect(parseTripMap(input).ok).toBe(false)
    const bad = clone() as unknown as { stops: { kind: string; services?: unknown }[] }
    bad.stops[0]!.services = { physicalMedia: { picks: [{ ...PICK, source: "tidal" }] } }
    expect(parseTripMap(bad).ok).toBe(false)
  })

  it("warns about a record bin with neither picks nor a library filter", () => {
    const input = clone()
    mapSites(input)[0]!.services = { physicalMedia: { picks: [] } }
    delete mapSites(input)[0]!.shop
    expect(codes(parseTripMap(input))).toContain("empty-shop")
  })

  it("rejects an unknown physical media format", () => {
    const input = clone() as unknown as { stops: { kind: string; services?: unknown }[] }
    input.stops[0]!.services = { physicalMedia: { formats: ["8-TRACK"] } }
    expect(parseTripMap(input).ok).toBe(false)
  })

  it("accepts a per-traveler record count of 1–8 or all", () => {
    const withCount = clone()
    mapSites(withCount)[0]!.services = { physicalMedia: { library: {}, count: 2 } }
    expect(parseTripMap(withCount).ok).toBe(true)
    const withAll = clone()
    mapSites(withAll)[0]!.services = { physicalMedia: { library: {}, count: "all" } }
    expect(parseTripMap(withAll).ok).toBe(true)
    const tooHigh = clone()
    mapSites(tooHigh)[0]!.services = { physicalMedia: { library: {}, count: 9 } }
    expect(parseTripMap(tooHigh).ok).toBe(false)
  })

  it("treats count-only authored stock as stock, not a library filter", () => {
    expect(physicalMediaStockOf({ count: 2 })).toEqual({ count: 2 })
    expect(physicalMediaStockOf({ count: "all" })).toEqual({ count: "all" })
    expect(physicalMediaStockOf({ formats: ["LP"] })).toEqual({ library: { formats: ["LP"] } })
  })

  it("warns when count is all on an unbounded library filter", () => {
    const wide = clone()
    mapSites(wide)[0]!.services = { physicalMedia: { library: {}, count: "all" } }
    expect(codes(parseTripMap(wide))).toContain("all-records-unbounded")
    const narrowed = clone()
    mapSites(narrowed)[0]!.services = {
      physicalMedia: { library: { genres: ["Country"] }, count: "all" },
    }
    expect(codes(parseTripMap(narrowed))).not.toContain("all-records-unbounded")
    const picksOnly = clone()
    mapSites(picksOnly)[0]!.services = { physicalMedia: { picks: [PICK], count: "all" } }
    expect(codes(parseTripMap(picksOnly))).not.toContain("all-records-unbounded")
  })

  it("warns when a site sells formats the van can't play", () => {
    const cdVan = (mutate: (map: TripMapInput) => void = () => {}) => {
      const input = clone()
      input.tuning = { ...input.tuning, vanPlayback: { formats: ["CD"] } }
      mutate(input)
      return parseTripMap(input)
    }
    const lpBin = cdVan()
    expect(lpBin.issues.find((i) => i.code === "van-cannot-play")).toMatchObject({
      severity: "warning",
      siteId: "record-store",
      message:
        "Dusty Boots Records sells LPs and 45s the van can't play; travelers need their own player.",
    })
    expect(
      codes(cdVan((m) => (mapSites(m)[0]!.services = { physicalMedia: { library: {} } }))),
    ).toContain("van-cannot-play")
    expect(
      codes(cdVan((m) => (mapSites(m)[0]!.services = { physicalMedia: { formats: ["CD"] } }))),
    ).not.toContain("van-cannot-play")
    const lpPick = cdVan(
      (m) => (mapSites(m)[0]!.services = { physicalMedia: { picks: [{ ...PICK, format: "LP" }] } }),
    )
    expect(lpPick.issues.find((i) => i.code === "van-cannot-play")?.message).toContain("sells LPs")
    expect(
      codes(
        cdVan(
          (m) =>
            (mapSites(m)[0]!.services = { physicalMedia: { picks: [{ ...PICK, format: "CD" }] } }),
        ),
      ),
    ).not.toContain("van-cannot-play")
    expect(codes(parseTripMap(clone()))).not.toContain("van-cannot-play")
  })

  it("warns about a shop block that sells nothing", () => {
    const input = clone()
    delete mapSites(input)[0]!.services
    expect(codes(parseTripMap(input))).toContain("empty-shop")
  })

  it("passes shop availability warnings through without blocking", () => {
    const result = parseTripMap(clone(), {
      validateShop: () => ({ ok: true, warnings: ["Record Store only opens on the bridge"] }),
    })
    expect(result.ok).toBe(true)
    expect(result.issues).toContainEqual(
      expect.objectContaining({
        severity: "warning",
        code: "shop-availability",
        message: "Farmers Market: Record Store only opens on the bridge",
        siteId: "farmers-market",
      }),
    )
  })

  it("warns about an unreachable deadline", () => {
    const input = clone()
    input.route.deadlineAt = "2026-10-02T20:05:00.000Z"
    const result = parseTripMap(input, { departAt: Date.parse("2026-10-02T20:00:00.000Z") })
    expect(codes(result)).toContain("deadline-unreachable")
  })
})

describe("derive", () => {
  const parsed = parseTripMap(SAMPLE_TRIP_MAP)
  if (!parsed.ok) throw new Error("sample map must parse")
  const map = parsed.map

  it("resolves site settings from tuning", () => {
    const settings = resolveSiteSettings(map, mapSites(map)[0]!)
    expect(settings).toMatchObject({
      optional: true,
      mystery: false,
      revealMiles: 3,
      pollLeadMs: 90_000,
      pollDurationMs: 45_000,
      skipDefault: "skip",
      parkMs: 240_000,
    })
    expect(resolveSiteSettings(map, mapSites(map)[4]!).optional).toBe(false)
  })

  it("defaults mystery sites to reveal on arrival and supports always", () => {
    const mystery = { ...mapSites(map)[0]!, skipPoll: { mystery: true } }
    expect(resolveSiteSettings(map, mystery).revealMiles).toBe(0)
    const always = { ...mapSites(map)[0]!, revealMiles: "always" as const }
    expect(resolveSiteSettings(map, always).revealMiles).toBe(Number.POSITIVE_INFINITY)
  })

  it("reveals at the earlier of distance and poll at base speed", () => {
    // revealMiles 3 → mile 1; poll lead 1.5 min at 60 mph → mile 2.5
    expect(revealMileAtBaseSpeed(map, mapSites(map)[0]!)).toBe(1)
    const close = { ...mapSites(map)[0]!, revealMiles: 1 }
    expect(revealMileAtBaseSpeed(map, close)).toBe(2.5)
  })

  it("builds skip-poll questions", () => {
    expect(skipPollQuestion(mapSites(map)[2]!, 1.5, false)).toBe(
      "Farmers Market in 2 miles: pull off?",
    )
    expect(skipPollQuestion(mapSites(map)[2]!, 0.4, false)).toBe(
      "Farmers Market in 1 mile: pull off?",
    )
    expect(skipPollQuestion(mapSites(map)[2]!, 2, true)).toBe("Something's up ahead. Pull off?")
  })
})

describe("hash and presets", () => {
  it("hashes independently of key order", () => {
    expect(tripMapContentHash({ a: 1, b: [1, { c: 2, d: 3 }] })).toBe(
      tripMapContentHash({ b: [1, { d: 3, c: 2 }], a: 1 }),
    )
    expect(tripMapContentHash({ a: 1 })).not.toBe(tripMapContentHash({ a: 2 }))
  })

  it("instantiates presets", () => {
    const venuePreset = GENERIC_SITE_PRESETS.find((p) => p.id === "destination-venue")!
    const venue = siteFromPreset(venuePreset, "venue", 12)
    expect(venue).toMatchObject({
      id: "venue",
      mile: 12,
      role: "destination",
      presetId: "destination-venue",
    })
    const records = GENERIC_SITE_PRESETS.find((p) => p.id === "record-shop")!
    expect(records.site).toMatchObject({
      services: { physicalMedia: {} },
      shop: { buybackRate: 0.1 },
    })
  })
})

describe("parkPlan", () => {
  function plan(mutate?: (map: TripMapInput) => void, opts?: Parameters<typeof parkPlan>[1]) {
    const input = clone()
    mutate?.(input)
    const result = parseTripMap(input)
    if (!result.ok) throw new Error("bad map")
    return parkPlan(result.map, opts)
  }

  it("splits mandatory, expected (defaults), and every stop; never the destination", () => {
    // Sample: record store (skip default, 4 min), gas (reached low on fuel, so it
    // stops by default, 2 min), farmers market (stop default, 4 min), and
    // Hank's Garage (skip default, 4 min).
    expect(plan()).toEqual({ mandatoryMs: 0, expectedMs: 6 * 60_000, maxMs: 14 * 60_000 })
    expect(plan((m) => (mapSites(m)[0]!.mandatory = true))).toEqual({
      mandatoryMs: 4 * 60_000,
      expectedMs: 10 * 60_000,
      maxMs: 14 * 60_000,
    })
  })

  it("honors known decisions and a mile cutoff for a live trip", () => {
    expect(
      plan(undefined, { decisionFor: (site) => (site.id === "record-store" ? "stop" : "skip") }),
    ).toEqual({ mandatoryMs: 4 * 60_000, expectedMs: 4 * 60_000, maxMs: 4 * 60_000 })
    expect(plan(undefined, { afterMile: 4 }).maxMs).toBe(10 * 60_000)
  })
})

describe("fuel", () => {
  function parsed(mutate?: (map: TripMapInput) => void) {
    const input = clone()
    mutate?.(input)
    const result = parseTripMap(input)
    const { map } = result
    if (!map) throw new Error("bad map")
    return { ...result, map }
  }

  it("derives burn from tanks per trip and plans a fill where fuel runs low", () => {
    const { map } = parsed()
    // 1.8 tanks × 15 gal over 12 mi → 2.25 gal/mi; range 6.67 mi.
    expect(baseGallonsPerMile(map)).toBeCloseTo(2.25, 6)
    const plan = fuelPlan(map)
    expect(plan.lowAtMile).toBeCloseTo((15 - 2.25) / 2.25, 6)
    expect(plan.emptyAtMile).toBeNull()
    expect(plan.gasStops).toEqual([
      {
        siteId: "gas-n-go",
        mile: 6,
        gallonsOnArrival: expect.closeTo(1.5, 6),
        stops: true,
        gallons: expect.closeTo(13.5, 6),
        baseCost: 108,
      },
    ])
    expect(plan.points.at(-1)).toEqual({ mile: 12, gallons: expect.closeTo(1.5, 6) })
  })

  it("only defaults a gas site to stop when the van reaches it low", () => {
    const { map } = parsed()
    const gas = mapSites(map)[1]!
    expect(effectiveSkipDefault(map, gas, 1.5)).toBe("stop")
    expect(effectiveSkipDefault(map, gas, 9)).toBe("skip")
    expect(effectiveSkipDefault(map, mapSites(map)[0]!, 0)).toBe("skip")
  })

  it("warns about a gas desert, including a gas site the van skips by default", () => {
    const noGas = parsed((m) => void m.stops.splice(1, 1))
    expect(codes(noGas)).toContain("gas-desert")
    expect(noGas.ok).toBe(true)

    // 1.2 tanks: 40% left at the gas site, so nobody-votes drives past and runs dry at mile 10.
    const skipped = parsed((m) => (m.route.tanksPerTrip = 1.2))
    expect(fuelPlan(skipped.map).gasStops[0]?.stops).toBe(false)
    expect(fuelPlan(skipped.map).emptyAtMile).toBeCloseTo(10, 6)
    expect(codes(skipped)).toContain("gas-desert")
  })

  it("prices gas in whole coins scaled by costScale", () => {
    expect(gasCost(13.5, 8)).toBe(108)
    expect(gasCost(13.5, 8, 1.5)).toBe(162)
    expect(gasCost(0.01, 8)).toBe(1)
    expect(gasCost(0, 8)).toBe(0)
  })

  it("warns that gas at the destination is ignored", () => {
    const result = parsed((m) => (mapSites(m)[4]!.services = { gas: { pricePerGallon: 5 } }))
    expect(codes(result)).toContain("gas-at-destination")
  })
})

describe("van and incidents (Phase 3)", () => {
  function parsed(mutate?: (map: TripMapInput) => void) {
    const input = clone()
    mutate?.(input)
    return parseTripMap(input)
  }

  it("checks custom offers through validateShop and counts them as a shop", () => {
    const seen: unknown[] = []
    const result = parsed((m) => {
      mapSites(m)[0]!.shop = { offers: [{ definitionId: "road-trip:jetpack" }] }
    })
    expect(codes(result)).not.toContain("empty-shop")
    const blocked = parseTripMap(clone(), {
      validateShop: (req) => {
        seen.push(req)
        const bad = req.offers?.find((o) => o.definitionId === "road-trip:cb-radio")
        return bad ? { ok: false, errors: ['Unknown item "road-trip:cb-radio"'] } : { ok: true }
      },
    })
    expect(blocked.issues).toContainEqual(
      expect.objectContaining({
        code: "unknown-item",
        siteId: "hanks-garage",
        path: "stops.4.shop.offers",
      }),
    )
    expect(seen).toContainEqual({
      offers: [{ definitionId: "road-trip:fix-a-flat" }, { definitionId: "road-trip:aaa-card" }],
    })
    expect(codes(parsed((m) => (mapSites(m)[1]!.shop = {})))).toContain("empty-shop")
    expect(codes(parsed((m) => (mapSites(m)[0]!.shop = {})))).not.toContain("empty-shop")
  })

  it("requires offers to sample and warns when the count covers the pool", () => {
    const none = parsed((m) => {
      mapSites(m)[0]!.shop = { sample: { count: 3, weights: "rarity" } }
    })
    expect(none.ok).toBe(false)
    expect(codes(none)).toContain("sample-without-offers")

    const covered = parsed((m) => {
      mapSites(m).find((site) => site.id === "gas-n-go")!.shop!.sample = {
        count: 8,
        weights: "even",
      }
    })
    expect(covered.ok).toBe(true)
    expect(codes(covered)).toContain("sample-larger-than-pool")
  })

  it("caps an unsampled shelf at 12 and a pool at 40", () => {
    const offers = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ definitionId: `road-trip:item-${i}` }))
    const shelf = parsed((m) => {
      mapSites(m)[0]!.shop = { offers: offers(13) }
    })
    expect(shelf.ok).toBe(false)
    expect(shelf.issues.some((issue) => issue.message.includes("at most 12"))).toBe(true)

    const pool = parsed((m) => {
      mapSites(m)[0]!.shop = { offers: offers(13), sample: { count: 3, weights: "rarity" } }
    })
    expect(pool.ok).toBe(true)
    if (!pool.ok) return
    expect(mapSites(pool.map)[0]?.shop?.sample?.weights).toBe("rarity")
  })

  it("rejects malformed offer ids", () => {
    expect(
      parsed((m) => (mapSites(m)[0]!.shop = { offers: [{ definitionId: "fix-a-flat" }] })).ok,
    ).toBe(false)
  })

  it("lints events: duplicates, past the destination, no Mechanic ahead", () => {
    const result = parsed((m) =>
      setEvents(m, [
        eventFromPreset("traffic-jam", "a", 3),
        eventFromPreset("traffic-jam", "a", 5),
        eventFromPreset("traffic-jam", "concert", 5),
        eventFromPreset("blown-tire", "late", 12),
        eventFromPreset("engine-failure", "boom", 11),
      ]),
    )
    expect(codes(result).filter((code) => code === "duplicate-stop-id")).toHaveLength(2)
    expect(codes(result)).toEqual(expect.arrayContaining(["event-beyond-route", "no-mechanic"]))
    const covered = parsed((m) => setEvents(m, [eventFromPreset("engine-failure", "boom", 7)]))
    expect(codes(covered)).not.toContain("no-mechanic")
  })

  it("lints event shapes: fuel triggers, missing miles, beats, and departures nothing holds for", () => {
    const fuel = eventFromPreset("out-of-gas", "dry")
    const result = parsed((m) =>
      setEvents(m, [
        fuel,
        { ...fuel, id: "dry-2" },
        { ...fuel, id: "dry-3", mile: 3 },
        { kind: "event", id: "nowhere", name: "Nowhere", icon: "?" },
        {
          kind: "event",
          id: "sign",
          name: "Sign",
          icon: "🪧",
          mile: 2,
          beats: [
            { at: 0, narrative: "Too soon." },
            { at: "departure", narrative: "Never said." },
          ],
        },
      ]),
    )
    expect(codes(result)).toEqual(
      expect.arrayContaining([
        "multiple-fuel-events",
        "fuel-event-with-mile",
        "event-missing-mile",
        "beat-not-after-start",
        "departure-never-runs",
      ]),
    )
    const wait = { kind: "wait" as const, minutes: 1 }
    const noRefuel = parsed((m) =>
      setEvents(m, [{ ...fuel, beats: [{ at: "arrival", outcomes: [wait] }] }]),
    )
    expect(codes(noRefuel)).toContain("fuel-event-without-refuel")
    // A refuel counts wherever the event can reach it.
    const late = parsed((m) =>
      setEvents(m, [
        {
          ...fuel,
          beats: [
            {
              at: "arrival",
              outcomes: [
                {
                  kind: "challenge",
                  id: "push",
                  holdUntilMinutes: 1,
                  onExpire: { outcomes: [{ kind: "refuel" }] },
                },
              ],
            },
          ],
        },
      ]),
    )
    expect(late.ok).toBe(true)
  })

  it("keeps steps on events, before the event is over (ADR 0295)", () => {
    const wait = { kind: "wait" as const, minutes: 1 }
    const onSite = parsed((m) => {
      mapSites(m)[0]!.beats = [{ at: "arrival", outcomes: [wait] }]
    })
    expect(codes(onSite)).toContain("step-on-site")
    const late = parsed((m) => {
      mapEvents(m)[0]!.beats!.push({ at: "departure", outcomes: [wait] })
    })
    expect(codes(late)).toContain("step-on-departure")
  })

  it("warns about a Mechanic at the destination", () => {
    expect(codes(parsed((m) => (mapSites(m)[4]!.services = { mechanic: true })))).toContain(
      "mechanic-at-destination",
    )
  })

  it("ships Gas Station offers and a Mechanic preset", () => {
    const gas = GENERIC_SITE_PRESETS.find((p) => p.id === "gas-station")!
    expect(gas.site.shop?.offers?.map((o) => o.definitionId)).toEqual([
      "road-trip:fix-a-flat",
      "road-trip:aaa-card",
    ])
    const mechanic = GENERIC_SITE_PRESETS.find((p) => p.id === "mechanic")!
    expect(mechanic.site.services).toEqual({ mechanic: true })
    expect(mechanic.site.shop?.offers).toHaveLength(6)
  })
})

describe("site art (Phase 4)", () => {
  const CDN = "https://cdn.listeningroom.club/assets/maps/sites"

  it("accepts a GLB model and rejects other model files", () => {
    const input = clone()
    mapSites(input)[0]!.model = { url: `${CDN}/abc.glb` }
    expect(parseTripMap(input).ok).toBe(true)
    mapSites(input)[0]!.model = { url: `${CDN}/abc.gltf` }
    const result = parseTripMap(input)
    expect(result.ok).toBe(false)
    expect(result.issues[0]?.path).toBe("stops.0.model.url")
  })

  it("warns about art that isn't on the asset CDN", () => {
    const input = clone()
    mapSites(input)[0]!.imageUrl = "https://example.com/stand.webp"
    mapSites(input)[0]!.model = { url: `${CDN}/abc.glb` }
    mapSites(input)[1]!.model = { url: "https://example.com/stand.glb" }
    const result = parseTripMap(input)
    expect(result.ok).toBe(true)
    expect(result.issues.filter((i) => i.code === "non-cdn-asset").map((i) => i.path)).toEqual([
      "stops.0.imageUrl",
      "stops.1.model.url",
    ])
    expect(
      codes(parseTripMap(input, { assetBaseUrl: "https://example.com/" })).filter(
        (c) => c === "non-cdn-asset",
      ),
    ).toHaveLength(1)
  })

  it("accepts narrative sounds and rejects a bad url or map arrival trigger", () => {
    const sound = "https://cdn.listeningroom.club/assets/maps/sounds"
    const input = clone()
    mapSites(input)[0]!.narrativeSounds = [
      { trigger: "arrival", url: `${sound}/a.mp3` },
      { trigger: "departure", url: `${sound}/b.mp3` },
    ]
    input.narrativeSounds = [{ trigger: "departure", url: `${sound}/go.mp3` }]
    expect(parseTripMap(input).ok).toBe(true)

    mapSites(input)[0]!.narrativeSounds = [{ trigger: "arrival", url: "http://example.com/a.mp3" }]
    expect(parseTripMap(input).ok).toBe(false)

    const arrivalOnMap = clone()
    arrivalOnMap.narrativeSounds = [{ trigger: "arrival" as "departure", url: `${sound}/a.mp3` }]
    expect(parseTripMap(arrivalOnMap).ok).toBe(false)

    const tooMany = clone()
    mapSites(tooMany)[0]!.narrativeSounds = Array.from({ length: 9 }, (_, i) => ({
      trigger: "arrival" as const,
      url: `${sound}/${i}.mp3`,
    }))
    expect(parseTripMap(tooMany).ok).toBe(false)
  })

  it("warns about narrative sounds that aren't on the asset CDN", () => {
    const input = clone()
    mapSites(input)[0]!.narrativeSounds = [
      { trigger: "arrival", url: "https://example.com/chime.mp3" },
    ]
    input.narrativeSounds = [{ trigger: "departure", url: "https://example.com/go.mp3" }]
    const result = parseTripMap(input)
    expect(result.ok).toBe(true)
    expect(result.issues.filter((i) => i.code === "non-cdn-asset").map((i) => i.path)).toEqual([
      "narrativeSounds.0.url",
      "stops.0.narrativeSounds.0.url",
    ])
  })
})

describe("site spacing", () => {
  it("rejects sites closer than the minimum spacing", () => {
    const input = clone()
    mapSites(input)[1]!.mile = mapSites(input)[0]!.mile + 0.05
    const result = parseTripMap(input)
    expect(result.ok).toBe(false)
    expect(codes(result)).toContain("sites-overlap")
  })
})

describe("give-item physicalMedia (ADR 0246)", () => {
  it("accepts pick and library physicalMedia modes and rejects both or neither", () => {
    const pickInput = clone()
    mapSites(pickInput)[0]!.beats = [
      {
        at: "arrival",
        outcomes: [
          {
            kind: "give-item",
            to: "everyone",
            physicalMedia: {
              mode: "pick",
              pick: {
                source: "spotify",
                id: "alb-1",
                title: "Harvest",
                artist: "Neil Young",
                trackCount: 10,
              },
              condition: "good",
            },
          },
          {
            kind: "give-item",
            to: "everyone",
            physicalMedia: {
              mode: "library",
              library: { formats: ["LP", "CD"], genres: ["Country"] },
              distinct: true,
            },
          },
        ],
      },
    ]
    expect(parseTripMap(pickInput).ok).toBe(true)

    const bothInput = clone()
    mapSites(bothInput)[0]!.beats = [
      {
        at: "arrival",
        outcomes: [
          {
            kind: "give-item",
            to: "everyone",
            item: "road-trip:fix-a-flat",
            physicalMedia: { mode: "library", library: {} },
          },
        ],
      },
    ]
    expect(parseTripMap(bothInput).ok).toBe(false)

    const neitherInput = clone()
    mapSites(neitherInput)[0]!.beats = [
      {
        at: "arrival",
        outcomes: [{ kind: "give-item", to: "everyone" }],
      },
    ]
    expect(parseTripMap(neitherInput).ok).toBe(false)
  })
})

describe("give-coin outcomes (ADR 0255)", () => {
  it("accepts a valid amount and rejects 0 or over 100_000", () => {
    const valid = clone()
    mapSites(valid)[0]!.beats = [
      {
        at: "arrival",
        outcomes: [
          { kind: "give-coin", amount: 50, to: "everyone" },
          { kind: "give-coin", amount: 1, to: "random" },
        ],
      },
    ]
    const parsed = parseTripMap(valid)
    expect(parsed.ok).toBe(true)
    if (parsed.ok) {
      expect(mapSites(parsed.map)[0]!.beats![0]!.outcomes).toEqual([
        { kind: "give-coin", amount: 50, to: "everyone" },
        { kind: "give-coin", amount: 1, to: "random" },
      ])
    }

    const zero = clone()
    mapSites(zero)[0]!.beats = [
      { at: "arrival", outcomes: [{ kind: "give-coin", amount: 0, to: "everyone" }] },
    ]
    expect(parseTripMap(zero).ok).toBe(false)

    const tooMuch = clone()
    mapSites(tooMuch)[0]!.beats = [
      { at: "arrival", outcomes: [{ kind: "give-coin", amount: 100_001, to: "everyone" }] },
    ]
    expect(parseTripMap(tooMuch).ok).toBe(false)
  })
})

describe("adjust-price outcomes (ADR 0262)", () => {
  it("accepts cuts, markups, and free, and rejects 0 or out of range", () => {
    const valid = clone()
    mapSites(valid)[0]!.beats = [
      {
        at: "arrival",
        outcomes: [
          { kind: "adjust-price", percent: -25 },
          { kind: "adjust-price", percent: 50 },
          { kind: "adjust-price", percent: -100 },
        ],
      },
    ]
    const parsed = parseTripMap(valid)
    expect(parsed.ok).toBe(true)
    if (parsed.ok) {
      expect(mapSites(parsed.map)[0]!.beats![0]!.outcomes).toEqual([
        { kind: "adjust-price", percent: -25 },
        { kind: "adjust-price", percent: 50 },
        { kind: "adjust-price", percent: -100 },
      ])
    }

    for (const percent of [0, -101, 301]) {
      const bad = clone()
      mapSites(bad)[0]!.beats = [{ at: "arrival", outcomes: [{ kind: "adjust-price", percent }] }]
      expect(parseTripMap(bad).ok).toBe(false)
    }
  })
})

describe("apply-effect outcomes (ADR 0247)", () => {
  it("accepts interface-blur with default or explicit stacks and rejects out-of-range values", () => {
    const valid = clone()
    mapSites(valid)[0]!.beats = [
      {
        at: "arrival",
        outcomes: [
          { kind: "apply-effect", effect: "interface-blur", minutes: 2, to: "everyone" },
          { kind: "apply-effect", effect: "interface-blur", minutes: 0.5, stacks: 7, to: "random" },
        ],
      },
    ]
    const parsed = parseTripMap(valid)
    expect(parsed.ok).toBe(true)
    if (parsed.ok) {
      const outcomes = mapSites(parsed.map)[0]!.beats![0]!.outcomes!
      expect(outcomes[0]).toMatchObject({
        kind: "apply-effect",
        effect: "interface-blur",
        minutes: 2,
        to: "everyone",
      })
      expect(userEffectStacks(outcomes[0] as { effect: "interface-blur"; stacks?: number })).toBe(3)
      expect(outcomes[1]).toMatchObject({
        kind: "apply-effect",
        effect: "interface-blur",
        minutes: 0.5,
        stacks: 7,
        to: "random",
      })
    }

    const tooManyStacks = clone()
    mapSites(tooManyStacks)[0]!.beats = [
      {
        at: "arrival",
        outcomes: [
          { kind: "apply-effect", effect: "interface-blur", minutes: 2, stacks: 8, to: "everyone" },
        ],
      },
    ]
    expect(parseTripMap(tooManyStacks).ok).toBe(false)

    const zeroMinutes = clone()
    mapSites(zeroMinutes)[0]!.beats = [
      {
        at: "arrival",
        outcomes: [
          { kind: "apply-effect", effect: "interface-blur", minutes: 0, stacks: 3, to: "everyone" },
        ],
      },
    ]
    expect(parseTripMap(zeroMinutes).ok).toBe(false)

    const unknownEffect = clone()
    mapSites(unknownEffect)[0]!.beats = [
      {
        at: "arrival",
        outcomes: [
          { kind: "apply-effect", effect: "not-a-thing" as "text-grow", minutes: 2, stacks: 3, to: "everyone" },
        ],
      },
    ]
    expect(parseTripMap(unknownEffect).ok).toBe(false)
  })

  it("accepts every item interface and text effect, capped per effect (ADR 0249)", () => {
    const all = clone()
    const outcomes = USER_EFFECT_KINDS.map((effect) => ({
      kind: "apply-effect" as const,
      effect,
      minutes: 1,
      stacks: USER_EFFECT_CATALOG[effect].maxStacks,
      to: "everyone" as const,
    }))
    mapSites(all)[0]!.beats = [0, 8, 16].map((start) => ({
      at: "arrival" as const,
      outcomes: outcomes.slice(start, start + 8),
    }))
    expect(parseTripMap(all).ok).toBe(true)

    const darkTwice = clone()
    mapSites(darkTwice)[0]!.beats = [
      {
        at: "arrival",
        outcomes: [
          { kind: "apply-effect", effect: "interface-dark", minutes: 1, stacks: 2, to: "everyone" },
        ],
      },
    ]
    expect(parseTripMap(darkTwice).ok).toBe(false)

    expect(userEffectStacks({ effect: "text-scramble" })).toBe(1)
    expect(userEffectStacks({ effect: "text-grow", stacks: 9 })).toBe(4)
    for (const effect of USER_EFFECT_KINDS) {
      const info = USER_EFFECT_CATALOG[effect]
      expect(info.defaultStacks).toBeLessThanOrEqual(info.maxStacks)
      expect(info.maxStacks).toBeLessThanOrEqual(USER_EFFECT_MAX_STACKS)
    }
  })
})

describe("story-beat poll outcomes (ADR 0252)", () => {
  const poll = {
    kind: "poll" as const,
    id: "rookie-work",
    question: "Let the rookie try?",
    options: [
      { id: "yes", label: "Yes" },
      { id: "no", label: "No" },
    ],
    default: "no",
    minutes: 1,
  }

  it("accepts a poll outcome and rejects a bad default, short option list, and minutes above 10", () => {
    const valid = clone()
    mapSites(valid)[0]!.beats = [{ at: "arrival", outcomes: [poll] }]
    expect(parseTripMap(valid).ok).toBe(true)

    const badDefault = clone()
    mapSites(badDefault)[0]!.beats = [{ at: "arrival", outcomes: [{ ...poll, default: "maybe" }] }]
    expect(parseTripMap(badDefault).ok).toBe(false)

    const oneOption = clone()
    mapSites(oneOption)[0]!.beats = [
      {
        at: "arrival",
        outcomes: [{ ...poll, options: [{ id: "yes", label: "Yes" }], default: "yes" }],
      },
    ]
    expect(parseTripMap(oneOption).ok).toBe(false)

    const tooLong = clone()
    mapSites(tooLong)[0]!.beats = [{ at: "arrival", outcomes: [{ ...poll, minutes: 11 }] }]
    expect(parseTripMap(tooLong).ok).toBe(false)
  })

  it("lints unknown, same-moment, and duplicate story polls", () => {
    const unknown = clone()
    mapSites(unknown)[0]!.beats = [
      { at: "arrival", outcomes: [poll] },
      { at: 2, when: { chose: "missing", option: "yes" }, narrative: "Nope." },
    ]
    expect(codes(parseTripMap(unknown))).toContain("unknown-poll")

    const badOption = clone()
    mapSites(badOption)[0]!.beats = [
      { at: "arrival", outcomes: [poll] },
      { at: 2, when: { chose: "rookie-work", option: "maybe" }, narrative: "Nope." },
    ]
    expect(codes(parseTripMap(badOption))).toContain("unknown-poll-option")

    const sameMoment = clone()
    mapSites(sameMoment)[0]!.beats = [
      { at: 1, outcomes: [poll] },
      { at: 1, when: { chose: "rookie-work", option: "yes" }, narrative: "Too soon." },
    ]
    expect(codes(parseTripMap(sameMoment))).toContain("poll-not-earlier")

    const duplicate = clone()
    mapSites(duplicate)[0]!.beats = [
      { at: "arrival", outcomes: [poll] },
      { at: 1, outcomes: [poll] },
    ]
    expect(codes(parseTripMap(duplicate))).toContain("duplicate-poll-id")

    const ok = clone()
    mapSites(ok)[0]!.beats = [
      { at: "arrival", outcomes: [poll] },
      { at: 2, when: { chose: "rookie-work", option: "yes" }, narrative: "The mishap." },
    ]
    expect(codes(parseTripMap(ok)).filter((code) => code.includes("poll"))).toEqual([])
  })
})

describe("depart outcomes (ADR 0253)", () => {
  it("accepts leave-now on an elapsed site beat", () => {
    const input = clone()
    mapSites(input)[0]!.beats = [
      { at: 1, outcomes: [{ kind: "depart" }] },
      { at: "departure", narrative: "Back on the road." },
    ]
    expect(parseTripMap(input).ok).toBe(true)
  })

  it("accepts leave-now on a stop that also pumps gas", () => {
    const gas = clone()
    mapSites(gas)[0]!.services = { gas: { pricePerGallon: 4 } }
    mapSites(gas)[0]!.beats = [{ at: 1, outcomes: [{ kind: "depart" }] }]
    expect(parseTripMap(gas).ok).toBe(true)
  })

  it("rejects leave-now on a departure beat, and allows it on an event", () => {
    const onDeparture = clone()
    mapSites(onDeparture)[0]!.beats = [{ at: "departure", outcomes: [{ kind: "depart" }] }]
    expect(codes(parseTripMap(onDeparture))).toContain("depart-on-departure")

    const event = clone()
    mapEvents(event)[0]!.beats = [{ at: 1, outcomes: [{ kind: "depart" }] }]
    expect(parseTripMap(event).ok).toBe(true)
  })
})

describe("adjust-price lint (ADR 0262)", () => {
  it("accepts adjust-price on an arrival beat at a shop", () => {
    const input = clone()
    mapSites(input)[0]!.beats = [
      { at: "arrival", outcomes: [{ kind: "adjust-price", percent: -25 }] },
    ]
    expect(codes(parseTripMap(input)).filter((code) => code.startsWith("adjust-price"))).toEqual([])
  })

  it("rejects adjust-price on a site departure beat and on a site with no shop", () => {
    const onDeparture = clone()
    mapSites(onDeparture)[0]!.beats = [
      { at: "departure", outcomes: [{ kind: "adjust-price", percent: -25 }] },
    ]
    expect(codes(parseTripMap(onDeparture))).toContain("adjust-price-on-departure")

    const noShop = clone()
    delete mapSites(noShop)[0]!.shop
    delete mapSites(noShop)[0]!.services
    mapSites(noShop)[0]!.beats = [
      { at: "arrival", outcomes: [{ kind: "adjust-price", percent: -25 }] },
    ]
    expect(codes(parseTripMap(noShop))).toContain("adjust-price-without-shop")
  })

  it("allows adjust-price on an event beat", () => {
    const event = clone()
    mapEvents(event)[0]!.beats = [{ at: 1, outcomes: [{ kind: "adjust-price", percent: 50 }] }]
    expect(codes(parseTripMap(event)).filter((code) => code.startsWith("adjust-price"))).toEqual([])
  })
})

describe("install-part and remove-part outcomes (ADR 0260)", () => {
  it("accepts a van part id and optional by, and rejects a missing part", () => {
    const valid = clone()
    mapSites(valid)[0]!.beats = [
      {
        at: "arrival",
        outcomes: [
          { kind: "install-part", part: "road-trip:road-grip-tires", by: "Mike" },
          { kind: "remove-part", part: "road-trip:road-grip-tires" },
        ],
      },
    ]
    expect(parseTripMap(valid).ok).toBe(true)

    const missingPart = clone()
    mapSites(missingPart)[0]!.beats = [
      {
        at: "arrival",
        outcomes: [{ kind: "install-part" } as never],
      },
    ]
    expect(parseTripMap(missingPart).ok).toBe(false)

    const shortId = clone()
    mapSites(shortId)[0]!.beats = [
      {
        at: "arrival",
        outcomes: [{ kind: "install-part", part: "road-grip-tires" }],
      },
    ]
    expect(parseTripMap(shortId).ok).toBe(false)
  })
})

describe("van-effect outcomes (ADR 0251)", () => {
  it("accepts each effect and rejects factor 1, a loan with no part, and minutes above 60", () => {
    const valid = clone()
    mapSites(valid)[0]!.beats = [
      {
        at: "arrival",
        outcomes: [
          { kind: "van-effect", effect: "speed", factor: 1.5, minutes: 5, label: "Tailwind" },
          { kind: "van-effect", effect: "economy", factor: 0.75, minutes: 10 },
          {
            kind: "van-effect",
            effect: "loan-part",
            part: "road-trip:road-grip-tires",
            minutes: 15,
          },
          { kind: "van-effect", effect: "waive-fee", minutes: 20 },
        ],
      },
    ]
    expect(parseTripMap(valid).ok).toBe(true)

    const factorOne = clone()
    mapSites(factorOne)[0]!.beats = [
      {
        at: "arrival",
        outcomes: [{ kind: "van-effect", effect: "speed", factor: 1, minutes: 5 }],
      },
    ]
    expect(parseTripMap(factorOne).ok).toBe(false)

    const noPart = clone()
    mapSites(noPart)[0]!.beats = [
      { at: "arrival", outcomes: [{ kind: "van-effect", effect: "loan-part", minutes: 5 }] },
    ]
    expect(parseTripMap(noPart).ok).toBe(false)

    const notAPart = clone()
    mapSites(notAPart)[0]!.beats = [
      {
        at: "arrival",
        outcomes: [
          { kind: "van-effect", effect: "loan-part", part: "road-trip:cb-radio", minutes: 5 },
        ],
      },
    ]
    expect(codes(parseTripMap(notAPart))).toContain("unknown-part")

    const tooLong = clone()
    mapSites(tooLong)[0]!.beats = [
      {
        at: "arrival",
        outcomes: [{ kind: "van-effect", effect: "waive-fee", minutes: 61 }],
      },
    ]
    expect(parseTripMap(tooLong).ok).toBe(false)

    const speedWithoutFactor = clone()
    mapSites(speedWithoutFactor)[0]!.beats = [
      {
        at: "arrival",
        outcomes: [{ kind: "van-effect", effect: "speed", minutes: 5 }],
      },
    ]
    expect(parseTripMap(speedWithoutFactor).ok).toBe(false)
  })
})

describe("challenge and enqueue outcomes (ADR 0274)", () => {
  const challenge = {
    kind: "challenge" as const,
    id: "troll-song",
    prompt: "Name the song.",
    resolutions: [{ kind: "answer" as const, acceptedAnswers: ["Space Oddity"] }],
    expectedMinutes: 8,
    onSolve: {
      narrative: "The troll steps aside.",
      outcomes: [
        {
          kind: "enqueue" as const,
          at: "next" as const,
          track: {
            source: "spotify",
            id: "abc",
            title: "Space Oddity",
            artist: "David Bowie",
          },
        },
      ],
    },
  }

  it("accepts a site challenge with an answer resolution and enqueue onSolve", () => {
    const input = clone()
    mapSites(input)[0]!.beats = [
      { at: "arrival", outcomes: [challenge] },
      { at: 2, when: { solved: "troll-song" }, narrative: "He hums it again." },
    ]
    const parsed = parseTripMap(input)
    expect(parsed.ok).toBe(true)
    expect(
      codes(parsed).filter((code) => code.startsWith("challenge") || code.startsWith("enqueue")),
    ).toEqual(["enqueue-next"])
  })

  it("lints every challenge rule", () => {
    const departure = clone()
    mapSites(departure)[0]!.beats = [{ at: "departure", outcomes: [challenge] }]
    expect(codes(parseTripMap(departure))).toContain("challenge-on-departure")

    const noResolutions = clone()
    mapSites(noResolutions)[0]!.beats = [
      { at: "arrival", outcomes: [{ ...challenge, resolutions: [] }] },
    ]
    expect(codes(parseTripMap(noResolutions))).toContain("challenge-unsolvable")

    const noAnswers = clone()
    mapSites(noAnswers)[0]!.beats = [
      {
        at: "arrival",
        outcomes: [{ ...challenge, resolutions: [{ kind: "answer", acceptedAnswers: [] }] }],
      },
    ]
    expect(parseTripMap(noAnswers).ok).toBe(false)
    expect(codes(parseTripMap(noAnswers))).toContain("answer-without-accepted-answers")

    const dupId = clone()
    mapSites(dupId)[0]!.beats = [
      { at: "arrival", outcomes: [challenge] },
      { at: 2, outcomes: [challenge] },
    ]
    expect(codes(parseTripMap(dupId))).toContain("duplicate-challenge-id")

    const dupVia = clone()
    mapSites(dupVia)[0]!.beats = [
      {
        at: "arrival",
        outcomes: [
          {
            ...challenge,
            resolutions: [
              { kind: "answer", acceptedAnswers: ["A"] },
              { kind: "answer", acceptedAnswers: ["B"] },
            ],
          },
        ],
      },
    ]
    expect(codes(parseTripMap(dupVia))).toContain("duplicate-resolution-via")

    const unknownVia = clone()
    mapSites(unknownVia)[0]!.beats = [
      { at: "arrival", outcomes: [challenge] },
      { at: 2, when: { solved: "troll-song", via: "nope" }, narrative: "Nope." },
    ]
    expect(codes(parseTripMap(unknownVia))).toContain("condition-unknown-via")

    const nested = clone()
    mapSites(nested)[0]!.beats = [
      {
        at: "arrival",
        outcomes: [{ ...challenge, onSolve: { outcomes: [challenge] } }],
      },
    ]
    expect(codes(parseTripMap(nested))).toContain("nested-challenge")

    const unread = clone()
    mapSites(unread)[0]!.beats = [
      { at: "arrival", outcomes: [{ ...challenge, onSolve: undefined }] },
    ]
    expect(codes(parseTripMap(unread))).toContain("challenge-unread")
  })

  describe("on events (ADR 0295)", () => {
    const event = (edit: Record<string, unknown>) => {
      const input = clone()
      mapEvents(input)[0]!.beats = [
        { at: "arrival", outcomes: [{ ...challenge, ...edit } as typeof challenge] },
        { at: 2, when: { not: { solved: "troll-song" } }, narrative: "He taps the window." },
      ]
      return parseTripMap(input)
    }

    it("accepts a challenge that stops the van, and one that slows it", () => {
      expect(event({}).ok).toBe(true)
      expect(event({ pace: 0.4 }).ok).toBe(true)
      expect(event({ pace: 1 }).ok).toBe(false)
    })

    it("needs something that can end it: an answer, gear that solves, or a time limit", () => {
      const none = { resolutions: undefined }
      expect(codes(event(none))).toContain("challenge-unsolvable")
      expect(codes(event({ ...none, pace: 0.5, gear: ["obnoxious-horn"] }))).toContain(
        "challenge-unsolvable",
      )
      expect(event({ ...none, gear: ["fix-a-flat"] }).ok).toBe(true)
      expect(event({ ...none, gear: ["road-grip-tires"] }).ok).toBe(true)
      expect(event({ ...none, holdUntilMinutes: 2 }).ok).toBe(true)
    })

    it("flags unknown gear, gear with nothing to ease, and an expiry with no limit", () => {
      expect(codes(event({ gear: ["jetpack"] }))).toContain("unknown-gear")
      expect(codes(event({ gear: ["basics-of-automobile-mechanics"] }))).toContain("unknown-gear")
      expect(codes(event({ gear: ["obnoxious-horn"] }))).toContain("gear-does-nothing")
      expect(codes(event({ onExpire: { narrative: "Too late." } }))).toContain(
        "expire-without-limit",
      )
    })

    it("only slows the van on the road", () => {
      const input = clone()
      mapSites(input)[0]!.beats = [{ at: "arrival", outcomes: [{ ...challenge, pace: 0.5 }] }]
      expect(codes(parseTripMap(input))).toContain("pace-on-site")
    })
  })

  it("accepts two answer resolutions with different ids", () => {
    const input = clone()
    mapSites(input)[0]!.beats = [
      {
        at: "arrival",
        outcomes: [
          {
            ...challenge,
            resolutions: [
              { kind: "answer", id: "title", acceptedAnswers: ["Space Oddity"] },
              { kind: "answer", id: "artist", acceptedAnswers: ["Bowie"] },
            ],
          },
        ],
      },
      { at: 2, when: { solved: "troll-song", via: "title" }, narrative: "Title." },
    ]
    expect(parseTripMap(input).ok).toBe(true)
  })

  it("rejects enqueue without a track and warns on next", () => {
    const missing = clone()
    mapSites(missing)[0]!.beats = [
      {
        at: "arrival",
        outcomes: [
          { kind: "enqueue", at: "last", track: { source: "", id: "", title: "", artist: "" } },
        ],
      },
    ]
    expect(parseTripMap(missing).ok).toBe(false)

    const next = clone()
    mapSites(next)[0]!.beats = [
      {
        at: "arrival",
        outcomes: [
          {
            kind: "enqueue",
            at: "next",
            track: { source: "spotify", id: "abc", title: "Space Oddity", artist: "David Bowie" },
          },
        ],
      },
    ]
    expect(codes(parseTripMap(next))).toContain("enqueue-next")
  })

  it("stretches parkPlan to expectedMinutes", () => {
    const input = clone()
    mapSites(input)[0]!.parkMinutes = 4
    mapSites(input)[0]!.beats = [{ at: "arrival", outcomes: [challenge] }]
    const parsed = parseTripMap(input)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    const before = parkPlan(parseTripMap(clone()).map!)
    const after = parkPlan(parsed.map)
    expect(after.maxMs).toBeGreaterThan(before.maxMs)
  })
})
