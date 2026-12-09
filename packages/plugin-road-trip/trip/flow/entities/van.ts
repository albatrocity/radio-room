import { roadTripItemId, vanPart, type PathMap, type TripKeyItem } from "@repo/road-trip-map"
import { applyInstallPart, applyRemovePart } from "../../parts"
import type { TransitionContext } from "../../helpers"
import type { VanGrant } from "../../state"
import type { FlowEntity, FlowHandler } from "../dispatch"
import type { OutcomeSource, TripFlowEvent } from "../events"
import { keyMachine, type KeyMachineEvent, type KeyPhase } from "../machines"

/** Short id of a `road-trip:` van part definition, or undefined when it is not one. */
function vanPartShortId(definitionId: string): string | undefined {
  const part = vanPart(definitionId.split(":").pop() ?? "")
  return part && roadTripItemId(part.shortId) === definitionId ? part.shortId : undefined
}

/** Mods / sign credit from an outcome source when the author omitted `by`. */
function outcomeSourceLabel(map: PathMap, by: OutcomeSource): string {
  switch (by.kind) {
    case "site":
      return map.sites.find((site) => site.id === by.id)?.name ?? "A stop"
    case "event":
      return map.events?.find((event) => event.id === by.id)?.name ?? "Something on the road"
    case "choice":
      return map.events?.find((event) => event.id === by.eventId)?.name ?? "The room's choice"
    case "item":
      return by.name
    case "host":
      return "The host"
  }
}

/**
 * The van's key items (ADR 0230): one `keyMachine` per `map.keyItems` id, kept
 * as `state.keyItems` (present = held). A key does nothing by itself; `{ has }`
 * conditions read it. Giving a held key is not a move, so it posts nothing.
 * Only this entity writes `state.keyItems`.
 */

function keyOf(ctx: TransitionContext, id: string): TripKeyItem | undefined {
  return ctx.source.keyItems?.find((key) => key.id === id)
}

function keyIdOf(event: TripFlowEvent): string | null {
  return event.type === "KEY_GIVE" || event.type === "KEY_TAKE" ? event.key : null
}

export const vanEntity: FlowEntity<KeyPhase, KeyMachineEvent> = {
  machine: keyMachine,
  handles: ["KEY_GIVE", "KEY_TAKE"],
  target: keyIdOf,
  read: (state, id, ctx) => (state.keyItems[id] ? "held" : keyOf(ctx, id) ? "absent" : undefined),
  write: (state, id, phase) => {
    if (phase === "absent") {
      const { [id]: _taken, ...rest } = state.keyItems
      return { ...state, keyItems: rest }
    }
    // `onEnter.held` stamps who gave it and when, in the same dispatch.
    return {
      ...state,
      keyItems: { ...state.keyItems, [id]: state.keyItems[id] ?? { at: 0, by: { kind: "host" } } },
    }
  },
  interpret: (event, _id, state) => {
    if (state.status !== "loaded" && state.status !== "driving") return null
    if (event.type === "KEY_GIVE") return { type: "GIVE" }
    if (event.type === "KEY_TAKE") return { type: "TAKE" }
    return null
  },
  onEnter: {
    held: (acc, { id, ctx, event }) => {
      if (event.type !== "KEY_GIVE") return acc
      const key = keyOf(ctx, id)!
      const stamped = {
        ...acc.next,
        keyItems: { ...acc.next.keyItems, [id]: { at: ctx.now, by: event.by } },
      }
      // An outcome's own narrative replaces the key's found narrative.
      const body = (event.narrative ?? key.foundNarrative)?.trim()
      return {
        ...acc,
        next: stamped,
        effects: body ? [...acc.effects, { type: "narrate", body }] : acc.effects,
      }
    },
  },
}

/** ITEMS_GIVE: the plugin hands the item out after the CAS (`give-items`), picking from who's online. */
export const itemsGiveHandler: FlowHandler = (acc, event, ctx) => {
  if (event.type !== "ITEMS_GIVE") return acc
  if (acc.next.status !== "loaded" && acc.next.status !== "driving") return acc
  return {
    ...acc,
    effects: [
      ...acc.effects,
      {
        type: "give-items",
        ...(event.item ? { item: event.item } : {}),
        ...(event.physicalMedia ? { physicalMedia: event.physicalMedia } : {}),
        to: event.to,
        qty: event.qty,
        pick: `${JSON.stringify(event.by)}:${event.item ?? JSON.stringify(event.physicalMedia)}:${ctx.now}:${acc.effects.length}`,
      },
    ],
  }
}

