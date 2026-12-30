import { TRIP_BOOKS, tripBook, type VanKnowledge } from "./books"
import type { StoryChallengeOutcome, TripOutcome } from "./schema"
import {
  VAN_CONSUMABLES,
  VAN_PARTS,
  vanConsumable,
  vanPart,
  type GearBehavior,
  type VanConsumableSpec,
  type VanPartSpec,
} from "./van"

/**
 * What an item does for a challenge or a tow that lists it (ADR 0295). The
 * author only picks items; the catalog says how each one helps, so a challenge
 * and an item can't disagree.
 */

export type GearSpec = { shortId: string; name: string; emoji: string; gear: GearBehavior }

/** Every item a `gear` list can name. */
export const GEAR: readonly GearSpec[] = [...VAN_CONSUMABLES, ...VAN_PARTS, ...TRIP_BOOKS].flatMap(
  ({ shortId, name, emoji, gear }) => (gear ? [{ shortId, name, emoji, gear }] : []),
)

export function gearSpec(shortId: string): GearSpec | undefined {
  return GEAR.find((item) => item.shortId === shortId)
}

/** Gear a challenge can list, and gear a tow can. */
export const CHALLENGE_GEAR = GEAR.filter((item) => item.gear.kind !== "repairs")
export const TOW_GEAR = GEAR.filter((item) => item.gear.kind === "repairs")

/** One line on what the item does, for the editor's checklist. */
export function gearHelp(gear: GearBehavior): string {
  switch (gear.kind) {
    case "use":
      return "Solves it when someone uses it."
    case "fitted":
      return "Solves it at once if it's on the van."
    case "ease":
      return `Crawls at least ×${gear.factor}${gear.durationScale < 1 ? ` and clears in ${Math.round(gear.durationScale * 100)}% of the time` : ""}.`
    case "repairs":
      return `Waits take ${Math.round(gear.timeScale * 100)}% of the time.`
  }
}

type Challenge = Pick<StoryChallengeOutcome, "gear" | "pace" | "holdUntilMinutes" | "resolutions">

/** Consumables that solve `challenge` when used, by short id. */
export function gearSolvingOnUse(challenge: Pick<Challenge, "gear">): string[] {
  return (challenge.gear ?? []).filter((id) => gearSpec(id)?.gear.kind === "use")
}

/** The consumable `itemShortId` when using it solves `challenge`. */
export function solvesOnUse(
  challenge: Pick<Challenge, "gear">,
  itemShortId: string,
): VanConsumableSpec | undefined {
  return gearSolvingOnUse(challenge).includes(itemShortId) ? vanConsumable(itemShortId) : undefined
}

/** The fitted (or loaned) part that solves `challenge` as it opens. */
export function fittedPartFor(
  challenge: Pick<Challenge, "gear">,
  partIds: readonly string[],
): VanPartSpec | undefined {
  return partIds
    .filter((id) => challenge.gear?.includes(id) && gearSpec(id)?.gear.kind === "fitted")
    .map(vanPart)[0]
}

/** Whether anything the author listed can end `challenge` without the host. */
export function challengeCanEnd(challenge: Challenge): boolean {
  if (challenge.holdUntilMinutes !== undefined) return true
  if (challenge.resolutions?.length) return true
  return (challenge.gear ?? []).some((id) => {
    const kind = gearSpec(id)?.gear.kind
    return kind === "use" || kind === "fitted"
  })
}

/** Every `via` a solve of `challenge` can record through its gear. */
export function gearVias(challenge: Pick<Challenge, "gear">): string[] {
  return (challenge.gear ?? []).filter((id) => {
    const kind = gearSpec(id)?.gear.kind
    return kind === "use" || kind === "fitted"
  })
}

export type CrawlContext = {
  /** Fitted and loaned part short ids. */
  parts: readonly string[]
  /** Van books read this trip (ADR 0228). */
  knowledge?: VanKnowledge
}

export type Crawl = {
  factor: number
  /** Share of the time limit that applies. */
  durationScale: number
  /** The book that made it faster, so its readers get credit. Unset when a part does better. */
  credit?: string
}

/** How fast the van crawls through `challenge`, and for how much of its time limit. */
export function challengeCrawl(challenge: Challenge, ctx: CrawlContext): Crawl {
  let factor = challenge.pace ?? 1
  let durationScale = 1
  let credit: string | undefined
  const eased = (id: string) => {
    const gear = gearSpec(id)?.gear
    return gear?.kind === "ease" ? gear : undefined
  }
  const listed = challenge.gear ?? []
  for (const id of listed.filter((entry) => ctx.parts.includes(entry))) {
    const gear = eased(id)
    if (!gear) continue
    factor = Math.max(factor, gear.factor)
    durationScale = Math.min(durationScale, gear.durationScale)
  }
  for (const id of listed) {
    const book = tripBook(id)
    const gear = eased(id)
    if (!book || !gear || (ctx.knowledge?.[book.series] ?? 0) < book.level) continue
    if (gear.factor > factor || gear.durationScale < durationScale) credit = id
    factor = Math.max(factor, gear.factor)
    durationScale = Math.min(durationScale, gear.durationScale)
  }
  return { factor, durationScale, ...(credit ? { credit } : {}) }
}

/** How much of its waits a `tow` still takes, and the book to credit. */
export function towTimeScale(
  tow: Pick<Extract<TripOutcome, { kind: "tow" }>, "gear">,
  knowledge: VanKnowledge | undefined,
): { scale: number; credit?: string } {
  let best: { scale: number; credit?: string } = { scale: 1 }
  for (const id of tow.gear ?? []) {
    const book = tripBook(id)
    if (!book || book.gear?.kind !== "repairs") continue
    if ((knowledge?.[book.series] ?? 0) < book.level) continue
    if (book.gear.timeScale < best.scale) best = { scale: book.gear.timeScale, credit: id }
  }
  return best
}
