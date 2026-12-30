import { ITEM_CATALOG } from "@repo/plugin-item-shops"
import {
  mapSites,
  mapEvents,
  GENERIC_SITE_PRESETS,
  isDestination,
  parseTripMap,
  roadTripItemId,
  SAMPLE_BRANCH_MAP,
  SAMPLE_TRIP_MAP,
  tripMapSchema,
  VAN_CONSUMABLES,
  VAN_PARTS,
  type TripMapInput,
} from "@repo/road-trip-map"
import { ITEM_SHOPS_PLUGIN_NAME } from "@repo/types"
import { describe, expect, it } from "vitest"
import { sampleComposableOffers } from "@repo/game-logic"
import {
  addBlankSite,
  addEventFromStarter,
  addSiteFromPreset,
  estimateEvent,
  EVENT_STARTER_BUTTONS,
  hasFuelEvent,
  mapJson,
  moveEvent,
  OFFER_CATALOG,
  parseDraft,
  previewOfferSample,
  readDraft,
  eventArrivalEstimates,
  siteArrivalEstimates,
  removeEvent,
  siteSlugFromName,
  updateEvent,
  validateCatalogShop,
} from "./tripMapDraft"

describe("OFFER_CATALOG", () => {
  it("includes every Item Shops catalog entry and every van item", () => {
    const ids = new Set(OFFER_CATALOG.map((option) => option.definitionId))
    expect(ids.size).toBe(OFFER_CATALOG.length)
    for (const entry of ITEM_CATALOG) {
      const definitionId = `${ITEM_SHOPS_PLUGIN_NAME}:${entry.definition.shortId}`
      const option = OFFER_CATALOG.find((item) => item.definitionId === definitionId)
      expect(option).toMatchObject({
        name: entry.definition.name,
        plugin: "item-shops",
        coinValue: entry.definition.coinValue ?? 0,
        rarity: entry.definition.rarity ?? "common",
      })
      if (entry.availableInRoomTypes) {
        expect(option?.roomTypes).toEqual([...entry.availableInRoomTypes])
      } else {
        expect(option?.roomTypes).toBeUndefined()
      }
    }
    for (const item of [...VAN_PARTS, ...VAN_CONSUMABLES]) {
      expect(
        OFFER_CATALOG.find((option) => option.definitionId === roadTripItemId(item.shortId)),
      ).toMatchObject({
        name: item.name,
        icon: item.emoji,
        coinValue: item.coinValue,
        plugin: "road-trip",
      })
    }
  })

  it("notes shop effects that do not follow an item into a composed shop", () => {
    expect(
      OFFER_CATALOG.find((option) => option.definitionId === "item-shops:fuzz-pedal")
        ?.outsideShopNote,
    ).toBe("behaves differently outside Sweetwater")
    expect(
      OFFER_CATALOG.find((option) => option.definitionId === "item-shops:warm-beer")
        ?.outsideShopNote,
    ).toBe("behaves differently outside Green Room")
    expect(
      OFFER_CATALOG.find((option) => option.definitionId === "item-shops:carrots")?.outsideShopNote,
    ).toBeUndefined()
  })
})

describe("validateCatalogShop", () => {
  it("accepts a listed id and rejects an unknown one", () => {
    const listed = OFFER_CATALOG.find((option) => option.definitionId === "item-shops:fuzz-pedal")
    expect(listed).toBeDefined()
    expect(validateCatalogShop({ offers: [{ definitionId: listed!.definitionId }] })).toEqual({
      ok: true,
    })
    expect(validateCatalogShop({ offers: [{ definitionId: "road-trip:jetpack" }] })).toEqual({
      ok: false,
      errors: ['Unknown item "road-trip:jetpack"'],
    })
  })

  it("warns only when the chosen room type doesn't sell the offer", () => {
    expect(validateCatalogShop({ offers: [{ definitionId: "item-shops:beat-detector" }] })).toEqual(
      {
        ok: true,
      },
    )
    expect(
      validateCatalogShop({ offers: [{ definitionId: "item-shops:beat-detector" }] }, "jukebox"),
    ).toEqual({
      ok: true,
      warnings: ["Beat Detector isn't sold in a jukebox room (radio only); the van still stops"],
    })
    expect(
      validateCatalogShop({ offers: [{ definitionId: "item-shops:burner-phone" }] }, "live"),
    ).toEqual({ ok: true })
  })

  it("surfaces that warning from parseDraft for the chosen room", () => {
    const draft = structuredClone(SAMPLE_TRIP_MAP)
    mapSites(draft)[0]!.shop = { offers: [{ definitionId: "item-shops:beat-detector" }] }
    expect(
      parseDraft(draft, Date.now()).issues.some((issue) => issue.code === "shop-availability"),
    ).toBe(false)
    const result = parseDraft(draft, Date.now(), "jukebox")
    expect(result.ok).toBe(true)
    expect(result.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          severity: "warning",
          code: "shop-availability",
          message: expect.stringContaining(
            "Beat Detector isn't sold in a jukebox room (radio only); the van still stops",
          ),
        }),
      ]),
    )
  })
})

