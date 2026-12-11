import { useSyncExternalStore } from "react"
import { TripSimRoom, type SimShops, type TripSimRoomCheckpoint } from "@repo/plugin-road-trip/sim"
import {
  ROAD_TRIP_PLUGIN_NAME,
  roadTripItemId,
  tripKeyItemDefinitions,
  tripMapItemDefinitions,
  type TripMapInput,
} from "@repo/road-trip-map"
import type { OpenRoomShopRequest, ShopAccessCapability } from "@repo/types"
import { STUDIO_ROOM_ID } from "../studio/constants"
import { getStudio } from "../studio/studioEnvironment"
import { startStudioGameSession } from "../studio/studioActions"
import { isMapsMode } from "../studio/studioMode"
import { postTripSim } from "./tripSimBridge"

export const AUTO_PACES = [1, 1.5, 2, 4, 8] as const
const AUTO_TICK_MS = 250

/**
 * The loaded trip simulation, kept outside React so it survives switching
 * studio pages. Locally, every committed change is published to studio-bridge.
 */
let room: TripSimRoom | null = null
let checkpoints: TripSimRoomCheckpoint[] = []
let autoPlaying = false
let autoPace: number = 1
let autoSimNow: number | null = null
let autoLastWall = 0
let autoTimer: ReturnType<typeof setInterval> | null = null
let version = 0
const listeners = new Set<() => void>()

function bridgeUrl(): string {
  return import.meta.env.VITE_STUDIO_BRIDGE_URL ?? "http://127.0.0.1:3099"
}

function notifyLocal(): void {
  version++
  for (const listener of listeners) listener()
}

function notify(): void {
  notifyLocal()
  if (isMapsMode()) return
  void postTripSim(bridgeUrl(), STUDIO_ROOM_ID, room ? room.snapshot() : null)
}

function stopAutoTimer(): void {
  if (autoTimer !== null) {
    clearInterval(autoTimer)
    autoTimer = null
  }
}

export function pauseAutoPlay(): void {
  if (!autoPlaying && autoSimNow === null) return
  stopAutoTimer()
  autoPlaying = false
  autoSimNow = null
  notifyLocal()
}

function tickAutoPlay(): void {
  if (!autoPlaying || !room || room.state.status !== "driving") {
    pauseAutoPlay()
    return
  }
  const next = room.peekNext()
  if (!next) {
    pauseAutoPlay()
    return
  }
  const nowWall = Date.now()
  const deltaWall = Math.max(0, nowWall - autoLastWall)
  autoLastWall = nowWall
  const projected = (autoSimNow ?? room.sim.now) + deltaWall * autoPace
  if (projected >= next.at) {
    const checkpoint = room.capture()
    const beforeVersion = room.version
    room.step()
    if (room.version !== beforeVersion) checkpoints.push(checkpoint)
    autoSimNow = room.sim.now
    if (room.state.status !== "driving" || !room.peekNext()) {
      stopAutoTimer()
      autoPlaying = false
      autoSimNow = null
    }
    notify()
    return
  }
  autoSimNow = projected
  notifyLocal()
}

export function startAutoPlay(): void {
  if (autoPlaying || !room || room.state.status !== "driving" || !room.peekNext()) return
  autoPlaying = true
  autoSimNow = room.sim.now
  autoLastWall = Date.now()
  stopAutoTimer()
  autoTimer = setInterval(tickAutoPlay, AUTO_TICK_MS)
  notifyLocal()
}

export function toggleAutoPlay(): void {
  if (autoPlaying) pauseAutoPlay()
  else startAutoPlay()
}

export function setAutoPace(pace: number): void {
  if (!(pace > 0)) return
  autoPace = pace
  notifyLocal()
}

/** The sandbox's Item Shops `shopAccess`, so a stop opens a real shop round in the room. */
function sandboxShopAccess(): ShopAccessCapability | undefined {
  try {
    return getStudio().itemShopsPlugin.capabilities?.shopAccess
  } catch {
    return undefined
  }
}

