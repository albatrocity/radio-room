import { describe, expect, it, vi, beforeEach } from "vitest"
import { ShoppingSessionHelper } from "@repo/plugin-base"
import type { InventoryItem, PluginContext, Room } from "@repo/types"
import { PHYSICAL_MEDIA_ORIGIN_KEY, PHYSICAL_MEDIA_ORIGIN_TITLE_KEY } from "@repo/types"
import type { ItemCatalogEntry } from "@repo/plugin-base/helpers"
import { ItemShopsPlugin, getEligibleShops, defaultItemShopsConfig } from "./index"
import { SHOP_CATALOG } from "./shops"
import { DEFAULT_LOCAL_LIBRARY_GRANTS } from "./types"
import { RECORD_STORE_SHOP_ID } from "./localLibrary/catalog"
import { physicalMediaAlbumShortId } from "./localLibrary/physicalMedia"
import { LOCAL_LIBRARY_QUEUE_REJECT_REASON } from "./localLibrary/grants"
import { PLAYBACK_DEVICE_MISSING_REASON } from "./localLibrary/playbackDevices"
import { queueItemFactory } from "@repo/factories"

const ROOM = "room-1"
const LIBRARY_GRANT_SHORT_ID = "library-pass"
const LIBRARY_GRANT_DEF_ID = `item-shops:${LIBRARY_GRANT_SHORT_ID}`
const BURNED_CD_SHORT_ID = "burned-cd-bargain-bin"
const BURNED_CD_DEF_ID = `item-shops:${BURNED_CD_SHORT_ID}`
const PM_SHORT_ID = "pm-loveless"
const PM_DEF_ID = `item-shops:${PM_SHORT_ID}`
const CD_SHORT_ID = "pm-kid-a"
const CD_DEF_ID = `item-shops:${CD_SHORT_ID}`
const TURNTABLE_DEF_ID = "item-shops:turntable"
const CD_PLAYER_DEF_ID = "item-shops:cd-player"
const HIFI_TURNTABLE_DEF_ID = "item-shops:hifi-turntable"
const HIFI_CD_PLAYER_DEF_ID = "item-shops:hifi-cd-player"
const HIFI_TAPE_DECK_DEF_ID = "item-shops:hifi-tape-deck"
const TAPE_SHORT_ID = "pm-blue-lines"
const TAPE_DEF_ID = `item-shops:${TAPE_SHORT_ID}`

function createStorage() {
  const json = new Map<string, unknown>()
  return {
    get: vi.fn(async () => null),
    set: vi.fn(),
    del: vi.fn(async (key: string) => {
      json.delete(key)
    }),
    hget: vi.fn(),
    hset: vi.fn(),
    getJson: vi.fn(async (key: string) => {
      const value = json.get(key) ?? null
      return { raw: value == null ? null : JSON.stringify(value), value }
    }),
    setJson: vi.fn(async (key: string, value: unknown) => {
      json.set(key, structuredClone(value))
    }),
  }
}

function libraryGrantStack(overrides?: Partial<InventoryItem>): InventoryItem {
  return {
    itemId: "library-grant-stack-1",
    definitionId: LIBRARY_GRANT_DEF_ID,
    sourcePlugin: "item-shops",
    quantity: 1,
    acquiredAt: Date.now(),
    ...overrides,
  }
}

function burnedCdStack(overrides?: Partial<InventoryItem>): InventoryItem {
  return {
    itemId: "bb-stack-1",
    definitionId: BURNED_CD_DEF_ID,
    sourcePlugin: "item-shops",
    quantity: 1,
    acquiredAt: Date.now(),
    ...overrides,
  }
}

function physicalMediaStack(overrides?: Partial<InventoryItem>): InventoryItem {
  return {
    itemId: "pm-stack-1",
    definitionId: PM_DEF_ID,
    sourcePlugin: "item-shops",
    quantity: 1,
    acquiredAt: Date.now(),
    ...overrides,
  }
}

const LIBRARY_GRANT = {
  shortId: LIBRARY_GRANT_SHORT_ID,
  name: "Library Pass",
  description: "",
  icon: "IdCard",
  stackable: true,
  maxStack: 3,
  tradeable: true,
  consumable: false,
  coinValue: 100,
  rarity: "legendary" as const,
  scope: "library" as const,
  playlistId: "",
  redemption: "perQueue" as const,
}

const BURNED_CD_GRANT = {
  shortId: BURNED_CD_SHORT_ID,
  name: "Burned CD: Bargain Bin",
  description: "",
  icon: "Disc",
  stackable: true,
  maxStack: 5,
  tradeable: true,
  consumable: false,
  coinValue: 15,
  rarity: "common" as const,
  scope: "playlist" as const,
  playlistId: "",
  redemption: "perQueue" as const,
}

const DERIVED_PM: ItemCatalogEntry = {
  definition: {
    shortId: PM_SHORT_ID,
    name: "LP: Loveless",
    description: "",
    icon: "Disc3",
    artworkFrame: "record-jacket",
    mediaFormat: "LP",
    stackable: false,
    maxStack: 1,
    tradeable: true,
    consumable: false,
    coinValue: 20,
    rarity: "uncommon",
    slotPool: "collection",
  },
  localLibraryGrant: {
    scope: "playlist",
    playlistKey: PM_SHORT_ID,
    redemption: "durable",
  },
}

const DERIVED_CD: ItemCatalogEntry = {
  definition: {
    shortId: CD_SHORT_ID,
    name: "CD: Kid A",
    description: "",
    icon: "Disc2",
    artworkFrame: "jewel-case",
    mediaFormat: "CD",
    stackable: false,
    maxStack: 1,
    tradeable: true,
    consumable: false,
    coinValue: 20,
    rarity: "uncommon",
    slotPool: "collection",
  },
  localLibraryGrant: {
    scope: "playlist",
    playlistKey: CD_SHORT_ID,
    redemption: "durable",
  },
}

const DERIVED_TAPE: ItemCatalogEntry = {
  definition: {
    shortId: TAPE_SHORT_ID,
    name: "Cassette: Blue Lines",
    description: "",
    icon: "CassetteTape",
    artworkFrame: "cassette-case",
    mediaFormat: "TAPE",
    stackable: false,
    maxStack: 1,
    tradeable: true,
    consumable: false,
    coinValue: 20,
    rarity: "uncommon",
    slotPool: "collection",
  },
  localLibraryGrant: {
    scope: "playlist",
    playlistKey: TAPE_SHORT_ID,
    redemption: "durable",
  },
}

function cdStack(overrides?: Partial<InventoryItem>): InventoryItem {
  return {
    itemId: "cd-stack-1",
    definitionId: CD_DEF_ID,
    sourcePlugin: "item-shops",
    quantity: 1,
    acquiredAt: Date.now(),
    ...overrides,
  }
}

function tapeStack(overrides?: Partial<InventoryItem>): InventoryItem {
  return {
    itemId: "tape-stack-1",
    definitionId: TAPE_DEF_ID,
    sourcePlugin: "item-shops",
    quantity: 1,
    acquiredAt: Date.now(),
    ...overrides,
  }
}

function turntableStack(overrides?: Partial<InventoryItem>): InventoryItem {
  return {
    itemId: "turntable-stack-1",
    definitionId: TURNTABLE_DEF_ID,
    sourcePlugin: "item-shops",
    quantity: 1,
    acquiredAt: Date.now(),
    ...overrides,
  }
}

function cdPlayerStack(overrides?: Partial<InventoryItem>): InventoryItem {
  return {
    itemId: "cd-player-stack-1",
    definitionId: CD_PLAYER_DEF_ID,
    sourcePlugin: "item-shops",
    quantity: 1,
    acquiredAt: Date.now(),
    ...overrides,
  }
}

