import { describe, expect, it } from "vitest"
import { applyTextEffects } from "@repo/plugin-base"
import { USER_EFFECT_CATALOG, USER_EFFECT_KINDS } from "@repo/road-trip-map"
import { TEXT_EFFECT_KINDS } from "../index"

/**
 * Road Trip's `apply-effect` outcome (ADR 0249) sets the same flags these
 * items set on use. Keep its catalog and this pipeline in step.
 */
describe("Road Trip text effects", () => {
  const textKinds = USER_EFFECT_KINDS.filter((k) => USER_EFFECT_CATALOG[k].group === "text")
  const sample = "Zoo, pickle cadet eel lil 1! hello there friends"

  it.each(textKinds)("%s's flag changes a chat message", (kind) => {
    const { flag, maxStacks } = USER_EFFECT_CATALOG[kind]
    const out = applyTextEffects(sample, { [flag]: maxStacks }, TEXT_EFFECT_KINDS)
    expect(out).not.toBeNull()
    expect(
      out!.content !== sample || (out!.contentSegments ?? []).some((s) => (s.effects ?? []).length > 0),
    ).toBe(true)
  })

  it("covers every item text effect keyed by a single flag", () => {
    const covered = new Set(textKinds.map((k) => USER_EFFECT_CATALOG[k].flag))
    const itemFlags = TEXT_EFFECT_KINDS.flatMap((k) =>
      typeof k.activeWhen === "string" ? [k.activeWhen] : [],
    )
    expect(itemFlags.filter((flag) => !covered.has(flag))).toEqual([])
  })
})
