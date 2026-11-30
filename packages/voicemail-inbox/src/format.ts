const MS_PER_DAY = 24 * 60 * 60 * 1000

/** Default look-back for the inbox window (ADR 0212 retention is 120 days). */
export const DEFAULT_WINDOW_DAYS = 30

function pad(n: number): string {
  return String(n).padStart(2, "0")
}

/** Default window: the last `DEFAULT_WINDOW_DAYS` days through now. */
export function defaultVoicemailWindow(now: Date = new Date()): { from: Date; to: Date } {
  return {
    from: new Date(now.getTime() - DEFAULT_WINDOW_DAYS * MS_PER_DAY),
    to: new Date(now.getTime()),
  }
}

/** Format a `Date` as `YYYY-MM-DDTHH:MM` in the viewer's local timezone. */
export function toDatetimeLocal(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** Parse a `<input type="datetime-local">` value as the viewer's local time. */
export function fromDatetimeLocal(value: string): Date | null {
  if (!value) return null
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return null
  return d
}

export function isValidVoicemailWindow(from: Date, to: Date): boolean {
  return from.getTime() < to.getTime()
}

export function formatDurationMs(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "0:00"
  const sec = Math.round(ms / 1000)
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return `${m}:${pad(s)}`
}

export function formatRelative(createdAt: string, now: number): string {
  const t = new Date(createdAt).getTime()
  if (!Number.isFinite(t)) return createdAt
  const deltaSec = Math.max(0, Math.round((now - t) / 1000))
  if (deltaSec < 60) return `${deltaSec}s ago`
  const deltaMin = Math.round(deltaSec / 60)
  if (deltaMin < 60) return `${deltaMin}m ago`
  const deltaHr = Math.round(deltaMin / 60)
  if (deltaHr < 48) return `${deltaHr}h ago`
  const deltaDay = Math.round(deltaHr / 24)
  return `${deltaDay}d ago`
}