function hifiTurntableStack(overrides?: Partial<InventoryItem>): InventoryItem {
  return {
    itemId: "hifi-turntable-stack-1",
    definitionId: HIFI_TURNTABLE_DEF_ID,
    sourcePlugin: "item-shops",
    quantity: 1,
    acquiredAt: Date.now(),
    ...overrides,
  }
}

function hifiCdPlayerStack(overrides?: Partial<InventoryItem>): InventoryItem {
  return {
    itemId: "hifi-cd-player-stack-1",
    definitionId: HIFI_CD_PLAYER_DEF_ID,
    sourcePlugin: "item-shops",
    quantity: 1,
    acquiredAt: Date.now(),
    ...overrides,
  }
}

function hifiTapeDeckStack(overrides?: Partial<InventoryItem>): InventoryItem {
  return {
    itemId: "hifi-tape-deck-stack-1",
    definitionId: HIFI_TAPE_DECK_DEF_ID,
    sourcePlugin: "item-shops",
    quantity: 1,
    acquiredAt: Date.now(),
    ...overrides,
  }
}

function setup(options?: {
  enabled?: boolean
  playbackControllerId?: string
  localAccess?: "open" | "restricted"
  isAdmin?: boolean
  hasLibraryGrant?: boolean
  hasBurnedCd?: boolean
  hasPhysicalMedia?: boolean
  physicalMediaMetadata?: Record<string, unknown>
  extraPhysicalMedia?: InventoryItem[]
  extraItems?: InventoryItem[]
  extraDerivedPhysicalMedia?: ItemCatalogEntry[]
  extraPlaylistMap?: Record<string, string>
  /** Default true when `hasPhysicalMedia` so existing LP queue tests keep a Turntable. */
  hasPlaybackDevice?: boolean
  giveItemResult?: InventoryItem | null
  physicalMediaWearForAdmins?: boolean
  physicalMediaImageUrl?: string
  physicalMediaImageUrlLarge?: string
  libraryGrantQuantity?: number
  removeItemSucceeds?: boolean
  playlistIdBargainBin?: string
  membershipPlaylistIds?: string[]
  membershipAlbumIds?: string[]
  derivedAlbum?: { shortId: string; albumId: string; imageUrl?: string }
}) {
  const enabled = options?.enabled ?? true
  const hasLibraryGrant = options?.hasLibraryGrant ?? false
  const hasBurnedCd = options?.hasBurnedCd ?? false
  const hasPhysicalMedia = options?.hasPhysicalMedia ?? false
  const libraryGrantQuantity = options?.libraryGrantQuantity ?? 1
  const stacks: InventoryItem[] = []
  if (hasLibraryGrant) stacks.push(libraryGrantStack({ quantity: libraryGrantQuantity }))
  if (hasBurnedCd) stacks.push(burnedCdStack())
  if (hasPhysicalMedia)
    stacks.push(physicalMediaStack({ metadata: options?.physicalMediaMetadata }))
  if (options?.extraPhysicalMedia) stacks.push(...options.extraPhysicalMedia)
  if (options?.extraItems) stacks.push(...options.extraItems)
  const hasPlaybackDevice = options?.hasPlaybackDevice ?? hasPhysicalMedia
  if (hasPlaybackDevice) stacks.push(turntableStack())

  const grants = [
    ...(hasLibraryGrant ? [LIBRARY_GRANT] : []),
    ...(hasBurnedCd || options?.playlistIdBargainBin != null
      ? [
          {
            ...BURNED_CD_GRANT,
            playlistId: options?.playlistIdBargainBin ?? "nd-bb",
          },
        ]
      : []),
  ]

  const inventory = {
    hasItem: vi.fn(async (_userId: string, definitionId: string) => {
      return stacks.some((s) => s.definitionId === definitionId && s.quantity > 0)
    }),
    getInventory: vi.fn(async (userId: string) => ({
      userId,
      items: stacks,
      maxSlots: 20,
      maxCollectionSlots: 20,
      maxPlaybackSlots: 20,
    })),
    removeItem: vi.fn(async (_userId: string, itemId: string) => {
      if (options?.removeItemSucceeds === false) return false
      const idx = stacks.findIndex((s) => s.itemId === itemId)
      if (idx < 0) return false
      stacks.splice(idx, 1)
      return true
    }),
    giveItem: vi.fn(async () =>
      options?.giveItemResult === undefined ? libraryGrantStack() : options.giveItemResult,
    ),
    updateItemMetadata: vi.fn(
      async (_userId: string, itemId: string, patch: Record<string, unknown>) => {
        const stack = stacks.find((s) => s.itemId === itemId)
        if (!stack) return null
        stack.metadata = { ...stack.metadata, ...patch }
        return stack
      },
    ),
    registerItemDefinitions: vi.fn(),
    getItemDefinition: vi.fn(async (id: string) => {
      if (id === PM_DEF_ID) {
        return {
          id: PM_DEF_ID,
          sourcePlugin: "item-shops",
          ...DERIVED_PM.definition,
        }
      }
      if (id === CD_DEF_ID) {
        return {
          id: CD_DEF_ID,
          sourcePlugin: "item-shops",
          ...DERIVED_CD.definition,
        }
      }
      return null
    }),
  }

  const api = {
    getPluginConfig: vi.fn(async () => ({
      ...defaultItemShopsConfig,
      enabled,
      localLibraryGrants: grants,
    })),
    isRoomAdmin: vi.fn(async () => options?.isAdmin ?? false),
    sendUserSystemMessage: vi.fn(async () => {}),
    sendUserToast: vi.fn(async () => {}),
    sendSystemMessage: vi.fn(async () => {}),
    getUsers: vi.fn(async () => [{ userId: "u1", username: "U1" }]),
    getUsersByIds: vi.fn(async (ids: string[]) => ids.map((id) => ({ userId: id, username: id }))),
    checkLocalTrackPlaylistMembership: vi.fn(async () => ({
      playlistIds: options?.membershipPlaylistIds ?? ["nd-bb"],
      albumIds: options?.membershipAlbumIds ?? [],
    })),
    listLocalPlaylists: vi.fn(async () => []),
  }

  const room: Pick<Room, "playbackControllerId" | "metadataSourceAccess"> = {
    playbackControllerId: options?.playbackControllerId ?? "bridge",
    metadataSourceAccess: { local: options?.localAccess ?? "restricted" },
  }

  const context = {
    roomId: ROOM,
    storage: createStorage(),
    api,
    polls: api,
    schedule: api,
    queue: api,
    playback: api,
    catalog: api,
    game: {
      getActiveSession: vi.fn(async () => ({
        id: "session-1",
        config: { physicalMediaWearForAdmins: options?.physicalMediaWearForAdmins ?? true },
      })),
    },
    inventory,
    getRoom: vi.fn(async () => room),
  } as unknown as PluginContext

  const plugin = new ItemShopsPlugin({ enabled, localLibraryGrants: grants })
  ;(plugin as unknown as { context: PluginContext }).context = context
  const localLibrary = (
    plugin as unknown as {
      localLibrary: {
        derivedPhysicalMedia: ItemCatalogEntry[]
        derivedPlaylistMap: Record<string, string>
        derivedAlbumMap: Record<string, string>
        applyConfig: (g: typeof grants) => {
          itemCatalog: ItemCatalogEntry[]
          shopCatalog: unknown
        }
      }
    }
  ).localLibrary
  if (hasPhysicalMedia) {
    localLibrary.derivedPhysicalMedia = [
      options?.physicalMediaImageUrl || options?.physicalMediaImageUrlLarge
        ? {
            ...DERIVED_PM,
            definition: {
              ...DERIVED_PM.definition,
              ...(options?.physicalMediaImageUrl
                ? { imageUrl: options.physicalMediaImageUrl }
                : {}),
              ...(options?.physicalMediaImageUrlLarge
                ? { imageUrlLarge: options.physicalMediaImageUrlLarge }
                : {}),
            },
          }
        : DERIVED_PM,
    ]
    localLibrary.derivedPlaylistMap = { [PM_SHORT_ID]: "nd-lp" }
  }
  if (options?.extraDerivedPhysicalMedia) {
    localLibrary.derivedPhysicalMedia = [
      ...localLibrary.derivedPhysicalMedia,
      ...options.extraDerivedPhysicalMedia,
    ]
  }
  if (options?.extraPlaylistMap) {
    localLibrary.derivedPlaylistMap = {
      ...localLibrary.derivedPlaylistMap,
      ...options.extraPlaylistMap,
    }
  }
  if (options?.derivedAlbum) {
    const albumShort = options.derivedAlbum.shortId
    const albumEntry: ItemCatalogEntry = {
      definition: {
        shortId: albumShort,
        name: "CD: Album SKU",
        description: "",
        icon: "Disc3",
        artworkFrame: "jewel-case",
        mediaFormat: "CD",
        stackable: false,
        maxStack: 1,
        tradeable: true,
        consumable: false,
        coinValue: 20,
        rarity: "uncommon",
        slotPool: "collection",
        ...(options.derivedAlbum.imageUrl ? { imageUrl: options.derivedAlbum.imageUrl } : {}),
      },
      localLibraryGrant: {
        scope: "album",
        albumKey: albumShort,
        redemption: "durable",
      },
    }
    localLibrary.derivedPhysicalMedia = [...localLibrary.derivedPhysicalMedia, albumEntry]
    localLibrary.derivedAlbumMap = { [albumShort]: options.derivedAlbum.albumId }
  }
  const { itemCatalog, shopCatalog } = localLibrary.applyConfig(grants)
  ;(plugin as unknown as { shopping: ShoppingSessionHelper }).shopping = new ShoppingSessionHelper(
    "item-shops",
    context,
    itemCatalog,
    shopCatalog as never,
  )

  return { plugin, context, api, inventory, room }
}