describe("addBlankSite", () => {
  it("adds a site with the typed name and slug and no preset", () => {
    const result = addBlankSite(SAMPLE_TRIP_MAP, { name: "Roadside Diner", slug: "roadside-diner" })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const site = mapSites(result.draft).find((item) => item.id === "roadside-diner")
    expect(site).toMatchObject({ name: "Roadside Diner", icon: "📍" })
    expect(site?.presetId).toBeUndefined()
    expect(site?.mile).toBeGreaterThan(0)
  })

  it("rejects a bad slug and a slug already on the map", () => {
    expect(addBlankSite(SAMPLE_TRIP_MAP, { name: "Diner", slug: "Roadside Diner" }).ok).toBe(false)
    expect(addBlankSite(SAMPLE_TRIP_MAP, { name: "Again", slug: "gas-n-go" }).ok).toBe(false)
    expect(siteSlugFromName("Roadside Diner!")).toBe("roadside-diner")
  })
})

describe("inserting into a layer", () => {
  const placement = { mile: 3, layer: "secret-stops" }

  it("puts blank and preset sites and events in the placement's layer", () => {
    const blank = addBlankSite(
      SAMPLE_TRIP_MAP,
      { name: "Hidden Diner", slug: "hidden-diner" },
      placement,
    )
    expect(blank.ok && mapSites(blank.draft).find((s) => s.id === "hidden-diner")).toMatchObject({
      mile: 3,
      layer: "secret-stops",
    })
    const preset = GENERIC_SITE_PRESETS.find((p) => !isDestination(p.site))!
    const fromPreset = addSiteFromPreset(SAMPLE_TRIP_MAP, preset, placement)
    expect(mapSites(fromPreset.draft).find((s) => s.id === fromPreset.siteId)?.layer).toBe(
      "secret-stops",
    )

    const blankEvent = addEventFromStarter(SAMPLE_TRIP_MAP, "story", placement)
    expect(mapEvents(blankEvent.draft).find((e) => e.id === blankEvent.eventId)?.layer).toBe(
      "secret-stops",
    )
    const presetEvent = addEventFromStarter(SAMPLE_TRIP_MAP, "traffic-jam", placement)
    expect(mapEvents(presetEvent.draft).find((e) => e.id === presetEvent.eventId)?.layer).toBe(
      "secret-stops",
    )
  })

  it("leaves destinations and fuel events out of layers, and omits layer when none is given", () => {
    const dest = GENERIC_SITE_PRESETS.find((p) => isDestination(p.site))!
    const destResult = addSiteFromPreset(SAMPLE_TRIP_MAP, dest, placement)
    expect(
      mapSites(destResult.draft).find((s) => s.id === destResult.siteId)?.layer,
    ).toBeUndefined()
    const fuel = addEventFromStarter(SAMPLE_TRIP_MAP, "out-of-gas", placement)
    expect(mapEvents(fuel.draft).find((e) => e.id === fuel.eventId)?.layer).toBeUndefined()
    const plain = addEventFromStarter(SAMPLE_TRIP_MAP, "story", { mile: 3 })
    expect(mapEvents(plain.draft).find((e) => e.id === plain.eventId)).not.toHaveProperty("layer")
  })
})

