import { matchAcceptedAnswer } from "@repo/game-logic"
import {
  resolutionVia,
  solvesOnUse,
  storyChallengesOnBeats,
  type StoryChallengeOutcome,
  type TripMap,
} from "@repo/road-trip-map"
import { findStop } from "./helpers"
import { openChallenges, type OpenChallenge, type TripState } from "./state"

/** An open challenge with what the author wrote for it. Server-side only: it holds the answers. */
export type AuthoredChallenge = OpenChallenge & { authored: StoryChallengeOutcome }

export function authoredChallenges(state: TripState, map: TripMap): AuthoredChallenge[] {
  return openChallenges(state).flatMap((open) => {
    const authored = storyChallengesOnBeats(findStop(state, map, open.target)?.beats).find(
      ({ challenge }) => challenge.id === open.id,
    )?.challenge
    return authored ? [{ ...open, authored }] : []
  })
}

export type OpenChallengeMatch = OpenChallenge & { via: string }

/**
 * First open challenge whose answer resolutions accept `guess` (ADR 0274), on
 * a parked site or a running event (ADR 0295). Combined with OR; first
 * matching resolution wins.
 */
export function matchOpenChallenge(
  state: TripState,
  map: TripMap,
  guess: string,
): OpenChallengeMatch | null {
  for (const { authored, ...open } of authoredChallenges(state, map)) {
    for (const resolution of authored.resolutions ?? []) {
      if (resolution.kind !== "answer") continue
      if (matchAcceptedAnswer(guess, resolution.acceptedAnswers)) {
        return { ...open, via: resolutionVia(resolution) }
      }
    }
  }
  return null
}

/** The open challenge that using `itemShortId` solves (ADR 0295). */
export function openChallengeForItem(
  state: TripState,
  map: TripMap,
  itemShortId: string,
): AuthoredChallenge | undefined {
  return authoredChallenges(state, map).find(({ authored }) => solvesOnUse(authored, itemShortId))
}
