import { Input, Textarea, type InputProps, type TextareaProps } from "@chakra-ui/react"
import { useEffect, useRef, useState } from "react"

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

  useEffect(() => {
    if (focused.current) return
    setLocal(value)
    lastCommitted.current = value
  }, [value])

  const clearTimer = () => {
    if (timer.current) {
      clearTimeout(timer.current)
      timer.current = null
    }
  }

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
    />
  )
}

export function DraftTextarea({
  value,
  onCommit,
  delayMs = DRAFT_TEXT_COMMIT_MS,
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
    />
  )
}
