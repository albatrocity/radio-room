import { describe, expect, it } from "vitest"
import { userFactory } from "@repo/factories"
import { applyTextEffects, INTERFACE_BLUR_FLAG, INTERFACE_GROOVE_FLAG } from "@repo/plugin-base"
import {
  createMockDefinition,
  createMockDeps,
  expectApplyTimedModifierForPedal,
  invokeUse,
  stubRoomUsers,
} from "./shared/testHelpers"
import { ITEM_CATALOG, TEXT_EFFECT_KINDS, items } from "./index"
import { SHOP_CATALOG } from "../shops"
import { GROW_FLAG, JOKER_FLAG } from "./textEffects/flags"

const DRINKS = [
  items.margarita,
  items.tequilaShot,
  items.whiskeyShot,
  items.ginAndTonic,
  items.rumplemintzShot,
  items.redWine,
  items.martini,
  items.draftBeer,
]

const THREE_MIN_MS = 180_000
const TWO_MIN_MS = 120_000

describe("road trip drinks", () => {
  it("are in the catalog but in no catalog shop", () => {
    const catalogIds = new Set(ITEM_CATALOG.map((entry) => entry.definition.shortId))
    const listed = new Set(
      SHOP_CATALOG.flatMap((shop) => shop.availableItems.map((a) => a.shortId)),
    )
    for (const drink of DRINKS) {
      expect(catalogIds.has(drink.shortId)).toBe(true)
      expect(listed.has(drink.shortId)).toBe(false)
    }
  })

  it.each([
    { item: items.margarita, modifierName: "margarita", durationMs: THREE_MIN_MS },
    { item: items.ginAndTonic, modifierName: "gin_and_tonic", durationMs: THREE_MIN_MS },
    { item: items.redWine, modifierName: "red_wine", durationMs: THREE_MIN_MS },
    { item: items.draftBeer, modifierName: "draft_beer", durationMs: TWO_MIN_MS },
  ])("$item.shortId applies groovy sway", async ({ item, modifierName, durationMs }) => {
    const deps = createMockDeps()
    const actor = userFactory.build()
    stubRoomUsers(deps, [actor])
    const def = createMockDefinition(item.shortId, {
      name: item.catalogEntry.definition.name,
      icon: item.catalogEntry.definition.icon,
    })

    const result = await invokeUse(item, deps, actor.userId, def)

    expect(result.success).toBe(true)
    expectApplyTimedModifierForPedal(deps, actor.userId, {
      modifierName,
      flag: INTERFACE_GROOVE_FLAG,
      intent: "negative",
      durationMs,
    })
  })

  it.each([
    { item: items.tequilaShot, modifierName: "tequila_shot" },
    { item: items.whiskeyShot, modifierName: "whiskey_shot" },
  ])("$item.shortId applies groovy sway and larger text", async ({ item, modifierName }) => {
    const deps = createMockDeps()
    const actor = userFactory.build()
    stubRoomUsers(deps, [actor])
    const def = createMockDefinition(item.shortId, {
      name: item.catalogEntry.definition.name,
      icon: item.catalogEntry.definition.icon,
    })

    const result = await invokeUse(item, deps, actor.userId, def)

    expect(result.success).toBe(true)
    expect(deps.game.applyTimedModifier).toHaveBeenCalledWith(
      actor.userId,
      THREE_MIN_MS,
      expect.objectContaining({
        name: modifierName,
        effects: [
          expect.objectContaining({
            type: "flag",
            name: INTERFACE_GROOVE_FLAG,
            value: true,
            intent: "negative",
          }),
          expect.objectContaining({
            type: "flag",
            name: GROW_FLAG,
            value: true,
            intent: "positive",
          }),
        ],
      }),
      actor.userId,
    )
  })

  it("Rumplemintz Shot applies groovy sway x2 and joker font", async () => {
    const deps = createMockDeps()
    const actor = userFactory.build()
    stubRoomUsers(deps, [actor])
    const def = createMockDefinition(items.rumplemintzShot.shortId, {
      name: items.rumplemintzShot.catalogEntry.definition.name,
      icon: items.rumplemintzShot.catalogEntry.definition.icon,
    })

    const result = await invokeUse(items.rumplemintzShot, deps, actor.userId, def)

    expect(result.success).toBe(true)
    expect(deps.game.applyTimedModifier).toHaveBeenCalledWith(
      actor.userId,
      THREE_MIN_MS,
      expect.objectContaining({
        name: "rumplemintz_shot",
        effects: [
          expect.objectContaining({
            type: "flag",
            name: INTERFACE_GROOVE_FLAG,
            value: true,
            intent: "negative",
          }),
          expect.objectContaining({
            type: "flag",
            name: INTERFACE_GROOVE_FLAG,
            value: true,
          }),
          expect.objectContaining({
            type: "flag",
            name: JOKER_FLAG,
            value: true,
            intent: "negative",
          }),
        ],
      }),
      actor.userId,
    )
  })

  it("Rumplemintz Shot's joker flag paints comic sans via the shared text effect", () => {
    const result = applyTextEffects("hello there", { [JOKER_FLAG]: 1 }, TEXT_EFFECT_KINDS)
    const words = result?.contentSegments.filter((s) => s.text.trim()) ?? []
    expect(words.length).toBeGreaterThan(0)
    expect(
      words.every((s) => s.effects?.some((e) => e.type === "font" && e.value === "comicSans")),
    ).toBe(true)
  })

  it("Martini applies groovy sway x2 and interface blur", async () => {
    const deps = createMockDeps()
    const actor = userFactory.build()
    stubRoomUsers(deps, [actor])
    const def = createMockDefinition(items.martini.shortId, {
      name: items.martini.catalogEntry.definition.name,
      icon: items.martini.catalogEntry.definition.icon,
    })

    const result = await invokeUse(items.martini, deps, actor.userId, def)

    expect(result.success).toBe(true)
    expect(deps.game.applyTimedModifier).toHaveBeenCalledWith(
      actor.userId,
      THREE_MIN_MS,
      expect.objectContaining({
        name: "martini",
        effects: [
          expect.objectContaining({
            type: "flag",
            name: INTERFACE_GROOVE_FLAG,
            value: true,
            intent: "negative",
          }),
          expect.objectContaining({
            type: "flag",
            name: INTERFACE_GROOVE_FLAG,
            value: true,
          }),
          expect.objectContaining({
            type: "flag",
            name: INTERFACE_BLUR_FLAG,
            value: true,
            intent: "negative",
          }),
        ],
      }),
      actor.userId,
    )
  })
})
