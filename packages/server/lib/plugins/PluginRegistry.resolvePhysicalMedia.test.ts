import { describe, expect, it, vi } from "vitest"
import type { Plugin } from "@repo/types"
import { PluginLifecycleImpl } from "./PluginLifecycle"
import { PluginRegistry } from "./PluginRegistry"

function seedRoomPlugin(registry: PluginRegistry, plugin: Plugin): void {
  const roomPlugins = (registry as unknown as { roomPlugins: Map<string, Map<string, unknown>> })
    .roomPlugins
  roomPlugins.set("room1", new Map([[plugin.name, { plugin, lifecycle: new PluginLifecycleImpl() }]]))
}

describe("PluginRegistry.resolvePhysicalMediaItem", () => {
  it("keeps a non-local album sourceId through normalization", async () => {
    const registry = new PluginRegistry({} as never, {} as never)
    seedRoomPlugin(registry, {
      name: "item-shops",
      version: "1.0.0",
      register: vi.fn(),
      cleanup: vi.fn(),
      resolvePhysicalMediaItem: async () => ({
        kind: "album",
        albumId: "7ddhrJqVCguGmLhvffzxkA",
        sourceId: "spotify",
        item: { mediaKey: "pm-spotify-tape-7ddhrJqVCguGmLhvffzxkA", name: "TAPE: Why Not Me" },
      }),
    } satisfies Plugin)

    const resolved = await registry.resolvePhysicalMediaItem({
      roomId: "room1",
      userId: "u1",
      mediaKey: "pm-spotify-tape-7ddhrJqVCguGmLhvffzxkA",
    })

    expect(resolved).toEqual({
      kind: "album",
      albumId: "7ddhrJqVCguGmLhvffzxkA",
      sourceId: "spotify",
      item: { mediaKey: "pm-spotify-tape-7ddhrJqVCguGmLhvffzxkA", name: "TAPE: Why Not Me" },
    })
  })

  it("leaves a local album without a sourceId", async () => {
    const registry = new PluginRegistry({} as never, {} as never)
    seedRoomPlugin(registry, {
      name: "item-shops",
      version: "1.0.0",
      register: vi.fn(),
      cleanup: vi.fn(),
      resolvePhysicalMediaItem: async () => ({
        kind: "album",
        albumId: "nd-1",
        item: { mediaKey: "pm-local-lp-nd-1", name: "LP: Harvest" },
      }),
    } satisfies Plugin)

    const resolved = await registry.resolvePhysicalMediaItem({
      roomId: "room1",
      userId: "u1",
      mediaKey: "pm-local-lp-nd-1",
    })

    expect(resolved).toEqual({
      kind: "album",
      albumId: "nd-1",
      item: { mediaKey: "pm-local-lp-nd-1", name: "LP: Harvest" },
    })
  })
})
