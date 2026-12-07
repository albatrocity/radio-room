import type {
  PluginScheduleParams,
  PluginScheduleResult,
  SchedulePluginAPI,
} from "@repo/types"
import { PluginCapability } from "./PluginCapability"

/** Scoped durable schedules for one plugin (ADR 0190, ADR 0201). */
export class PluginScheduleAPI extends PluginCapability implements SchedulePluginAPI {
  async schedule(params: PluginScheduleParams): Promise<PluginScheduleResult> {
    const results = await this.scheduleMany([params])
    return results[0] ?? { ok: false, message: "Plugin identity is required." }
  }

  async scheduleMany(params: readonly PluginScheduleParams[]): Promise<PluginScheduleResult[]> {
    if (!this.pluginName || !this.roomId) {
      return params.map(() => ({ ok: false, message: "Plugin identity is required." }))
    }
    if (params.length === 0) return []

    const results: PluginScheduleResult[] = new Array(params.length)
    const wall: {
      index: number
      scheduleId: string
      kind: string
      fireAt: number
      payload?: unknown
    }[] = []
    const { resolveScheduleFireAt, schedulePluginCallbacks } = await import(
      "../../operations/data/pluginSchedules"
    )

    for (let i = 0; i < params.length; i++) {
      const entry = params[i]!
      if (!entry.id || !entry.kind) {
        results[i] = { ok: false, message: "id and kind are required." }
        continue
      }
      if (entry.anchor) {
        // Anchored schedules pause with playback (ADR 0196); keep them on the
        // single-write path so the room clock lookup stays per id.
        const { scheduleAnchoredPluginCallback } = await import(
          "../../operations/plugins/anchoredSchedules"
        )
        results[i] = await scheduleAnchoredPluginCallback({
          context: this.context,
          roomId: this.roomId,
          pluginName: this.pluginName,
          scheduleId: entry.id,
          kind: entry.kind,
          anchor: entry.anchor,
          payload: entry.payload,
        })
        continue
      }
      const resolved = resolveScheduleFireAt({
        at: entry.at,
        durationMs: entry.durationMs,
      })
      if (!resolved.ok) {
        results[i] = resolved
        continue
      }
      wall.push({
        index: i,
        scheduleId: entry.id,
        kind: entry.kind,
        fireAt: resolved.fireAt,
        ...(entry.payload !== undefined ? { payload: entry.payload } : {}),
      })
    }

    if (wall.length > 0) {
      await schedulePluginCallbacks({
        context: this.context,
        roomId: this.roomId,
        pluginName: this.pluginName,
        schedules: wall.map(({ scheduleId, kind, fireAt, payload }) => ({
          scheduleId,
          kind,
          fireAt,
          ...(payload !== undefined ? { payload } : {}),
        })),
      })
      for (const entry of wall) {
        results[entry.index] = { ok: true, fireAt: entry.fireAt }
      }
    }

    return results
  }

  async cancelSchedule(id: string): Promise<boolean> {
    const removed = await this.cancelMany([id])
    return removed === 1
  }

  async cancelMany(ids: readonly string[]): Promise<number> {
    if (!this.pluginName || !this.roomId || ids.length === 0) return 0
    const { cancelPluginSchedules } = await import("../../operations/data/pluginSchedules")
    return cancelPluginSchedules({
      context: this.context,
      roomId: this.roomId,
      pluginName: this.pluginName,
      scheduleIds: ids,
    })
  }

  async getSchedule(id: string): Promise<{
    id: string
    kind: string
    fireAt: number
    payload: unknown
    paused?: boolean
  } | null> {
    if (!this.pluginName || !this.roomId) return null
    const { getPluginSchedule } = await import("../../operations/data/pluginSchedules")
    const record = await getPluginSchedule({
      context: this.context,
      roomId: this.roomId,
      pluginName: this.pluginName,
      scheduleId: id,
    })
    if (!record) return null
    return {
      id: record.scheduleId,
      kind: record.kind,
      fireAt: record.fireAt,
      payload: record.payload,
      ...(record.paused ? { paused: true } : {}),
    }
  }
}