/** COINS_GIVE: the plugin credits coins after the CAS (`give-coins`), picking from who's online. */
export const coinsGiveHandler: FlowHandler = (acc, event, ctx) => {
  if (event.type !== "COINS_GIVE") return acc
  if (acc.next.status !== "loaded" && acc.next.status !== "driving") return acc
  return {
    ...acc,
    effects: [
      ...acc.effects,
      {
        type: "give-coins",
        amount: event.amount,
        to: event.to,
        pick: `${JSON.stringify(event.by)}:coins:${event.amount}:${ctx.now}:${acc.effects.length}`,
      },
    ],
  }
}

/** USER_EFFECT: the plugin applies the ambient effect after the CAS (`apply-user-effect`), picking from who's online. */
export const userEffectHandler: FlowHandler = (acc, event, ctx) => {
  if (event.type !== "USER_EFFECT") return acc
  if (acc.next.status !== "loaded" && acc.next.status !== "driving") return acc
  return {
    ...acc,
    effects: [
      ...acc.effects,
      {
        type: "apply-user-effect",
        effect: event.effect,
        minutes: event.minutes,
        stacks: event.stacks,
        to: event.to,
        pick: `${JSON.stringify(event.by)}:${event.effect}:${ctx.now}:${acc.effects.length}`,
      },
    ],
  }
}

/**
 * VAN_EFFECT: stamp a timed grant on the van (ADR 0251). Each application is
 * its own timer; a second grant does not refresh the first.
 */
export const vanEffectHandler: FlowHandler = (acc, event, ctx) => {
  if (event.type !== "VAN_EFFECT") return acc
  if (acc.next.status !== "loaded" && acc.next.status !== "driving") return acc
  const until = ctx.now + Math.round(event.minutes * 60_000)
  const id = `van:${event.effect}:${JSON.stringify(event.by)}:${ctx.now}:${acc.next.grants.length}`
  const source = JSON.stringify(event.by)
  const base = {
    id,
    until,
    source,
    ...(event.label !== undefined ? { label: event.label } : {}),
  }
  let grant: VanGrant
  switch (event.effect) {
    case "speed":
      if (event.factor === undefined) return acc
      grant = { ...base, effect: "speed", factor: event.factor }
      break
    case "economy":
      if (event.factor === undefined) return acc
      grant = { ...base, effect: "economy", factor: event.factor }
      break
    case "immune":
      if (event.family === undefined) return acc
      grant = { ...base, effect: "immune", family: event.family }
      break
    case "headway":
      if (event.factor === undefined || event.durationScale === undefined) return acc
      grant = {
        ...base,
        effect: "headway",
        factor: event.factor,
        durationScale: event.durationScale,
      }
      break
    case "waive-fee":
      grant = { ...base, effect: "waive-fee" }
      break
  }
  return {
    ...acc,
    next: { ...acc.next, grants: [...acc.next.grants, grant] },
  }
}

/** Story / host credit for a part install or remove (ADR 0260). */
function storyInstaller(
  map: PathMap,
  by: OutcomeSource,
  credit: string | undefined,
): { userId: string; name: string } {
  return { userId: "story", name: credit ?? outcomeSourceLabel(map, by) }
}

/**
 * PART_INSTALL: fit a lasting van part (ADR 0260). Same slot rules as a
 * traveler install; unknown or non-part ids are a no-op.
 */
export const partInstallHandler: FlowHandler = (acc, event, ctx) => {
  if (event.type !== "PART_INSTALL") return acc
  if (acc.next.status !== "loaded" && acc.next.status !== "driving") return acc
  const shortId = vanPartShortId(event.part)
  if (!shortId) return acc
  const applied = applyInstallPart(
    acc.next,
    shortId,
    storyInstaller(ctx.map, event.by, event.credit),
    ctx.now,
  )
  if (!applied) return acc
  return {
    ...acc,
    next: applied.next,
    log: [...acc.log, ...applied.log],
    effects: [...acc.effects, ...applied.effects],
  }
}

/**
 * PART_REMOVE: clear a lasting van part when that exact part is installed
 * (ADR 0260). Unknown ids or a different part in the slot are a no-op.
 */
export const partRemoveHandler: FlowHandler = (acc, event, ctx) => {
  if (event.type !== "PART_REMOVE") return acc
  if (acc.next.status !== "loaded" && acc.next.status !== "driving") return acc
  const shortId = vanPartShortId(event.part)
  if (!shortId) return acc
  const applied = applyRemovePart(
    acc.next,
    shortId,
    storyInstaller(ctx.map, event.by, event.credit),
    ctx.now,
  )
  if (!applied) return acc
  return {
    ...acc,
    next: applied.next,
    log: [...acc.log, ...applied.log],
    effects: [...acc.effects, ...applied.effects],
  }
}
