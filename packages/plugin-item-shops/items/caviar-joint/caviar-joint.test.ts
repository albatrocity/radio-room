import { describe, expect, test, vi } from "vitest"
import { userFactory } from "@repo/factories"
import {
  INTERFACE_BLUR_FLAG,
  INTERFACE_GROOVE_FLAG,
  INTERFACE_SATURATE_FLAG,
} from "@repo/plugin-base"
import { caviarJoint } from "./index"
import {
  createMockDefinition,
  createMockDeps,
  invokeUse,
  stubRoomUsers,
} from "../shared/testHelpers"

describe("caviarJoint", () => {
  test("applies saturate x3, blur x1, and groove x1 in one 5-minute modifier", async () => {
    const deps = createMockDeps()
    const actor = userFactory.build()
    stubRoomUsers(deps, [actor])
    const def = createMockDefinition(caviarJoint.shortId, {
      name: caviarJoint.catalogEntry.definition.name,
      icon: caviarJoint.catalogEntry.definition.icon,
    })

    const result = await invokeUse(caviarJoint, deps, actor.userId, def)

    expect(result.success).toBe(true)
    expect(deps.game.applyTimedModifier).toHaveBeenCalledTimes(1)
    expect(deps.game.applyTimedModifier).toHaveBeenCalledWith(
      actor.userId,
      300_000,
      expect.objectContaining({
        name: "caviar_joint",
        effects: [
          expect.objectContaining({
            type: "flag",
            name: INTERFACE_SATURATE_FLAG,
            value: true,
            intent: "positive",
          }),
          expect.objectContaining({
            type: "flag",
            name: INTERFACE_SATURATE_FLAG,
            value: true,
          }),
          expect.objectContaining({
            type: "flag",
            name: INTERFACE_SATURATE_FLAG,
            value: true,
          }),
          expect.objectContaining({
            type: "flag",
            name: INTERFACE_BLUR_FLAG,
            value: true,
            intent: "negative",
          }),
          expect.objectContaining({
            type: "flag",
            name: INTERFACE_GROOVE_FLAG,
            value: true,
            intent: "negative",
          }),
        ],
      }),
      actor.userId,
    )
  })

  test("fails when target user is not in room", async () => {
    const deps = createMockDeps()
    const actor = userFactory.build()
    const target = userFactory.build({ userId: "target-u1" })
    stubRoomUsers(deps, [actor])
    const def = createMockDefinition("caviar-joint")

    const result = await invokeUse(caviarJoint, deps, actor.userId, def, {
      targetUserId: target.userId,
    })

    expect(result.success).toBe(false)
    expect(result.message).toContain("not in this room")
    expect(deps.game.applyTimedModifier).not.toHaveBeenCalled()
  })

  test("reports defense_blocked", async () => {
    const deps = createMockDeps()
    const actor = userFactory.build()
    stubRoomUsers(deps, [actor])
    vi.mocked(deps.game.applyTimedModifier).mockResolvedValue({
      ok: false,
      reason: "defense_blocked",
      blockingItemName: "Warranty",
    })
    const def = createMockDefinition("caviar-joint")

    const result = await invokeUse(caviarJoint, deps, actor.userId, def)

    expect(result.success).toBe(false)
    expect(result.message).toContain("Warranty")
  })
})