describe("getEligibleShops", () => {
  const config = {
    ...defaultItemShopsConfig,
    enabled: true,
    enabledShopIds: defaultItemShopsConfig.enabledShopIds,
  }

  it("includes Record Store in bridge rooms when records derive", () => {
    const shops = getEligibleShops(config, "bridge", [DERIVED_PM])
    expect(shops.some((s) => s.shopId === RECORD_STORE_SHOP_ID)).toBe(true)
    const recordStore = shops.find((s) => s.shopId === RECORD_STORE_SHOP_ID)!
    expect(recordStore.availableItems.some((i) => i.shortId === PM_SHORT_ID)).toBe(true)
    expect(recordStore.availableItems.some((i) => i.shortId === "scratched-cd")).toBe(true)
    expect(recordStore.availableItems.some((i) => i.shortId === "dusty-record")).toBe(true)
    expect(recordStore.availableItems.some((i) => i.shortId === "tangled-tape")).toBe(true)
    expect(recordStore.availableItems.some((i) => i.shortId === "cd-player")).toBe(true)
    expect(recordStore.availableItems.some((i) => i.shortId === "cassette-deck")).toBe(true)
    expect(recordStore.availableItems.some((i) => i.shortId === "turntable")).toBe(true)
    expect(recordStore.availableItems.some((i) => i.shortId === "boombox")).toBe(true)
    expect(recordStore.availableItems.some((i) => i.shortId === "hifi-cd-player")).toBe(true)
    expect(recordStore.availableItems.some((i) => i.shortId === "hifi-tape-deck")).toBe(true)
    expect(recordStore.availableItems.some((i) => i.shortId === "hifi-turntable")).toBe(true)
  })

  it("omits Record Store when no records derive", () => {
    const shops = getEligibleShops(config, "bridge", [])
    expect(shops.some((s) => s.shopId === RECORD_STORE_SHOP_ID)).toBe(false)
  })

  it("excludes Record Store when not on bridge", () => {
    const shops = getEligibleShops(config, "spotify", [DERIVED_PM])
    expect(shops.some((s) => s.shopId === RECORD_STORE_SHOP_ID)).toBe(false)
  })

  it("still includes shops without a controller requirement off-bridge", () => {
    const shops = getEligibleShops(
      { ...config, enabledShopIds: SHOP_CATALOG.map((s) => s.shopId) },
      "spotify",
    )
    expect(shops.some((s) => s.shopId === "green-room")).toBe(true)
  })

  it("does not list scratched-cd in Green Room", () => {
    const shops = getEligibleShops(
      { ...config, enabledShopIds: SHOP_CATALOG.map((s) => s.shopId) },
      "spotify",
    )
    const greenRoom = shops.find((s) => s.shopId === "green-room")
    expect(greenRoom?.availableItems.some((i) => i.shortId === "scratched-cd")).toBe(false)
  })

  it("keeps oscilloscope, vu-meter, chromatic-tuner, and beat-detector offers in radio rooms and strips them in jukebox/live", () => {
    const radioShops = getEligibleShops(config, "spotify", [], "radio")
    const sweetwaterRadio = radioShops.find((s) => s.shopId === "sweetwater")
    expect(sweetwaterRadio?.availableItems.some((i) => i.shortId === "oscilloscope")).toBe(true)
    expect(sweetwaterRadio?.availableItems.some((i) => i.shortId === "vu-meter")).toBe(true)
    expect(sweetwaterRadio?.availableItems.some((i) => i.shortId === "chromatic-tuner")).toBe(true)
    expect(sweetwaterRadio?.availableItems.some((i) => i.shortId === "beat-detector")).toBe(true)
    const spyWorldRadio = radioShops.find((s) => s.shopId === "spy-world")
    expect(spyWorldRadio?.availableItems.some((i) => i.shortId === "beat-detector")).toBe(false)

    const jukeboxShops = getEligibleShops(config, "spotify", [], "jukebox")
    const sweetwaterJukebox = jukeboxShops.find((s) => s.shopId === "sweetwater")
    expect(sweetwaterJukebox?.availableItems.some((i) => i.shortId === "oscilloscope")).toBe(false)
    expect(sweetwaterJukebox?.availableItems.some((i) => i.shortId === "vu-meter")).toBe(false)
    expect(sweetwaterJukebox?.availableItems.some((i) => i.shortId === "chromatic-tuner")).toBe(false)
    expect(sweetwaterJukebox?.availableItems.some((i) => i.shortId === "beat-detector")).toBe(false)

    const liveShops = getEligibleShops(config, "spotify", [], "live")
    const sweetwaterLive = liveShops.find((s) => s.shopId === "sweetwater")
    expect(sweetwaterLive?.availableItems.some((i) => i.shortId === "oscilloscope")).toBe(false)
    expect(sweetwaterLive?.availableItems.some((i) => i.shortId === "vu-meter")).toBe(false)
    expect(sweetwaterLive?.availableItems.some((i) => i.shortId === "chromatic-tuner")).toBe(false)
    expect(sweetwaterLive?.availableItems.some((i) => i.shortId === "beat-detector")).toBe(false)
  })

  it("does not list disguise in Green Room", () => {
    const shops = getEligibleShops(
      { ...config, enabledShopIds: SHOP_CATALOG.map((s) => s.shopId) },
      "spotify",
    )
    const greenRoom = shops.find((s) => s.shopId === "green-room")
    expect(greenRoom?.availableItems.some((i) => i.shortId === "disguise")).toBe(false)
    const spyWorld = shops.find((s) => s.shopId === "spy-world")
    expect(spyWorld?.availableItems.some((i) => i.shortId === "disguise")).toBe(true)
  })

  it("applies shopRarityOverrides to eligible shops and ignores stale ids", () => {
    const shops = getEligibleShops(
      {
        ...config,
        enabledShopIds: SHOP_CATALOG.map((s) => s.shopId),
        shopRarityOverrides: {
          "spy-world": "common",
          "not-a-shop": "legendary",
        },
      },
      "spotify",
    )
    expect(shops.find((s) => s.shopId === "spy-world")?.rarity).toBe("common")
    expect(shops.find((s) => s.shopId === "green-room")?.rarity).toBe("rare")
  })

  it("keeps catalog rarities when shopRarityOverrides is empty", () => {
    const shops = getEligibleShops(
      {
        ...config,
        enabledShopIds: SHOP_CATALOG.map((s) => s.shopId),
        shopRarityOverrides: {},
      },
      "spotify",
    )
    expect(shops.find((s) => s.shopId === "spy-world")?.rarity).toBe("legendary")
    expect(shops.find((s) => s.shopId === "sweetwater")?.rarity).toBe("common")
  })
})

