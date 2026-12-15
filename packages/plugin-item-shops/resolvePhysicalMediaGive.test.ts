import { describe, expect, it, vi } from "vitest"
import type { PluginContext } from "@repo/types"
import type { ItemCatalogEntry } from "@repo/plugin-base/helpers"
import { ShoppingSessionHelper } from "@repo/plugin-base"
import { LocalLibraryModule } from "./localLibrary"
import { ItemShopsPlugin, defaultItemShopsConfig } from "./index"
import { ITEM_CATALOG } from "./items/index"
import { SHOP_CATALOG } from "./shops"

const ROOM = "room-1"
const KMART = {
  source: "local" as const,
  id: "0uRIApYrHrk7xyyCvCSUzw",
  title: "Kmart October 1989",
  artist: "Kmart",
  year: 2013,
  trackCount: 57,
  format: "LP" as const,
}

function derivedRecord(shortId: string, mediaFormat: "LP" | "CD", name: string): ItemCatalogEntry {
  return {
    definition: {
      shortId,
      name,
      description: "",
      icon: mediaFormat === "LP" ? "Disc3" : "Disc",
      mediaFormat,
      stackable: false,
      maxStack: 1,
      tradeable: true,
      consumable: false,
      coinValue: 25,
      slotPool: "collection",
    },
    localLibraryGrant: { scope: "album", albumKey: shortId, redemption: "durable" },
  }
}

function setupPlugin(options: {
  sources?: string[]
  derived?: ItemCatalogEntry[]
  findAlbumId?: string
} = {}) {
  const json = new Map<string, unknown>()
  const registered: Array<{ shortId: string }> = []
  const catalog = {
    listMetadataSources: vi.fn(async () =>
      (options.sources ?? ["spotify", "local"]).map((id) => ({ id, label: id })),
    ),
    listLibraryAlbums: vi.fn(async () => []),
    findLibraryAlbums: vi.fn(async (params: { id?: string; query?: string }) => {
      const albumId = options.findAlbumId ?? KMART.id
      if (params.id === albumId || (params.query && /kmart/i.test(params.query ?? ""))) {
        return [
          {
            id: albumId,
            name: KMART.title,
            artist: KMART.artist,
            year: KMART.year,
            songCount: KMART.trackCount,
          },
        ]
      }
      return []
    }),
  }
  const inventory = {
    registerItemDefinitions: vi.fn(async (defs: Array<{ shortId: string }>) => {
      registered.push(...defs)
    }),
    getInventory: vi.fn(async (userId: string) => ({
      userId,
      items: [],
      maxSlots: 20,
      maxCollectionSlots: 20,
      maxPlaybackSlots: 20,
    })),
  }
  const context = {
    roomId: ROOM,
    catalog,
    inventory,
    api: {},
    game: { getActiveSession: vi.fn(async () => ({ id: "game-1", config: {} })) },
    getRoom: vi.fn(async () => ({ playbackControllerId: "bridge" })),
    storage: {
      getJson: vi.fn(async (key: string) => ({ value: json.get(key) ?? null })),
      setJson: vi.fn(
        async (key: string, value: unknown) => void json.set(key, structuredClone(value)),
      ),
      del: vi.fn(async (key: string) => void json.delete(key)),
      get: vi.fn(async () => null),
      set: vi.fn(async () => {}),
      hget: vi.fn(async () => null),
      hset: vi.fn(async () => {}),
    },
  } as unknown as PluginContext

  const module = new LocalLibraryModule("item-shops", () => context)
  if (options.derived) module.derivedPhysicalMedia = options.derived

  const plugin = new ItemShopsPlugin({ enabled: true })
  const internals = plugin as unknown as {
    context: PluginContext
    localLibrary: LocalLibraryModule
    shopping: ShoppingSessionHelper
    getConfig: () => Promise<unknown>
  }
  internals.context = context
  internals.localLibrary = module
  internals.shopping = new ShoppingSessionHelper(
    "item-shops",
    context,
    ITEM_CATALOG,
    SHOP_CATALOG,
  )
  internals.getConfig = async () => ({ ...defaultItemShopsConfig, enabled: true })

  return { plugin, module, inventory, registered }
}

describe("shopAccess.resolvePhysicalMediaGive (ADR 0246)", () => {
  it("returns a pick candidate with definitionId, name, and icon", async () => {
    const { plugin, inventory, registered } = setupPlugin()
    const result = await plugin.capabilities!.shopAccess!.resolvePhysicalMediaGive({
      mode: "pick",
      pick: KMART,
    })
    expect(result).toEqual({
      ok: true,
      candidates: [
        {
          definitionId: `item-shops:pm-local-lp-${KMART.id}`,
          name: "LP: Kmart October 1989",
          icon: "Disc3",
        },
      ],
    })
    expect(inventory.registerItemDefinitions).toHaveBeenCalled()
    expect(registered.some((d) => d.shortId === `pm-local-lp-${KMART.id}`)).toBe(true)
  })

  it("returns matching derived library records", async () => {
    const { plugin } = setupPlugin({
      derived: [
        derivedRecord("pm-al-country-lp", "LP", "LP: Country"),
        derivedRecord("pm-al-rock-cd", "CD", "CD: Rock"),
      ],
    })
    const result = await plugin.capabilities!.shopAccess!.resolvePhysicalMediaGive({
      mode: "library",
      library: { formats: ["LP"] },
    })
    expect(result).toEqual({
      ok: true,
      candidates: [
        {
          definitionId: "item-shops:pm-al-country-lp",
          name: "LP: Country",
          icon: "Disc3",
        },
      ],
    })
  })

  it("returns unavailable when a pick cannot resolve", async () => {
    const { plugin } = setupPlugin({
      findAlbumId: "other-album",
      sources: ["local"],
    })
    const result = await plugin.capabilities!.shopAccess!.resolvePhysicalMediaGive({
      mode: "pick",
      pick: { ...KMART, id: "missing", title: "Missing Album", artist: "Nobody" },
    })
    expect(result).toEqual({ ok: false, reason: "unavailable" })
  })
})
