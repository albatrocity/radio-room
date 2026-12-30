import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { mapSites, lintTripMap, parseTripMap } from "@repo/road-trip-map"

const mapsDir = join(dirname(fileURLToPath(import.meta.url)), "../../maps")

describe("holly-jollys map (ADR 0260)", () => {
  it("parses and Mike's snack beat installs Deluxe Tires on the van", () => {
    const raw = JSON.parse(readFileSync(join(mapsDir, "holly-jollys.json"), "utf8"))
    const parsed = parseTripMap(raw)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return

    const catalino = mapSites(parsed.map).find((site) => site.id === "catalino-s-auto")
    expect(catalino).toBeDefined()
    const tireBeat = catalino?.beats?.find(
      (beat) =>
        beat.at === 0.75 &&
        beat.outcomes?.some(
          (outcome) =>
            outcome.kind === "install-part" &&
            outcome.part === "road-trip:road-grip-tires" &&
            outcome.by === "Mike",
        ),
    )
    expect(tireBeat).toBeDefined()
    expect(lintTripMap(parsed.map).filter((issue) => issue.code === "unknown-part")).toEqual([])
  })
})
