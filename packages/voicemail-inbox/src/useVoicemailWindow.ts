import { useCallback, useState } from "react"

import { defaultVoicemailWindow, isValidVoicemailWindow } from "./format"

export interface VoicemailWindow {
  from: Date
  to: Date
  /** `from` is strictly before `to`; callers should skip fetching when false. */
  valid: boolean
  setWindow: (from: Date, to: Date) => void
}

/**
 * From/to state for the inbox window. Defaults to the last 30 days through
 * "now" at mount. Containers refetch whenever `from` or `to` changes.
 */
export function useVoicemailWindow(): VoicemailWindow {
  const [range, setRange] = useState(() => defaultVoicemailWindow())
  const setWindow = useCallback((from: Date, to: Date) => setRange({ from, to }), [])
  return {
    from: range.from,
    to: range.to,
    valid: isValidVoicemailWindow(range.from, range.to),
    setWindow,
  }
}
