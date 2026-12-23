import type { Room } from "../types/Room"

/**
 * Whether to offer Add to Queue. App-controlled rooms play from their own queue, so they can
 * take tracks with nothing on air. Other rooms need a track playing on the host's account.
 */
export function canOfferAddToQueue(params: {
  playbackMode: Room["playbackMode"]
  hasNowPlaying: boolean
  isAuthenticated: boolean
  isDj: boolean
  isAdmin: boolean
}): boolean {
  const { playbackMode, hasNowPlaying, isAuthenticated, isDj, isAdmin } = params
  if (!isAuthenticated || !(isDj || isAdmin)) return false
  return playbackMode === "app-controlled" || hasNowPlaying
}
