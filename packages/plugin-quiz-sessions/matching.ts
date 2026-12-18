/**
 * Answer matching for quiz sessions. The compare lives in `@repo/game-logic`
 * so road-trip challenges use the same exact normalized match.
 */
export {
  isAcceptedAnswer,
  matchAcceptedAnswer,
  normalizeAnswer,
} from "@repo/game-logic"
