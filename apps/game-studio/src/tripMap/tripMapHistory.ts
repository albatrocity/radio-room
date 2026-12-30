import {
  createContext,
  useCallback,
  useContext,
  useReducer,
  type Dispatch,
  type SetStateAction,
} from "react"
import type { TripMapInput } from "@repo/road-trip-map"

/** How long consecutive similar edits collapse into one undo step. */
export const COALESCE_MS = 1000

/** Max undo entries kept in the session. */
export const HISTORY_CAP = 100

/** Collections on the draft that are keyed by `id`. */
const ENTITY_COLLECTIONS = ["stops", "routes", "layers", "maps", "keyItems"] as const

/** Nested arrays whose length change is a structural edit (never coalesces). */
const NESTED_LIST_KEYS = new Set([
  "beats",
  "outcomes",
  "offers",
  "options",
  "gear",
  "narrativeSounds",
])

/** Objects that hold nested lists. */
const NESTED_OBJECT_KEYS = ["shop", "onSolve", "onExpire"] as const

export type TripMapHistoryState = {
  past: TripMapInput[]
  present: TripMapInput
  future: TripMapInput[]
  last?: { key: string; at: number }
}

export type EditSignature = {
  /** True when ids were added/removed or a nested list grew/shrank. */
  structural: boolean
  /** Stable key for coalescing continuous edits. Empty when nothing changed. */
  key: string
}

type EntityRecord = { id: string } & Record<string, unknown>

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function asEntityList(value: unknown): EntityRecord[] | undefined {
  if (!Array.isArray(value)) return undefined
  return value as EntityRecord[]
}

/** True when a nested list under `prev`/`next` changed length (one level deep). */
function nestedListLengthChanged(prev: unknown, next: unknown): boolean {
  if (!isRecord(prev) || !isRecord(next)) return false
  for (const key of NESTED_LIST_KEYS) {
    const a = prev[key]
    const b = next[key]
    if (a === b) continue
    const aLen = Array.isArray(a) ? a.length : 0
    const bLen = Array.isArray(b) ? b.length : 0
    if (aLen !== bLen) return true
    if (Array.isArray(a) && Array.isArray(b)) {
      const n = Math.min(a.length, b.length)
      for (let i = 0; i < n; i++) {
        if (nestedListLengthChanged(a[i], b[i])) return true
      }
    }
  }
  // shop.offers, onSolve.outcomes, and onExpire.outcomes each live one object down
  for (const key of NESTED_OBJECT_KEYS) {
    if (!isRecord(prev[key]) && !isRecord(next[key])) continue
    if (nestedListLengthChanged(prev[key] ?? {}, next[key] ?? {})) return true
  }
  return false
}

/**
 * Diff `prev` → `next` into a coalesce key. Unchanged array refs are skipped.
 * Added/removed entity ids or nested-list length changes set `structural`.
 */
export function editSignature(prev: TripMapInput, next: TripMapInput): EditSignature | null {
  if (prev === next) return null

  const parts: string[] = []
  let structural = false

  const prevRec = prev as unknown as Record<string, unknown>
  const nextRec = next as unknown as Record<string, unknown>

  for (const name of ENTITY_COLLECTIONS) {
    const before = asEntityList(prevRec[name]) ?? []
    const after = asEntityList(nextRec[name]) ?? []
    if (before === after) continue
    if (before.length === 0 && after.length === 0 && prevRec[name] === nextRec[name]) continue

    const beforeById = new Map(before.map((e) => [e.id, e]))
    const afterById = new Map(after.map((e) => [e.id, e]))

    for (const id of beforeById.keys()) {
      if (!afterById.has(id)) {
        structural = true
        parts.push(`${name}:-${id}`)
      }
    }
    for (const id of afterById.keys()) {
      if (!beforeById.has(id)) {
        structural = true
        parts.push(`${name}:+${id}`)
      }
    }

    for (const [id, afterEnt] of afterById) {
      const beforeEnt = beforeById.get(id)
      if (!beforeEnt || beforeEnt === afterEnt) continue
      if (nestedListLengthChanged(beforeEnt, afterEnt)) {
        structural = true
        parts.push(`${name}:${id}:list`)
      } else {
        parts.push(`${name}:${id}`)
      }
    }
  }

  const entitySet = new Set<string>(ENTITY_COLLECTIONS)
  for (const key of new Set([...Object.keys(prevRec), ...Object.keys(nextRec)])) {
    if (entitySet.has(key)) continue
    if (prevRec[key] === nextRec[key]) continue
    if (
      key === "narrativeSounds" &&
      nestedListLengthChanged(
        { narrativeSounds: prevRec.narrativeSounds },
        { narrativeSounds: nextRec.narrativeSounds },
      )
    ) {
      structural = true
      parts.push("narrativeSounds:list")
    } else {
      parts.push(key)
    }
  }

  if (parts.length === 0) return null
  parts.sort()
  return { structural, key: parts.join("|") }
}

