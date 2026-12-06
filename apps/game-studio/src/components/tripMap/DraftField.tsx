import { Input, Textarea, type InputProps, type TextareaProps } from "@chakra-ui/react"
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react"
import {
  isRedoKey,
  isUndoKey,
  useTripMapHistoryControls,
} from "../../tripMap/tripMapHistory"

/** How long typing must pause before a text field writes the map draft. */
export const DRAFT_TEXT_COMMIT_MS = 300

/**
 * Local text that commits to the draft after typing pauses, on blur, and on
 * unmount. The map editor re-renders the whole board on each draft write, so
 * free-text fields must not commit on every keystroke.
 */
function useDraftText(value: string, onCommit: (next: string) => void, delayMs: number) {
  const [local, setLocal] = useState(value)
  const focused = useRef(false)
  const pending = useRef<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastCommitted = useRef(value)
  const valueRef = useRef(value)
  const onCommitRef = useRef(onCommit)
  valueRef.current = value
  onCommitRef.current = onCommit
  const history = useTripMapHistoryControls()

  const clearTimer = () => {
    if (timer.current) {
      clearTimeout(timer.current)
      timer.current = null
    }
  }

  useEffect(() => {
    // Parent echo of our own commit: don't reset local while focused.
    if (value === lastCommitted.current) {
      if (!focused.current) {
        setLocal(value)
        lastCommitted.current = value
      }
      return
    }
    // External change (undo/redo): adopt even while focused, cancel pending.
    clearTimer()
    pending.current = null
    setLocal(value)
    lastCommitted.current = value
  }, [value])

  const commit = (next: string) => {
    clearTimer()
    pending.current = null
    if (next === lastCommitted.current) return
    lastCommitted.current = next
    onCommitRef.current(next)
  }

  useEffect(
    () => () => {
      clearTimer()
      if (pending.current !== null && pending.current !== lastCommitted.current) {
        onCommitRef.current(pending.current)
      }
    },
    [],
  )

  const onHistoryKey = (event: ReactKeyboardEvent) => {
    const native = event.nativeEvent
    if (!isUndoKey(native) && !isRedoKey(native)) return
    event.preventDefault()
    event.stopPropagation()
    const dirty = pending.current !== null && pending.current !== lastCommitted.current
    if (dirty) {
      clearTimer()
      pending.current = null
      setLocal(lastCommitted.current)
      return
    }
    if (!history) return
    if (isUndoKey(native)) history.undo()
    else history.redo()
  }

  return {
    value: local,
    onFocus: () => {
      focused.current = true
    },
    onBlur: () => {
      focused.current = false
      if (pending.current !== null) {
        commit(pending.current)
        return
      }
      setLocal(valueRef.current)
      lastCommitted.current = valueRef.current
    },
    onChange: (next: string) => {
      setLocal(next)
      pending.current = next
      clearTimer()
      timer.current = setTimeout(() => commit(next), delayMs)
    },
    onKeyDown: onHistoryKey,
  }
}

type DraftProps = {
  value: string
  onCommit: (next: string) => void
  delayMs?: number
}

export function DraftInput({
  value,
  onCommit,
  delayMs = DRAFT_TEXT_COMMIT_MS,
  onKeyDown,
  ...rest
}: DraftProps & Omit<InputProps, "value" | "onChange">) {
  const draft = useDraftText(value, onCommit, delayMs)
  return (
    <Input
      {...rest}
      value={draft.value}
      onFocus={draft.onFocus}
      onBlur={draft.onBlur}
      onChange={(event) => draft.onChange(event.target.value)}
      onKeyDown={(event) => {
        draft.onKeyDown(event)
        onKeyDown?.(event)
      }}
    />
  )
}

export function DraftTextarea({
  value,
  onCommit,
  delayMs = DRAFT_TEXT_COMMIT_MS,
  onKeyDown,
  ...rest
}: DraftProps & Omit<TextareaProps, "value" | "onChange">) {
  const draft = useDraftText(value, onCommit, delayMs)
  return (
    <Textarea
      {...rest}
      value={draft.value}
      onFocus={draft.onFocus}
      onBlur={draft.onBlur}
      onChange={(event) => draft.onChange(event.target.value)}
      onKeyDown={(event) => {
        draft.onKeyDown(event)
        onKeyDown?.(event)
      }}
    />
  )
}
