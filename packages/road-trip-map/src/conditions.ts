import type { SiteNarrativeVariant, TripCondition } from "./schema"

/**
 * Conditions on site behavior (ADR 0230, 0252). The evaluator never reads trip
 * state directly: it asks a `ConditionFacts`, which the runtime builds from
 * state and Game Studio builds from its simulator. A new fact source is one
 * leaf in `tripConditionSchema`, one method here, and one lint rule.
 */
export interface ConditionFacts {
  /** The van holds this key item (`map.keyItems` id). */
  hasKey(id: string): boolean
  /**
   * The winner of a story-beat poll on the current stop or event (ADR 0252).
   * Absent until that poll closes.
   */
  pollWinner?(pollId: string): string | undefined
  /**
   * How a stop challenge on the current beat run was solved (ADR 0274).
   * Absent until that challenge is solved.
   */
  challengeVia?(challengeId: string): string | undefined
}

/** Facts from the key ids the van holds. */
export function keyItemFacts(held: Iterable<string>): ConditionFacts {
  const keys = new Set(held)
  return { hasKey: (id) => keys.has(id) }
}

/**
 * Facts for a stop or event: keys plus any story-poll winners and solved
 * challenges recorded on its beat run (ADR 0252, 0274).
 */
export function beatRunFacts(
  held: Iterable<string>,
  decisions: Readonly<Record<string, string>> | undefined,
  challenges?: Readonly<Record<string, { phase: string; via?: string }>>,
): ConditionFacts {
  const keys = keyItemFacts(held)
  if (!decisions && !challenges) return keys
  return {
    hasKey: keys.hasKey,
    ...(decisions ? { pollWinner: (pollId: string) => decisions[pollId] } : {}),
    ...(challenges
      ? {
          challengeVia: (challengeId: string) => {
            const entry = challenges[challengeId]
            return entry?.phase === "solved" ? (entry.via ?? "solved") : undefined
          },
        }
      : {}),
  }
}

/** Facts for a van holding nothing. */
export const NO_CONDITION_FACTS: ConditionFacts = { hasKey: () => false }

export function evaluateCondition(condition: TripCondition, facts: ConditionFacts): boolean {
  if ("has" in condition) return facts.hasKey(condition.has)
  if ("chose" in condition) return facts.pollWinner?.(condition.chose) === condition.option
  if ("solved" in condition) {
    const via = facts.challengeVia?.(condition.solved)
    if (via === undefined) return false
    return condition.via === undefined || condition.via === via
  }
  if ("not" in condition) return !evaluateCondition(condition.not, facts)
  if ("all" in condition) return condition.all.every((c) => evaluateCondition(c, facts))
  return condition.any.some((c) => evaluateCondition(c, facts))
}

/** An optional `when`: absent always holds. */
export function conditionHolds(when: TripCondition | undefined, facts: ConditionFacts): boolean {
  return when === undefined || evaluateCondition(when, facts)
}

/** Every key id a condition reads, in first-seen order. */
export function conditionKeys(condition: TripCondition): string[] {
  const keys = new Set<string>()
  const walk = (c: TripCondition) => {
    if ("has" in c) keys.add(c.has)
    else if ("chose" in c || "solved" in c) return
    else if ("not" in c) walk(c.not)
    else if ("all" in c) c.all.forEach(walk)
    else c.any.forEach(walk)
  }
  walk(condition)
  return Array.from(keys)
}

/** Every `{ chose, option }` leaf a condition reads, in first-seen order. */
export function conditionChoses(
  condition: TripCondition,
): { chose: string; option: string }[] {
  const out: { chose: string; option: string }[] = []
  const seen = new Set<string>()
  const walk = (c: TripCondition) => {
    if ("has" in c || "solved" in c) return
    if ("chose" in c) {
      const key = `${c.chose}:${c.option}`
      if (!seen.has(key)) {
        seen.add(key)
        out.push({ chose: c.chose, option: c.option })
      }
      return
    }
    if ("not" in c) walk(c.not)
    else if ("all" in c) c.all.forEach(walk)
    else c.any.forEach(walk)
  }
  walk(condition)
  return out
}

/** True when `when` reads any story-poll winner (ADR 0252). */
export function conditionReadsChose(when: TripCondition | undefined): boolean {
  if (!when) return false
  return conditionChoses(when).length > 0
}