/**
 * A stop's shop becomes a real sandbox round (Item Shops in Game Studio), so
 * the Room UI shows its shelf and record bin. Rounds need a game session; the
 * sandbox starts one when none is running.
 */
const sandboxShops: SimShops = {
  open(request: OpenRoomShopRequest) {
    void (async () => {
      const shopAccess = sandboxShopAccess()
      if (!shopAccess) return
      let result = await shopAccess.openRoomShop(request)
      if (!result.ok && result.reason === "no-session") {
        await startStudioGameSession()
        result = await shopAccess.openRoomShop(request)
      }
      if (!result.ok) {
        console.warn(
          `[trip-sim] ${request.title ?? request.scopeId}'s shop didn't open (${result.reason})`,
        )
      }
    })()
  },
  close(scopeId: string) {
    void sandboxShopAccess()?.closeRoomShop(scopeId)
  },
  setPriceScale(scopeId: string, priceScale: number) {
    void sandboxShopAccess()?.setRoomShopPriceScale(scopeId, priceScale)
  },
}

export function loadTripSim(map: TripMapInput): void {
  stopAutoTimer()
  autoPlaying = false
  autoSimNow = null
  checkpoints = []
  room?.closeOpenShop()
  room = new TripSimRoom(map, { roomId: STUDIO_ROOM_ID, shops: sandboxShops })
  registerTripMapItems(room)
  notify()
}

/**
 * The trip's maps and key items as sandbox items under the road-trip plugin id
 * (ADR 0227, 0230), so a stop's shop can sell them.
 */
function registerTripMapItems(sim: TripSimRoom): void {
  const definitions = [
    ...tripMapItemDefinitions(sim.sim.map),
    ...tripKeyItemDefinitions(sim.sim.map),
  ]
  if (definitions.length === 0) return
  try {
    getStudio().room.registerDefinitions(
      definitions.map((d) => ({
        ...d,
        id: roadTripItemId(d.shortId),
        sourcePlugin: ROAD_TRIP_PLUGIN_NAME,
      })),
    )
  } catch {
    // The sandbox isn't up; the shop just won't list the maps.
  }
}

export function clearTripSim(): void {
  stopAutoTimer()
  autoPlaying = false
  autoSimNow = null
  checkpoints = []
  room?.closeOpenShop()
  room = null
  notify()
}

/** Run an action on the loaded sim, checkpointing before it, then publish. */
export function runTripSim<T>(action: (sim: TripSimRoom) => T): T | undefined {
  if (!room) return undefined
  const checkpoint = room.capture()
  const beforeVersion = room.version
  const result = action(room)
  if (room.version !== beforeVersion) {
    checkpoints.push(checkpoint)
    if (autoPlaying) {
      autoSimNow = room.sim.now
      autoLastWall = Date.now()
      if (room.state.status !== "driving" || !room.peekNext()) {
        stopAutoTimer()
        autoPlaying = false
        autoSimNow = null
      }
    }
  }
  notify()
  return result
}

/** Pop the previous checkpoint, restore it, and publish to studio-bridge. */
export function rewindTripSim(): boolean {
  if (!room || checkpoints.length === 0) return false
  stopAutoTimer()
  autoPlaying = false
  autoSimNow = null
  const checkpoint = checkpoints.pop()!
  room.restore(checkpoint)
  notify()
  return true
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The loaded sim, rewind availability, auto-play state, and a version for re-rendering. */
export function useTripSim(): {
  room: TripSimRoom | null
  version: number
  canRewind: boolean
  autoPlaying: boolean
  autoPace: number
  autoSimNow: number | null
} {
  const v = useSyncExternalStore(subscribe, () => version)
  return {
    room,
    version: v,
    canRewind: checkpoints.length > 0,
    autoPlaying,
    autoPace,
    autoSimNow,
  }
}
