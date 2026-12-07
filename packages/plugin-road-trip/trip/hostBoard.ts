import type { TripMap } from "@repo/road-trip-map"
import type { TripState } from "./state"

/**
 * Admin roster for host layer / key controls (ADR 0257). Pure: same shape as
 * the trip sim's `layers()` / `keyItems()`, plus whether the machines will
 * accept a move. Never projected onto the public TripStore.
 */

export type HostBoardLayer = {
  id: string
  name: string
  icon: string
  unlocked: boolean
}

export type HostBoardKeyItem = {
  id: string
  name: string
  icon: string
  held: boolean
}

export type HostBoard = {
  layers: HostBoardLayer[]
  keyItems: HostBoardKeyItem[]
  /** True only while the trip is `loaded` or `driving` (layer / key machines). */
  canEdit: boolean
}

export function hostBoardCanEdit(state: TripState | null): boolean {
  return state?.status === "loaded" || state?.status === "driving"
}

export function buildHostBoard(state: TripState | null, map: TripMap | null): HostBoard {
  if (!state || !map) {
    return { layers: [], keyItems: [], canEdit: false }
  }
  return {
    layers: (map.layers ?? []).map((layer) => ({
      id: layer.id,
      name: layer.name,
      icon: layer.icon,
      unlocked: state.layers[layer.id]?.phase === "unlocked",
    })),
    keyItems: (map.keyItems ?? []).map((key) => ({
      id: key.id,
      name: key.name,
      icon: key.icon,
      held: state.keyItems[key.id] !== undefined,
    })),
    canEdit: hostBoardCanEdit(state),
  }
}