/** Every `{ solved, via }` leaf a condition reads, in first-seen order. */
export function conditionSolved(
  condition: TripCondition,
): { solved: string; via?: string }[] {
  const out: { solved: string; via?: string }[] = []
  const seen = new Set<string>()
  const walk = (c: TripCondition) => {
    if ("has" in c || "chose" in c) return
    if ("solved" in c) {
      const key = `${c.solved}:${c.via ?? ""}`
      if (!seen.has(key)) {
        seen.add(key)
        out.push(c.via !== undefined ? { solved: c.solved, via: c.via } : { solved: c.solved })
      }
      return
    }
    if ("not" in c) walk(c.not)
    else if ("all" in c) c.all.forEach(walk)
    else c.any.forEach(walk)
  }
  walk(condition)
  return out
}

/** True when `when` reads any solved challenge (ADR 0274). */
export function conditionReadsSolved(when: TripCondition | undefined): boolean {
  if (!when) return false
  return conditionSolved(when).length > 0
}

/** The entries whose `when` holds (or that have none), in order. */
export function filterByCondition<T extends { when?: TripCondition }>(
  list: readonly T[],
  facts: ConditionFacts,
): T[] {
  return list.filter((entry) => conditionHolds(entry.when, facts))
}

export type ResolvedNarrative<V extends string = SiteNarrativeVariant> = {
  text: string
  variant?: V
}

/** The index of the first case whose `when` holds, or undefined when none does (ADR 0230). */
export function narrativeCaseIndex(
  cases: readonly { when: TripCondition }[] | undefined,
  facts: ConditionFacts,
): number | undefined {
  const index = (cases ?? []).findIndex((entry) => evaluateCondition(entry.when, facts))
  return index >= 0 ? index : undefined
}

/**
 * The narrative for a chosen case: case `index` replaces the fallback (a case
 * without a variant keeps the fallback's); no case means the fallback itself;
 * no text means nothing. The runtime records the index when the narrative
 * posts, so the Trip tab and the export replay the same text later.
 */
export function narrativeForCase<V extends string = SiteNarrativeVariant>(
  cases: readonly { text: string; variant?: V }[] | undefined,
  fallback: { text?: string; variant?: V },
  index: number | undefined,
): ResolvedNarrative<V> | undefined {
  const match = index === undefined ? undefined : cases?.[index]
  const text = match?.text ?? fallback.text
  if (!text) return undefined
  const variant = match?.variant ?? fallback.variant
  return variant !== undefined ? { text, variant } : { text }
}

/**
 * The narrative to post: the first case whose `when` holds replaces the
 * fallback (a case without a variant keeps the fallback's), else the fallback
 * itself, else nothing.
 */
export function pickNarrativeCase<V extends string = SiteNarrativeVariant>(
  cases: readonly { when: TripCondition; text: string; variant?: V }[] | undefined,
  fallback: { text?: string; variant?: V },
  facts: ConditionFacts,
): ResolvedNarrative<V> | undefined {
  return narrativeForCase(cases, fallback, narrativeCaseIndex(cases, facts))
}

/** "van has Overlook Ticket Stub", for the Flow panel and lint copy. */
export function describeCondition(
  condition: TripCondition,
  keyName: (id: string) => string = (id) => id,
  pollName: (pollId: string, optionId: string) => string = (pollId, optionId) =>
    `${pollId}=${optionId}`,
  challengeName: (challengeId: string, via?: string) => string = (challengeId, via) =>
    via ? `${challengeId} via ${via}` : challengeId,
): string {
  if ("has" in condition) return `van has ${keyName(condition.has)}`
  if ("chose" in condition) return `voted ${pollName(condition.chose, condition.option)}`
  if ("solved" in condition) return `solved ${challengeName(condition.solved, condition.via)}`
  if ("not" in condition) {
    const inner = condition.not
    if ("has" in inner) return `van lacks ${keyName(inner.has)}`
    if ("chose" in inner) return `did not vote ${pollName(inner.chose, inner.option)}`
    if ("solved" in inner) return `did not solve ${challengeName(inner.solved, inner.via)}`
    return `not (${describeCondition(inner, keyName, pollName, challengeName)})`
  }
  const parts = ("all" in condition ? condition.all : condition.any).map((c) =>
    "has" in c || "chose" in c || "solved" in c
      ? describeCondition(c, keyName, pollName, challengeName)
      : `(${describeCondition(c, keyName, pollName, challengeName)})`,
  )
  if (parts.length === 1) return parts[0]!
  return parts.join("all" in condition ? " and " : " or ")
}
