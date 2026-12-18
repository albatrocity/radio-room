/**
 * Exact chat-answer matching shared by quiz-sessions and road-trip challenges.
 * Case-insensitive, whitespace-trimmed, surrounding punctuation stripped.
 * No fuzzy matching.
 */

/** Normalize a guess or token: trim, lowercase, strip surrounding punctuation. */
export function normalizeAnswer(value: string): string {
  const trimmed = value.trim().toLowerCase()
  if (!trimmed) return ""
  return trimmed.replace(/^[^a-z0-9']+|[^a-z0-9']+$/gi, "")
}

/**
 * Return the accepted answer that matches `guess` (case-insensitive, trimmed),
 * preserving the authored casing. Empty/whitespace-only guesses never match.
 */
export function matchAcceptedAnswer(
  guess: string,
  acceptedAnswers: string[],
): string | undefined {
  const normalizedGuess = normalizeAnswer(guess)
  if (!normalizedGuess) return undefined
  return acceptedAnswers.find((answer) => normalizeAnswer(answer) === normalizedGuess)
}

/**
 * True when `guess` exactly matches one of `acceptedAnswers` after normalization
 * (case-insensitive, trimmed). Empty/whitespace-only guesses never match.
 */
export function isAcceptedAnswer(guess: string, acceptedAnswers: string[]): boolean {
  return matchAcceptedAnswer(guess, acceptedAnswers) !== undefined
}