describe("previewOfferSample", () => {
  /** Deterministic sequence so the preview and the runtime see the same draws. */
  function seq(values: number[]) {
    let i = 0
    return () => values[i++ % values.length]!
  }

  const pool = OFFER_CATALOG.slice(0, 6).map((o) => ({ definitionId: o.definitionId }))

  it("shows the whole pool, in shelf order, when the count covers it", () => {
    expect(previewOfferSample(pool, { count: 8 }, seq([0.5]))).toEqual(
      OFFER_CATALOG.slice(0, 6).map((o) => o.name),
    )
  })

  it("draws count distinct picks, exactly as a live stop would", () => {
    const draws = [0.9, 0.1, 0.5, 0.3]
    const picked = previewOfferSample(pool, { count: 3 }, seq(draws))
    expect(picked).toHaveLength(3)
    expect(new Set(picked).size).toBe(3)
    const runtime = sampleComposableOffers(
      OFFER_CATALOG.slice(0, 6).map((o) => ({
        ...o,
        shortId: o.definitionId.slice(o.definitionId.indexOf(":") + 1),
      })),
      { count: 3 },
      seq(draws),
    ).map((o) => o.name)
    expect(picked).toEqual(runtime)
  })

  it("skips unknown ids and collapses duplicates", () => {
    const first = OFFER_CATALOG[0]!
    const offers = [
      { definitionId: first.definitionId },
      { definitionId: first.definitionId },
      { definitionId: "item-shops:does-not-exist" },
    ]
    expect(previewOfferSample(offers, { count: 2 }, seq([0.5]))).toEqual([first.name])
  })
})

