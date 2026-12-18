import { matchAcceptedAnswer } from "@repo/game-logic"
import { resolutionVia, storyChallengesOnBeats, type TripMap } from "@repo/road-trip-map"
import { openChallengeBlockers, type TripState } from "./state"

export type OpenChallengeMatch = {
  siteId: string
  challengeId: string
  via: string
}

/**
 * First open site challenge whose answer resolutions accept `guess` (ADR 0274).
 * Combined with OR; first matching resolution wins.
 */
export function matchOpenChallenge(
  state: TripState,
  map: TripMap,
  guess: string,
): OpenChallengeMatch | null {
  for (const blocker of openChallengeBlockers(state)) {
    if (!blocker.siteId || !blocker.challengeId) continue
    const site = map.sites.find((entry) => entry.id === blocker.siteId)
    const authored = storyChallengesOnBeats(site?.beats).find(
      ({ challenge }) => challenge.id === blocker.challengeId,
    )?.challenge
    if (!authored) continue
    for (const resolution of authored.resolutions) {
      if (resolution.kind !== "answer") continue
      if (matchAcceptedAnswer(guess, resolution.acceptedAnswers)) {
        return {
          siteId: blocker.siteId,
          challengeId: blocker.challengeId,
          via: resolutionVia(resolution),
        }
      }
    }
  }
  return null
}
