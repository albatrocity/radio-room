import { vanPart } from "@repo/road-trip-map"
import type { TripEffect } from "./helpers"
import type { TripLogEvent, TripState } from "./state"

type Acc = { next: TripState; log: TripLogEvent[]; effects: TripEffect[] }

type Installer = { userId: string; name: string }

/**
 * Fit a part into its slot (ADR 0260 / D20). Shared by traveler item use and
 * `install-part` outcomes. Same part already installed → null.
 */
export function applyInstallPart(
  state: TripState,
  partId: string,
  installer: Installer,
  now: number,
): Acc | null {
  const part = vanPart(partId)
  if (!part) return null
  const current = state.parts[part.slot]
  if (current?.partId === partId) return null
  const replaced = current ? vanPart(current.partId)?.name : undefined
  return {
    next: {
      ...state,
      parts: {
        ...state.parts,
        [part.slot]: { partId, userId: installer.userId, name: installer.name, at: now },
      },
    },
    log: [
      {
        kind: "part-installed",
        partId,
        slot: part.slot,
        userId: installer.userId,
        name: installer.name,
        ...(replaced ? { replaced } : {}),
      },
    ],
    effects: [
      {
        type: "sign",
        variant: "success",
        icon: part.emoji,
        title: `${installer.name} ${part.installed}`,
        body: replaced ? `Out with the ${replaced}. ${part.description}` : part.description,
      },
    ],
  }
}

/**
 * Clear a part from its slot when that exact part is installed (ADR 0260).
 * Wrong part or empty slot → null.
 */
export function applyRemovePart(
  state: TripState,
  partId: string,
  remover: Installer,
  _now: number,
): Acc | null {
  const part = vanPart(partId)
  if (!part) return null
  const current = state.parts[part.slot]
  if (!current || current.partId !== partId) return null
  const parts = { ...state.parts }
  delete parts[part.slot]
  return {
    next: { ...state, parts },
    log: [
      {
        kind: "part-removed",
        partId,
        slot: part.slot,
        userId: remover.userId,
        name: remover.name,
      },
    ],
    effects: [
      {
        type: "sign",
        variant: "info",
        icon: part.emoji,
        title: `${remover.name} removed the ${part.name}`,
        body: part.description,
      },
    ],
  }
}
