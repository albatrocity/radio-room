import type { DriverState } from "./Driver"

export type UrlPlaybackMode = "replace" | "enqueue"

export type UrlPlaybackParams = {
  url: string
  mode?: UrlPlaybackMode
  duck?: boolean
}

/**
 * Plays voicemail and segment themes (ADR 0212, 0242, 0282). Bridge's own mpv does it in Advanced
 * mode and the audio engine in Simple mode. `clipPlayers.contract.test.ts` runs the same checks on both.
 *
 * The server polls `getState` to know when a theme is over and the room's music can come back, so:
 * - a clip reports `playing` from the request on, also while it loads
 * - a finished clip is held as `paused` at its end, so it can be scrubbed and replayed
 * - a clip that could not play reports `stopped`
 * - `observed: false` means nothing can be known, which ends the wait
 */
export interface ClipPlayer {
  play(params: UrlPlaybackParams): Promise<{ queued: true; mode: UrlPlaybackMode }>
  pause(): Promise<void>
  resume(): Promise<void>
  stop(): Promise<void>
  seekTo(ms: number): Promise<void>
  getState(): Promise<DriverState>
}

export function isHttpsUrl(raw: unknown): raw is string {
  if (typeof raw !== "string") return false
  try {
    return new URL(raw).protocol === "https:"
  } catch {
    return false
  }
}