describe("ItemShopsPlugin local library grants", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  describe("grantMetadataSourceAccess", () => {
    it("grants local search and queue when the user holds a library-scope grant", async () => {
      const { plugin } = setup({ hasLibraryGrant: true })
      await expect(
        plugin.grantMetadataSourceAccess({
          roomId: ROOM,
          userId: "u1",
          sourceId: "local",
          action: "search",
        }),
      ).resolves.toBe("grant")
    })

    it("grants when the user holds a mapped burned CD", async () => {
      const { plugin } = setup({
        hasLibraryGrant: false,
        hasBurnedCd: true,
        playlistIdBargainBin: "nd-bb",
      })
      await expect(
        plugin.grantMetadataSourceAccess({
          roomId: ROOM,
          userId: "u1",
          sourceId: "local",
          action: "search",
        }),
      ).resolves.toBe("grant")
    })

    it("grants when the user holds Physical Media", async () => {
      const { plugin } = setup({
        hasLibraryGrant: false,
        hasPhysicalMedia: true,
      })
      await expect(
        plugin.grantMetadataSourceAccess({
          roomId: ROOM,
          userId: "u1",
          sourceId: "local",
          action: "search",
        }),
      ).resolves.toBe("grant")
    })

    it("abstains when burned CD playlist id is unmapped", async () => {
      const { plugin } = setup({
        hasLibraryGrant: false,
        hasBurnedCd: true,
        playlistIdBargainBin: "",
      })
      await expect(
        plugin.grantMetadataSourceAccess({
          roomId: ROOM,
          userId: "u1",
          sourceId: "local",
          action: "search",
        }),
      ).resolves.toBe("abstain")
    })

    it("abstains without a grant, for other sources, or when disabled", async () => {
      const withGrant = setup({ hasLibraryGrant: true })
      await expect(
        withGrant.plugin.grantMetadataSourceAccess({
          roomId: ROOM,
          userId: "u1",
          sourceId: "spotify",
          action: "search",
        }),
      ).resolves.toBe("abstain")

      const noGrant = setup({ hasLibraryGrant: false })
      await expect(
        noGrant.plugin.grantMetadataSourceAccess({
          roomId: ROOM,
          userId: "u1",
          sourceId: "local",
          action: "queue",
        }),
      ).resolves.toBe("abstain")

      const disabled = setup({ enabled: false, hasLibraryGrant: true })
      await expect(
        disabled.plugin.grantMetadataSourceAccess({
          roomId: ROOM,
          userId: "u1",
          sourceId: "local",
          action: "queue",
        }),
      ).resolves.toBe("abstain")
    })
  })

  describe("listPhysicalMediaItems", () => {
    it("returns held playlist grants as mediaKey items, never playlist ids", async () => {
      const { plugin } = setup({
        hasLibraryGrant: true,
        hasPhysicalMedia: true,
      })
      const items = await plugin.listPhysicalMediaItems({ roomId: ROOM, userId: "u1" })
      expect(items).toEqual([
        expect.objectContaining({ mediaKey: PM_SHORT_ID, name: "LP: Loveless" }),
      ])
      expect(items.some((s) => s.mediaKey.includes("nd-"))).toBe(false)
    })

    it("carries the record's cover artwork when the definition has one", async () => {
      const { plugin } = setup({
        hasLibraryGrant: false,
        hasPhysicalMedia: true,
        physicalMediaImageUrl: "/api/rooms/room-1/images/pl-cover-nd-lp-abcd1234",
        physicalMediaImageUrlLarge: "/api/rooms/room-1/images/pl-cover-nd-lp-abcd1234-lg",
      })
      const items = await plugin.listPhysicalMediaItems({ roomId: ROOM, userId: "u1" })
      expect(items[0]?.imageUrl).toBe("/api/rooms/room-1/images/pl-cover-nd-lp-abcd1234")
      expect(items[0]?.imageUrlLarge).toBe("/api/rooms/room-1/images/pl-cover-nd-lp-abcd1234-lg")
      expect(items[0]?.artworkFrame).toBe("record-jacket")
    })

    it("carries the held copy's condition", async () => {
      const { plugin } = setup({
        hasPhysicalMedia: true,
        physicalMediaMetadata: { condition: "poor" },
      })
      const items = await plugin.listPhysicalMediaItems({ roomId: ROOM, userId: "u1" })
      expect(items[0]?.condition).toBe("poor")
    })

    it("reports the worst copy when several of the same record are held", async () => {
      const { plugin } = setup({
        hasPhysicalMedia: true,
        physicalMediaMetadata: { condition: "mint" },
        extraPhysicalMedia: [
          physicalMediaStack({ itemId: "pm-poor", metadata: { condition: "poor" } }),
        ],
      })
      const items = await plugin.listPhysicalMediaItems({ roomId: ROOM, userId: "u1" })
      expect(items).toHaveLength(1)
      expect(items[0]?.condition).toBe("poor")
    })
  })

  describe("augmentNowPlaying", () => {
    const localTrack = queueItemFactory.build({
      mediaSource: { type: "local", trackId: "local-track-1" },
    })

    it("attaches the sleeve when the Local track is on a derived record with cover art", async () => {
      const { plugin, api } = setup({
        hasPhysicalMedia: true,
        physicalMediaImageUrl: "/api/rooms/room-1/images/pl-cover-nd-lp-abcd1234",
        physicalMediaImageUrlLarge: "/api/rooms/room-1/images/pl-cover-nd-lp-abcd1234-lg",
        membershipPlaylistIds: ["nd-lp"],
      })
      await expect(plugin.augmentNowPlaying(localTrack)).resolves.toEqual({
        physicalMediaFrame: {
          imageUrl: "/api/rooms/room-1/images/pl-cover-nd-lp-abcd1234",
          imageUrlLarge: "/api/rooms/room-1/images/pl-cover-nd-lp-abcd1234-lg",
          artworkFrame: "record-jacket",
        },
      })
      expect(api.checkLocalTrackPlaylistMembership).toHaveBeenCalledWith({
        roomId: ROOM,
        trackId: "local-track-1",
        playlistIds: ["nd-lp"],
        includeTrackAlbumId: false,
        firstMatch: true,
      })
    })

    it("skips when the track is not on a derived record", async () => {
      const { plugin } = setup({
        hasPhysicalMedia: true,
        physicalMediaImageUrl: "/cover.jpg",
        membershipPlaylistIds: [],
      })
      await expect(plugin.augmentNowPlaying(localTrack)).resolves.toEqual({})
    })

    it("attaches the frame without imageUrl when the record has no cover art", async () => {
      const { plugin, api } = setup({
        hasPhysicalMedia: true,
        membershipPlaylistIds: ["nd-lp"],
      })
      await expect(plugin.augmentNowPlaying(localTrack)).resolves.toEqual({
        physicalMediaFrame: { artworkFrame: "record-jacket" },
      })
      expect(api.checkLocalTrackPlaylistMembership).toHaveBeenCalledWith({
        roomId: ROOM,
        trackId: "local-track-1",
        playlistIds: ["nd-lp"],
        includeTrackAlbumId: false,
        firstMatch: true,
      })
    })

    it("attaches an album-derived frame via includeTrackAlbumId (no albumIds list)", async () => {
      const { plugin, api } = setup({
        membershipPlaylistIds: [],
        membershipAlbumIds: ["al-99"],
        derivedAlbum: {
          shortId: "pm-al-99",
          albumId: "al-99",
          imageUrl: "/album-cover.jpg",
        },
      })
      await expect(plugin.augmentNowPlaying(localTrack)).resolves.toEqual({
        physicalMediaFrame: {
          imageUrl: "/album-cover.jpg",
          artworkFrame: "jewel-case",
        },
      })
      expect(api.checkLocalTrackPlaylistMembership).toHaveBeenCalledWith({
        roomId: ROOM,
        trackId: "local-track-1",
        playlistIds: [],
        includeTrackAlbumId: true,
        firstMatch: true,
      })
      expect(api.checkLocalTrackPlaylistMembership).not.toHaveBeenCalledWith(
        expect.objectContaining({ albumIds: expect.anything() }),
      )
    })

    it("skips non-Local tracks", async () => {
      const { plugin, api } = setup({
        hasPhysicalMedia: true,
        physicalMediaImageUrl: "/cover.jpg",
      })
      await expect(plugin.augmentNowPlaying(queueItemFactory.build())).resolves.toEqual({})
      expect(api.checkLocalTrackPlaylistMembership).not.toHaveBeenCalled()
    })

    it("skips when Item Shops is disabled", async () => {
      const { plugin, api } = setup({
        enabled: false,
        hasPhysicalMedia: true,
        physicalMediaImageUrl: "/cover.jpg",
        membershipPlaylistIds: ["nd-lp"],
      })
      await expect(plugin.augmentNowPlaying(localTrack)).resolves.toEqual({})
      expect(api.checkLocalTrackPlaylistMembership).not.toHaveBeenCalled()
    })

    it("augmentQueueBatch attaches frames per Local item and skips others", async () => {
      const { plugin, api } = setup({
        hasPhysicalMedia: true,
        physicalMediaImageUrl: "/cover.jpg",
        membershipPlaylistIds: ["nd-lp"],
      })
      const other = queueItemFactory.build()
      await expect(plugin.augmentQueueBatch([localTrack, other, localTrack])).resolves.toEqual([
        { physicalMediaFrame: { imageUrl: "/cover.jpg", artworkFrame: "record-jacket" } },
        {},
        { physicalMediaFrame: { imageUrl: "/cover.jpg", artworkFrame: "record-jacket" } },
      ])
      expect(api.checkLocalTrackPlaylistMembership).toHaveBeenCalledTimes(1)
    })

    it("reuses membership memo across augmentNowPlaying calls", async () => {
      const { plugin, api } = setup({
        hasPhysicalMedia: true,
        physicalMediaImageUrl: "/cover.jpg",
        membershipPlaylistIds: ["nd-lp"],
      })
      await plugin.augmentNowPlaying(localTrack)
      await plugin.augmentNowPlaying(localTrack)
      expect(api.checkLocalTrackPlaylistMembership).toHaveBeenCalledTimes(1)
    })

    it("uses batch membership once for two distinct local tracks", async () => {
      const { plugin, api } = setup({
        hasPhysicalMedia: true,
        physicalMediaImageUrl: "/cover.jpg",
        membershipPlaylistIds: ["nd-lp"],
      })
      const batch = vi.fn(async ({ trackIds }: { trackIds: readonly string[] }) => {
        const m = new Map<string, { playlistIds: string[]; albumIds: string[] }>()
        for (const id of trackIds) {
          m.set(id, { playlistIds: ["nd-lp"], albumIds: [] })
        }
        return m
      })
      Object.assign(api, { checkLocalTrackPlaylistMembershipBatch: batch })
      const otherLocal = queueItemFactory.build({
        mediaSource: { type: "local", trackId: "local-track-2" },
      })
      await plugin.augmentQueueBatch([localTrack, otherLocal])
      expect(batch).toHaveBeenCalledTimes(1)
      expect(api.checkLocalTrackPlaylistMembership).not.toHaveBeenCalled()
    })

    it("augmentPlaylistBatch uses the same frame attachment as the queue", async () => {
      const { plugin } = setup({
        hasPhysicalMedia: true,
        physicalMediaImageUrl: "/cover.jpg",
        membershipPlaylistIds: ["nd-lp"],
      })
      const other = queueItemFactory.build()
      await expect(plugin.augmentPlaylistBatch([localTrack, other])).resolves.toEqual([
        { physicalMediaFrame: { imageUrl: "/cover.jpg", artworkFrame: "record-jacket" } },
        {},
      ])
    })

    it("merges persisted pre-queue condition onto the membership frame", async () => {
      const { plugin } = setup({
        hasPhysicalMedia: true,
        physicalMediaImageUrl: "/cover.jpg",
        membershipPlaylistIds: ["nd-lp"],
      })
      const worn = queueItemFactory.build({
        mediaSource: { type: "local", trackId: "local-track-1" },
        pluginData: {
          "item-shops": { physicalMediaFrame: { condition: "good" } },
        },
      })
      await expect(plugin.augmentNowPlaying(worn)).resolves.toEqual({
        physicalMediaFrame: {
          imageUrl: "/cover.jpg",
          artworkFrame: "record-jacket",
          condition: "good",
        },
      })
    })
  })

  describe("resolvePhysicalMediaItem", () => {
    it("resolves a held mediaKey to the mapped playlist id", async () => {
      const { plugin } = setup({ hasLibraryGrant: false, hasPhysicalMedia: true })
      await expect(
        plugin.resolvePhysicalMediaItem({ roomId: ROOM, userId: "u1", mediaKey: PM_SHORT_ID }),
      ).resolves.toEqual({
        kind: "playlist",
        playlistId: "nd-lp",
        item: expect.objectContaining({ mediaKey: PM_SHORT_ID, name: "LP: Loveless" }),
      })
    })

    it("returns null when the caller does not hold the item", async () => {
      const { plugin } = setup({ hasLibraryGrant: false, hasPhysicalMedia: false })
      await expect(
        plugin.resolvePhysicalMediaItem({ roomId: ROOM, userId: "u1", mediaKey: PM_SHORT_ID }),
      ).resolves.toBeNull()
    })
  })

  describe("validateQueueRequest", () => {
    const localParams = {
      roomId: ROOM,
      userId: "u1",
      username: "U1",
      trackId: "local-1",
      mediaSourceType: "local" as const,
    }

    it("consumes one library-scope grant for a non-admin local queue when Local is restricted", async () => {
      const { plugin, inventory, api } = setup({
        hasLibraryGrant: true,
        localAccess: "restricted",
        isAdmin: false,
      })
      const result = await plugin.validateQueueRequest(localParams)
      expect(result).toEqual({ allowed: true })
      expect(inventory.removeItem).toHaveBeenCalledWith("u1", "library-grant-stack-1", 1)
      expect(api.sendUserSystemMessage).toHaveBeenCalled()
    })

    it("prefers burned CD when the track is in that playlist", async () => {
      const { plugin, inventory } = setup({
        hasLibraryGrant: true,
        hasBurnedCd: true,
        membershipPlaylistIds: ["nd-bb"],
        playlistIdBargainBin: "nd-bb",
      })
      await plugin.validateQueueRequest(localParams)
      expect(inventory.removeItem).toHaveBeenCalledWith("u1", "bb-stack-1", 1)
    })

    it("does not consume durable Physical Media", async () => {
      const { plugin, inventory } = setup({
        hasLibraryGrant: false,
        hasPhysicalMedia: true,
        membershipPlaylistIds: ["nd-lp"],
      })
      const result = await plugin.validateQueueRequest(localParams)
      expect(result).toEqual({
        allowed: true,
        pluginData: { physicalMediaFrame: { condition: "mint" } },
      })
      expect(inventory.removeItem).not.toHaveBeenCalled()
      expect(inventory.updateItemMetadata).toHaveBeenCalledWith("u1", "pm-stack-1", {
        condition: "good",
      })
    })

    it("does not consume for non-local tracks", async () => {
      const { plugin, inventory } = setup({ hasLibraryGrant: true })
      await plugin.validateQueueRequest({
        ...localParams,
        mediaSourceType: "spotify",
      })
      expect(inventory.removeItem).not.toHaveBeenCalled()
    })

    it("does not consume for room admins when wear-for-admins is off", async () => {
      const { plugin, inventory } = setup({
        hasLibraryGrant: true,
        isAdmin: true,
        physicalMediaWearForAdmins: false,
      })
      await plugin.validateQueueRequest(localParams)
      expect(inventory.removeItem).not.toHaveBeenCalled()
    })

    it("does not consume when Local is open", async () => {
      const { plugin, inventory } = setup({
        hasLibraryGrant: true,
        localAccess: "open",
      })
      await plugin.validateQueueRequest(localParams)
      expect(inventory.removeItem).not.toHaveBeenCalled()
    })

    it("rejects when the user has no grant", async () => {
      const { plugin, inventory } = setup({ hasLibraryGrant: false })
      const result = await plugin.validateQueueRequest(localParams)
      expect(result).toEqual({
        allowed: false,
        reason: LOCAL_LIBRARY_QUEUE_REJECT_REASON,
      })
      expect(inventory.removeItem).not.toHaveBeenCalled()
    })

    it("degrades mint Physical Media to good and allows the queue", async () => {
      const { plugin, inventory, api } = setup({
        hasPhysicalMedia: true,
        membershipPlaylistIds: ["nd-lp"],
      })
      const result = await plugin.validateQueueRequest(localParams)
      expect(result).toEqual({
        allowed: true,
        pluginData: { physicalMediaFrame: { condition: "mint" } },
      })
      expect(inventory.updateItemMetadata).toHaveBeenCalledWith("u1", "pm-stack-1", {
        condition: "good",
      })
      expect(api.sendUserToast).toHaveBeenCalledWith(
        ROOM,
        "u1",
        expect.objectContaining({
          title: expect.stringContaining("Good"),
          description: "It got a little dusty on playback",
          type: "info",
        }),
      )
      expect(api.sendUserSystemMessage).not.toHaveBeenCalled()
    })

    it("converts a poor record into broken media", async () => {
      const { plugin, inventory, api } = setup({
        hasPhysicalMedia: true,
        physicalMediaMetadata: { condition: "poor" },
        membershipPlaylistIds: ["nd-lp"],
      })
      const result = await plugin.validateQueueRequest(localParams)
      expect(result).toEqual({
        allowed: true,
        pluginData: { physicalMediaFrame: { condition: "poor" } },
      })
      expect(inventory.removeItem).toHaveBeenCalledWith("u1", "pm-stack-1", 1, {
        degraded: true,
      })
      expect(inventory.giveItem).toHaveBeenCalledWith(
        "u1",
        "item-shops:dusty-record",
        1,
        {
          [PHYSICAL_MEDIA_ORIGIN_KEY]: PM_DEF_ID,
          [PHYSICAL_MEDIA_ORIGIN_TITLE_KEY]: "Loveless",
        },
        "plugin",
        expect.objectContaining({
          userId: "u1",
          items: [expect.objectContaining({ itemId: "turntable-stack-1" })],
        }),
      )
      expect(api.sendUserToast).toHaveBeenCalledWith(
        ROOM,
        "u1",
        expect.objectContaining({
          title: expect.stringContaining("dusty"),
          description:
            "You can no longer queue songs from it. It's now a Dusty Record in Inventory.",
          type: "warning",
          duration: 10_000,
        }),
      )
      expect(api.sendUserSystemMessage).not.toHaveBeenCalled()
    })

    it("still queues and destroys a poor record when inventory is full", async () => {
      const { plugin, inventory, api } = setup({
        hasPhysicalMedia: true,
        physicalMediaMetadata: { condition: "poor" },
        giveItemResult: null,
        membershipPlaylistIds: ["nd-lp"],
      })
      const result = await plugin.validateQueueRequest(localParams)
      expect(result).toEqual({
        allowed: true,
        pluginData: { physicalMediaFrame: { condition: "poor" } },
      })
      expect(inventory.removeItem).toHaveBeenCalledWith("u1", "pm-stack-1", 1, {
        degraded: true,
      })
      expect(inventory.giveItem).toHaveBeenCalled()
      expect(api.sendUserToast).toHaveBeenCalledWith(
        ROOM,
        "u1",
        expect.objectContaining({
          title: expect.stringContaining("dusty"),
          description:
            "You can no longer queue songs from it. You had no room to keep the worn-out copy.",
          type: "warning",
          duration: 10_000,
        }),
      )
      expect(api.sendUserSystemMessage).not.toHaveBeenCalled()
    })

    it("wears the worst copy first when several are held", async () => {
      const { plugin, inventory } = setup({
        hasPhysicalMedia: true,
        extraPhysicalMedia: [
          physicalMediaStack({
            itemId: "pm-mint",
            metadata: { condition: "mint" },
          }),
          physicalMediaStack({
            itemId: "pm-poor",
            metadata: { condition: "poor" },
          }),
        ],
        membershipPlaylistIds: ["nd-lp"],
      })
      await plugin.validateQueueRequest(localParams)
      expect(inventory.removeItem).toHaveBeenCalledWith("u1", "pm-poor", 1, {
        degraded: true,
      })
      expect(inventory.updateItemMetadata).not.toHaveBeenCalled()
    })

    it("wears admin records by default", async () => {
      const { plugin, inventory } = setup({
        hasPhysicalMedia: true,
        isAdmin: true,
        membershipPlaylistIds: ["nd-lp"],
      })
      await plugin.validateQueueRequest(localParams)
      expect(inventory.updateItemMetadata).toHaveBeenCalled()
    })

    it("does not wear admin records when physicalMediaWearForAdmins is false", async () => {
      const { plugin, inventory } = setup({
        hasPhysicalMedia: true,
        isAdmin: true,
        physicalMediaWearForAdmins: false,
        membershipPlaylistIds: ["nd-lp"],
      })
      await plugin.validateQueueRequest(localParams)
      expect(inventory.updateItemMetadata).not.toHaveBeenCalled()
      expect(inventory.removeItem).not.toHaveBeenCalled()
    })

    it("never wears in unrestricted rooms", async () => {
      const { plugin, inventory } = setup({
        hasPhysicalMedia: true,
        localAccess: "open",
        membershipPlaylistIds: ["nd-lp"],
      })
      await plugin.validateQueueRequest(localParams)
      expect(inventory.updateItemMetadata).not.toHaveBeenCalled()
    })

    it("never wears scope: library grants", async () => {
      const { plugin, inventory } = setup({
        hasLibraryGrant: true,
        membershipPlaylistIds: ["nd-lp"],
      })
      await plugin.validateQueueRequest(localParams)
      expect(inventory.updateItemMetadata).not.toHaveBeenCalled()
      expect(inventory.removeItem).toHaveBeenCalledWith("u1", "library-grant-stack-1", 1)
    })

    it("rejects a second queue after the last copy converts", async () => {
      const { plugin } = setup({
        hasPhysicalMedia: true,
        physicalMediaMetadata: { condition: "poor" },
        membershipPlaylistIds: ["nd-lp"],
      })
      const first = await plugin.validateQueueRequest(localParams)
      expect(first).toEqual({
        allowed: true,
        pluginData: { physicalMediaFrame: { condition: "poor" } },
      })
      const second = await plugin.validateQueueRequest(localParams)
      expect(second).toEqual({
        allowed: false,
        reason: LOCAL_LIBRARY_QUEUE_REJECT_REASON,
      })
    })

    it("allows an admin to queue a catalog track no held record covers", async () => {
      const { plugin, inventory } = setup({
        isAdmin: true,
        hasPhysicalMedia: true,
        membershipPlaylistIds: [],
      })
      const result = await plugin.validateQueueRequest(localParams)
      expect(result).toEqual({ allowed: true })
      expect(inventory.updateItemMetadata).not.toHaveBeenCalled()
      expect(inventory.removeItem).not.toHaveBeenCalled()
    })

    it("allows an admin with wear on and an empty shelf", async () => {
      const { plugin } = setup({ isAdmin: true })
      const result = await plugin.validateQueueRequest(localParams)
      expect(result).toEqual({ allowed: true })
    })

    it("allows an admin with wear off even with an empty shelf", async () => {
      const { plugin } = setup({
        isAdmin: true,
        physicalMediaWearForAdmins: false,
      })
      const result = await plugin.validateQueueRequest(localParams)
      expect(result).toEqual({ allowed: true })
    })

    it("rejects a CD with no playback device", async () => {
      const { plugin } = setup({
        extraItems: [cdStack()],
        extraDerivedPhysicalMedia: [DERIVED_CD],
        extraPlaylistMap: { [CD_SHORT_ID]: "nd-cd" },
        membershipPlaylistIds: ["nd-cd"],
        hasPlaybackDevice: false,
      })
      const result = await plugin.validateQueueRequest(localParams)
      expect(result).toEqual({
        allowed: false,
        reason: PLAYBACK_DEVICE_MISSING_REASON,
      })
    })

    it("allows a CD when the user holds a CD Player, and the CD degrades", async () => {
      const { plugin, inventory } = setup({
        extraItems: [cdStack(), cdPlayerStack()],
        extraDerivedPhysicalMedia: [DERIVED_CD],
        extraPlaylistMap: { [CD_SHORT_ID]: "nd-cd" },
        membershipPlaylistIds: ["nd-cd"],
        hasPlaybackDevice: false,
      })
      const result = await plugin.validateQueueRequest(localParams)
      expect(result).toEqual({
        allowed: true,
        pluginData: { physicalMediaFrame: { condition: "mint" } },
      })
      expect(inventory.updateItemMetadata).toHaveBeenCalledWith("u1", "cd-stack-1", {
        condition: "good",
      })
    })

    it("allows a CD on a Hifi CD Player without wearing", async () => {
      const { plugin, inventory } = setup({
        extraItems: [cdStack(), hifiCdPlayerStack()],
        extraDerivedPhysicalMedia: [DERIVED_CD],
        extraPlaylistMap: { [CD_SHORT_ID]: "nd-cd" },
        membershipPlaylistIds: ["nd-cd"],
        hasPlaybackDevice: false,
      })
      const result = await plugin.validateQueueRequest(localParams)
      expect(result).toEqual({ allowed: true })
      expect(inventory.updateItemMetadata).not.toHaveBeenCalled()
      expect(inventory.removeItem).not.toHaveBeenCalled()
    })

    it("allows an LP on a Hifi Turntable without wearing", async () => {
      const { plugin, inventory } = setup({
        hasPhysicalMedia: true,
        membershipPlaylistIds: ["nd-lp"],
        hasPlaybackDevice: false,
        extraItems: [hifiTurntableStack()],
      })
      const result = await plugin.validateQueueRequest(localParams)
      expect(result).toEqual({ allowed: true })
      expect(inventory.updateItemMetadata).not.toHaveBeenCalled()
      expect(inventory.removeItem).not.toHaveBeenCalled()
    })

    it("allows a cassette on a Hifi Tape Deck without wearing", async () => {
      const { plugin, inventory } = setup({
        extraItems: [tapeStack(), hifiTapeDeckStack()],
        extraDerivedPhysicalMedia: [DERIVED_TAPE],
        extraPlaylistMap: { [TAPE_SHORT_ID]: "nd-tape" },
        membershipPlaylistIds: ["nd-tape"],
        hasPlaybackDevice: false,
      })
      const result = await plugin.validateQueueRequest(localParams)
      expect(result).toEqual({ allowed: true })
      expect(inventory.updateItemMetadata).not.toHaveBeenCalled()
      expect(inventory.removeItem).not.toHaveBeenCalled()
    })

    it("skips wear when a hifi device covers one of several matching formats", async () => {
      const { plugin, inventory } = setup({
        hasPhysicalMedia: true,
        membershipPlaylistIds: ["nd-lp", "nd-cd"],
        hasPlaybackDevice: false,
        extraPhysicalMedia: [cdStack()],
        extraDerivedPhysicalMedia: [DERIVED_CD],
        extraPlaylistMap: { [CD_SHORT_ID]: "nd-cd" },
        extraItems: [hifiTurntableStack(), cdPlayerStack()],
      })
      const result = await plugin.validateQueueRequest(localParams)
      expect(result).toEqual({ allowed: true })
      expect(inventory.updateItemMetadata).not.toHaveBeenCalled()
      expect(inventory.removeItem).not.toHaveBeenCalled()
    })

    it("rejects a CD when the user only holds a Turntable", async () => {
      const { plugin } = setup({
        extraItems: [cdStack(), turntableStack()],
        extraDerivedPhysicalMedia: [DERIVED_CD],
        extraPlaylistMap: { [CD_SHORT_ID]: "nd-cd" },
        membershipPlaylistIds: ["nd-cd"],
        hasPlaybackDevice: false,
      })
      const result = await plugin.validateQueueRequest(localParams)
      expect(result).toEqual({
        allowed: false,
        reason: PLAYBACK_DEVICE_MISSING_REASON,
      })
    })

    it("rejects a CD when the user only holds a Hifi Turntable", async () => {
      const { plugin } = setup({
        extraItems: [cdStack(), hifiTurntableStack()],
        extraDerivedPhysicalMedia: [DERIVED_CD],
        extraPlaylistMap: { [CD_SHORT_ID]: "nd-cd" },
        membershipPlaylistIds: ["nd-cd"],
        hasPlaybackDevice: false,
      })
      const result = await plugin.validateQueueRequest(localParams)
      expect(result).toEqual({
        allowed: false,
        reason: PLAYBACK_DEVICE_MISSING_REASON,
      })
    })

    it("wears the LP, not the CD, when both copies are held with only a Turntable", async () => {
      const { plugin, inventory } = setup({
        hasPhysicalMedia: true,
        extraPhysicalMedia: [cdStack()],
        extraDerivedPhysicalMedia: [DERIVED_CD],
        extraPlaylistMap: { [CD_SHORT_ID]: "nd-cd" },
        membershipPlaylistIds: ["nd-lp", "nd-cd"],
      })
      const result = await plugin.validateQueueRequest(localParams)
      expect(result).toEqual({
        allowed: true,
        pluginData: { physicalMediaFrame: { condition: "mint" } },
      })
      expect(inventory.updateItemMetadata).toHaveBeenCalledWith("u1", "pm-stack-1", {
        condition: "good",
      })
      expect(inventory.updateItemMetadata).not.toHaveBeenCalledWith(
        "u1",
        "cd-stack-1",
        expect.anything(),
      )
    })

    describe("shared playback (the trip van, ADR 0223)", () => {
      function cdWithoutDevice() {
        return setup({
          extraItems: [cdStack()],
          extraDerivedPhysicalMedia: [DERIVED_CD],
          extraPlaylistMap: { [CD_SHORT_ID]: "nd-cd" },
          membershipPlaylistIds: ["nd-cd"],
          hasPlaybackDevice: false,
        })
      }
      const shopAccess = (plugin: ItemShopsPlugin) => plugin.capabilities.shopAccess!

      it("queues a CD with no device while the van plays CDs, and the CD wears", async () => {
        const { plugin, inventory } = cdWithoutDevice()
        await shopAccess(plugin).setSharedPlayback("road-trip", { formats: ["CD"] })
        expect(await plugin.validateQueueRequest(localParams)).toEqual({
          allowed: true,
          pluginData: { physicalMediaFrame: { condition: "mint" } },
        })
        expect(inventory.updateItemMetadata).toHaveBeenCalledWith("u1", "cd-stack-1", {
          condition: "good",
        })
      })

      it("skips wear when the van is gentle", async () => {
        const { plugin, inventory } = cdWithoutDevice()
        await shopAccess(plugin).setSharedPlayback("road-trip", { formats: ["CD"], gentle: true })
        expect(await plugin.validateQueueRequest(localParams)).toEqual({ allowed: true })
        expect(inventory.updateItemMetadata).not.toHaveBeenCalled()
      })

      it("still rejects a format the van doesn't play, and rejects again once cleared", async () => {
        const { plugin } = cdWithoutDevice()
        const rejected = { allowed: false, reason: PLAYBACK_DEVICE_MISSING_REASON }
        await shopAccess(plugin).setSharedPlayback("road-trip", { formats: ["LP"] })
        expect(await plugin.validateQueueRequest(localParams)).toEqual(rejected)
        await shopAccess(plugin).setSharedPlayback("road-trip", { formats: ["CD"] })
        await shopAccess(plugin).setSharedPlayback("road-trip", { formats: [] })
        expect(await plugin.validateQueueRequest(localParams)).toEqual(rejected)
      })

      it("unions owners, and clearing one leaves the other", async () => {
        const { plugin } = cdWithoutDevice()
        await shopAccess(plugin).setSharedPlayback("road-trip", { formats: ["LP"] })
        await shopAccess(plugin).setSharedPlayback("jukebox-bar", { formats: ["CD"] })
        expect(await plugin.validateQueueRequest(localParams)).toMatchObject({ allowed: true })
        await shopAccess(plugin).setSharedPlayback("road-trip", { formats: [] })
        expect(await plugin.validateQueueRequest(localParams)).toMatchObject({ allowed: true })
      })

      it("still requires owning the record", async () => {
        const { plugin } = setup({ hasLibraryGrant: false, hasPlaybackDevice: false })
        await shopAccess(plugin).setSharedPlayback("road-trip", { formats: ["CD", "LP"] })
        expect(await plugin.validateQueueRequest(localParams)).toEqual({
          allowed: false,
          reason: LOCAL_LIBRARY_QUEUE_REJECT_REASON,
        })
      })
    })

    it("allows a library-scope grant with no playback device", async () => {
      const { plugin, inventory } = setup({
        hasLibraryGrant: true,
        hasPlaybackDevice: false,
      })
      const result = await plugin.validateQueueRequest(localParams)
      expect(result).toEqual({ allowed: true })
      expect(inventory.removeItem).toHaveBeenCalledWith("u1", "library-grant-stack-1", 1)
    })

    it("allows an admin with wear off and no device", async () => {
      const { plugin, inventory } = setup({
        hasPhysicalMedia: true,
        isAdmin: true,
        physicalMediaWearForAdmins: false,
        hasPlaybackDevice: false,
      })
      const result = await plugin.validateQueueRequest(localParams)
      expect(result).toEqual({ allowed: true })
      expect(inventory.updateItemMetadata).not.toHaveBeenCalled()
    })
  })

  describe("giveItemToUsers", () => {
    it("refuses library grants off-bridge", async () => {
      const { plugin } = setup({ playbackControllerId: "spotify", hasLibraryGrant: true })
      const result = await plugin.executeAction("giveItemToUsers", undefined, {
        itemShortId: LIBRARY_GRANT_SHORT_ID,
        userId: "u1",
      })
      expect(result.success).toBe(false)
      expect(result.message).toMatch(/media bridge/i)
    })

    it("grants a library-scope item in a bridge room", async () => {
      const { plugin, inventory, api } = setup({
        playbackControllerId: "bridge",
        hasLibraryGrant: true,
      })
      const result = await plugin.executeAction("giveItemToUsers", undefined, {
        itemShortId: LIBRARY_GRANT_SHORT_ID,
        userId: "u1",
      })
      expect(result.success).toBe(true)
      expect(inventory.giveItem).toHaveBeenCalled()
      expect(api.sendUserSystemMessage).toHaveBeenCalledWith(
        ROOM,
        "u1",
        "You received Library Pass from a mysterious and benevolent presence.",
        { type: "alert", status: "info" },
      )
    })

    it("does not notify when the grant fails", async () => {
      const { plugin, api } = setup({
        playbackControllerId: "bridge",
        hasLibraryGrant: true,
        giveItemResult: null,
      })
      const result = await plugin.executeAction("giveItemToUsers", undefined, {
        itemShortId: LIBRARY_GRANT_SHORT_ID,
        userId: "u1",
      })
      expect(result.success).toBe(false)
      expect(api.sendUserSystemMessage).not.toHaveBeenCalled()
    })

    it("notifies each recipient when granting to everyone", async () => {
      const { plugin, api } = setup({ playbackControllerId: "bridge" })
      vi.mocked(api.getUsers).mockResolvedValue([
        { userId: "u1", username: "U1" },
        { userId: "u2", username: "U2" },
      ] as never)
      const result = await plugin.executeAction("giveItemToUsers", undefined, {
        itemShortId: "cold-beer",
        userId: "__all__",
      })
      expect(result.success).toBe(true)
      expect(api.sendUserSystemMessage).toHaveBeenCalledTimes(2)
      expect(api.sendUserSystemMessage).toHaveBeenCalledWith(
        ROOM,
        "u1",
        "You received Cold Beer from a mysterious and benevolent presence.",
        { type: "alert", status: "info" },
      )
      expect(api.sendUserSystemMessage).toHaveBeenCalledWith(
        ROOM,
        "u2",
        "You received Cold Beer from a mysterious and benevolent presence.",
        { type: "alert", status: "info" },
      )
    })

    it("give-item picker is a combobox and omits catalog-mode album SKUs", () => {
      const { plugin } = setup({ hasPhysicalMedia: true })
      const albumShortId = physicalMediaAlbumShortId("catalog-album")
      const localLibrary = (
        plugin as unknown as {
          localLibrary: {
            derivedPhysicalMedia: ItemCatalogEntry[]
            derivedAlbumMap: Record<string, string>
            applyConfig: (g: typeof DEFAULT_LOCAL_LIBRARY_GRANTS) => unknown
          }
        }
      ).localLibrary
      localLibrary.derivedPhysicalMedia = [
        {
          definition: {
            shortId: albumShortId,
            name: "CD: Catalog",
            description: "",
            icon: "Disc",
            artworkFrame: "jewel-case",
            stackable: true,
            maxStack: 1,
            tradeable: true,
            consumable: false,
            coinValue: 10,
            rarity: "common",
            slotPool: "collection",
          },
          localLibraryGrant: {
            scope: "album",
            albumKey: albumShortId,
            redemption: "durable",
          },
        },
      ]
      localLibrary.derivedAlbumMap = { [albumShortId]: "catalog-album" }
      localLibrary.applyConfig(DEFAULT_LOCAL_LIBRARY_GRANTS)

      const schema = plugin.getConfigSchema()
      const give = schema.layout.find(
        (el) => typeof el === "object" && "action" in el && el.action === "giveItemToUsers",
      ) as { formFields?: { name: string; type: string; options?: { value: string }[] }[] }
      const field = give.formFields?.find((f) => f.name === "itemShortId")
      expect(field?.type).toBe("combobox")
      expect(field?.options?.some((o) => o.value === albumShortId)).toBe(false)
      expect(field?.options?.some((o) => o.value === "cold-beer")).toBe(true)
    })
  })
})