export function createHistory(present: TripMapInput): TripMapHistoryState {
  return { past: [], present, future: [] }
}

export function applyEdit(
  state: TripMapHistoryState,
  next: TripMapInput,
  now: number,
): TripMapHistoryState {
  if (next === state.present) return state

  const signature = editSignature(state.present, next)
  if (!signature) {
    // New wrapper, same contents — keep the existing present reference.
    return state
  }

  const canCoalesce =
    state.future.length === 0 &&
    !signature.structural &&
    state.last !== undefined &&
    state.last.key === signature.key &&
    now - state.last.at < COALESCE_MS

  if (canCoalesce) {
    return {
      ...state,
      present: next,
      last: { key: signature.key, at: now },
    }
  }

  const past = [...state.past, state.present]
  if (past.length > HISTORY_CAP) past.shift()

  return {
    past,
    present: next,
    future: [],
    last: { key: signature.key, at: now },
  }
}

export function undoHistory(state: TripMapHistoryState): TripMapHistoryState {
  if (state.past.length === 0) return state
  const past = [...state.past]
  const previous = past.pop()!
  return {
    past,
    present: previous,
    future: [state.present, ...state.future],
  }
}

export function redoHistory(state: TripMapHistoryState): TripMapHistoryState {
  if (state.future.length === 0) return state
  const [next, ...future] = state.future
  return {
    past: [...state.past, state.present],
    present: next,
    future,
  }
}

type HistoryAction =
  | { type: "edit"; update: SetStateAction<TripMapInput>; now: number }
  | { type: "undo" }
  | { type: "redo" }

function historyReducer(state: TripMapHistoryState, action: HistoryAction): TripMapHistoryState {
  switch (action.type) {
    case "edit": {
      // Resolve inside the reducer so two functional updates in one tick chain.
      const next =
        typeof action.update === "function" ? action.update(state.present) : action.update
      return applyEdit(state, next, action.now)
    }
    case "undo":
      return undoHistory(state)
    case "redo":
      return redoHistory(state)
  }
}

export type TripMapHistoryApi = {
  draft: TripMapInput
  setDraft: Dispatch<SetStateAction<TripMapInput>>
  undo: () => void
  redo: () => void
  canUndo: boolean
  canRedo: boolean
}

/** Session undo/redo for the trip map draft. */
export function useTripMapHistory(initial: TripMapInput | (() => TripMapInput)): TripMapHistoryApi {
  const [state, dispatch] = useReducer(historyReducer, undefined, () =>
    createHistory(typeof initial === "function" ? initial() : initial),
  )

  // Stable identity (ADR 0250: card callbacks close over setDraft).
  const setDraft = useCallback<Dispatch<SetStateAction<TripMapInput>>>((update) => {
    dispatch({ type: "edit", update, now: Date.now() })
  }, [])

  const undo = useCallback(() => dispatch({ type: "undo" }), [])
  const redo = useCallback(() => dispatch({ type: "redo" }), [])

  return {
    draft: state.present,
    setDraft,
    undo,
    redo,
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0,
  }
}

export type TripMapHistoryControls = {
  undo: () => void
  redo: () => void
}

export const TripMapHistoryContext = createContext<TripMapHistoryControls | null>(null)

export function useTripMapHistoryControls(): TripMapHistoryControls | null {
  return useContext(TripMapHistoryContext)
}

/** Whether a keyboard event is undo (Mod+Z without Shift). */
export function isUndoKey(e: KeyboardEvent): boolean {
  const mod = e.metaKey || e.ctrlKey
  return mod && !e.altKey && e.key.toLowerCase() === "z" && !e.shiftKey
}

/** Whether a keyboard event is redo (Mod+Shift+Z or Mod+Y). */
export function isRedoKey(e: KeyboardEvent): boolean {
  const mod = e.metaKey || e.ctrlKey
  if (!mod || e.altKey) return false
  if (e.key.toLowerCase() === "y") return true
  return e.key.toLowerCase() === "z" && e.shiftKey
}
