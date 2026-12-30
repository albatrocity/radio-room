import { useCallback, useMemo, useRef, useState } from "react"
import { mapSites, type TripMapInput } from "@repo/road-trip-map"

/**
 * Render-churn helpers for the trip editor board. Site and event cards are
 * `memo`ized; these keep their props referentially stable so a draft write
 * re-renders only the card that changed.
 */

/** Site rows the reveal-stop picker needs (ADR 0259); ids/names/icons only. */
export type TripCardSiteOption = { id: string; name: string; icon: string }

/** The parts of the draft a card's subtree reads (layer, route, key, and map pickers). */
export type TripCardDraft = Pick<
  TripMapInput,
  "keyItems" | "characters" | "layers" | "routes" | "maps"
> & {
  siteOptions: TripCardSiteOption[]
}

/** A `TripCardDraft` whose identity changes only when one of its lists does. */
export function useCardDraft(draft: TripMapInput): TripCardDraft {
  const { keyItems, characters, layers, routes, maps } = draft
  const sites = mapSites(draft)
  const siteOptions = useMemo(
    () => sites.map((site) => ({ id: site.id, name: site.name, icon: site.icon })),
    [sites],
  )
  const stableSiteOptions = useStableValue(siteOptions)
  return useMemo(
    () => ({ keyItems, characters, layers, routes, maps, siteOptions: stableSiteOptions }),
    [keyItems, characters, layers, routes, maps, stableSiteOptions],
  )
}

/**
 * Per-id values rebuilt from derived data (estimates, fuel stops, previews),
 * reusing last render's object for every id whose JSON is unchanged.
 */
export function useStableById<T>(next: ReadonlyMap<string, T>): ReadonlyMap<string, T> {
  const previous = useRef(new Map<string, { json: string; value: T }>())
  return useMemo(() => {
    const out = new Map<string, T>()
    const cache = new Map<string, { json: string; value: T }>()
    for (const [id, value] of next) {
      const json = JSON.stringify(value) ?? "undefined"
      const old = previous.current.get(id)
      const kept = old && old.json === json ? old.value : value
      out.set(id, kept)
      cache.set(id, { json, value: kept })
    }
    previous.current = cache
    return out
  }, [next])
}

/** `value`, or last render's value when its JSON is unchanged. */
export function useStableValue<T>(value: T): T {
  const previous = useRef<{ json: string; value: T } | null>(null)
  const json = JSON.stringify(value) ?? "undefined"
  if (previous.current?.json !== json) previous.current = { json, value }
  return previous.current.value
}

/** A callback whose identity never changes but always calls the latest `fn`. */
export function useStableCallback<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  const latest = useRef(fn)
  latest.current = fn
  return useCallback((...args: A) => latest.current(...args), [])
}

const COLLAPSED_STORIES_KEY = "game-studio:trip-collapsed-stories"

function readCollapsed(): Set<string> {
  try {
    const raw = window.localStorage.getItem(COLLAPSED_STORIES_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : []
    return new Set(Array.isArray(parsed) ? parsed.filter((v) => typeof v === "string") : [])
  } catch {
    return new Set()
  }
}

/** `site:{id}` / `event:{id}` keys for a card's Story section. */
export function storyKey(kind: "site" | "event", id: string): string {
  return `${kind}:${id}`
}

/** Which cards have their Story collapsed, remembered per browser. */
export function useCollapsedStories() {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(readCollapsed)
  const write = useCallback((next: ReadonlySet<string>) => {
    try {
      window.localStorage.setItem(COLLAPSED_STORIES_KEY, JSON.stringify([...next]))
    } catch {
      // Storage is a convenience; the toggle still works for this session.
    }
    return next
  }, [])
  const toggle = useCallback(
    (key: string) =>
      setCollapsed((prev) => {
        const next = new Set(prev)
        if (next.has(key)) next.delete(key)
        else next.add(key)
        return write(next)
      }),
    [write],
  )
  const setAll = useCallback(
    (keys: string[], collapse: boolean) =>
      setCollapsed((prev) => {
        const next = new Set(prev)
        for (const key of keys) {
          if (collapse) next.add(key)
          else next.delete(key)
        }
        return write(next)
      }),
    [write],
  )
  return { collapsed, toggle, setAll }
}