describe("trip events", () => {
  const base = (): TripMapInput => {
    const sample = structuredClone(SAMPLE_TRIP_MAP)
    return { ...sample, stops: [...mapSites(sample)] }
  }

  it("stamps every starter and round-trips through Copy JSON", () => {
    let draft = base()
    for (const preset of EVENT_STARTER_BUTTONS) draft = addEventFromStarter(draft, preset.id).draft
    expect(mapEvents(draft).map((e) => e.id)).toEqual([
      "traffic-jam",
      "blown-tire",
      "engine-failure",
      "out-of-gas",
      "pulled-over",
      "story",
    ])
    expect(mapEvents(draft).find((e) => e.id === "out-of-gas")?.mile).toBeUndefined()
    expect(mapEvents(draft).find((e) => e.id === "traffic-jam")?.mile).toBe(6)
    expect(hasFuelEvent(draft)).toBe(true)

    draft = updateEvent(draft, "traffic-jam", {
      icon: "🐄",
      parkMinutes: 2,
      beats: [{ at: 2, narrative: "A cow stares at the van." }],
    })
    draft = moveEvent(draft, "traffic-jam", 3.04)
    const parsed = parseTripMap(JSON.parse(mapJson(draft)))
    expect(parsed.ok).toBe(true)
    expect(parsed.map && mapEvents(parsed.map).find((e) => e.id === "traffic-jam")).toMatchObject({
      icon: "🐄",
      mile: 3,
      parkMinutes: 2,
      beats: [{ at: 2, narrative: "A cow stares at the van." }],
    })
  })

  it("adds a story-only event that lints clean", () => {
    const first = addEventFromStarter(base(), "story")
    const second = addEventFromStarter(first.draft, "story")
    expect([first.eventId, second.eventId]).toEqual(["story", "story-2"])
    const parsed = parseTripMap(JSON.parse(mapJson(second.draft)))
    expect(parsed.issues.filter((i) => i.severity === "error")).toEqual([])
    expect(parsed.map && mapEvents(parsed.map)[0]).toMatchObject({
      name: "Something on the road",
      mile: 6,
    })
  })

  it("gives a second stamp of the same preset its own id", () => {
    const once = addEventFromStarter(base(), "blown-tire")
    const twice = addEventFromStarter(once.draft, "blown-tire")
    expect(twice.eventId).toBe("blown-tire-2")
    expect(mapEvents(removeEvent(twice.draft, "blown-tire-2")).map((e) => e.id)).toEqual([
      "blown-tire",
    ])
    expect(mapEvents(removeEvent(once.draft, "blown-tire"))).toEqual([])
  })

  it("clears a field patched to undefined", () => {
    const { draft } = addEventFromStarter(base(), "traffic-jam")
    expect(
      mapEvents(updateEvent(draft, "traffic-jam", { beats: undefined }))[0],
    ).not.toHaveProperty("beats")
  })

  it("prices an engine failure as a tow before the Mechanic and the shoulder after it", () => {
    let draft = addEventFromStarter(base(), "engine-failure").draft
    const purposes = (mile: number) => {
      const map = tripMapSchema.parse(moveEvent(draft, "engine-failure", mile))
      return estimateEvent(map, "engine-failure", 1)?.lines.map((l) => l.purpose)
    }
    expect(purposes(2)).toEqual(["tow", "repair"])
    expect(purposes(11)).toEqual(["repair"])
    draft = updateEvent(draft, "engine-failure", {
      beats: [{ at: "arrival", outcomes: [{ kind: "tow", towCost: 0, repairCost: 0 }] }],
    })
    expect(estimateEvent(tripMapSchema.parse(draft), "engine-failure", 1)?.total).toBe(0)
  })

  it("estimates each site's arrival from the drive and poll-default stops before it", () => {
    const map = tripMapSchema.parse(SAMPLE_TRIP_MAP)
    const depart = Date.parse("2026-10-26T13:00:00.000Z")
    const eta = siteArrivalEstimates(map, depart)
    const minutes = (id: string) => (eta.get(id)! - depart) / 60_000
    // One mile a minute. The record shop is skipped, gas stops for 2, the market stops for 4.
    expect(minutes("record-store")).toBe(4)
    expect(minutes("gas-n-go")).toBe(6)
    expect(minutes("farmers-market")).toBe(10)
    expect(minutes("hanks-garage")).toBe(16)
    expect(minutes("concert")).toBe(18)
    const events = eventArrivalEstimates(map, depart)
    expect((events.get("flat-at-9")! - depart) / 60_000).toBe(15)
  })

  it("starts a fuel event when the tank runs dry, and not when a stop refills it", () => {
    const depart = Date.parse("2026-10-26T13:00:00.000Z")
    const dry = structuredClone(SAMPLE_TRIP_MAP)
    dry.stops = dry.stops.filter((site) => site.id !== "gas-n-go")
    dry.stops.push({ kind: "event", id: "dry", name: "Out of gas", icon: "⛽", trigger: "fuel" })
    const eta = eventArrivalEstimates(tripMapSchema.parse(dry), depart)
    expect((eta.get("dry")! - depart) / 60_000).toBe(7)

    const wetSource = structuredClone(SAMPLE_TRIP_MAP)
    wetSource.stops.push({
      kind: "event",
      id: "dry",
      name: "Out of gas",
      icon: "⛽",
      trigger: "fuel",
    })
    const wet = tripMapSchema.parse(wetSource)
    expect(eventArrivalEstimates(wet, depart).get("dry")).toBeNull()
  })

  it("estimates a side-road site from the fork, skipping the stops that road bypasses", () => {
    const map = tripMapSchema.parse(SAMPLE_BRANCH_MAP)
    const depart = Date.parse("2026-10-26T13:00:00.000Z")
    const eta = siteArrivalEstimates(map, depart)
    const minutes = (id: string) => (eta.get(id)! - depart) / 60_000
    expect(minutes("welcome-center")).toBe(3)
    expect(minutes("hidden-falls")).toBe(10)
    expect(minutes("overlook")).toBe(18)
  })

  it("refuses a map in the old two-list format, and says so (ADR 0295)", () => {
    const { stops: _stops, ...rest } = structuredClone(SAMPLE_TRIP_MAP)
    const read = readDraft({ ...rest, schemaVersion: 1, sites: [], events: [] })
    expect(read).toMatchObject({ ok: false, error: expect.stringContaining("older") })
    expect(readDraft(SAMPLE_TRIP_MAP).ok).toBe(true)
  })
})
