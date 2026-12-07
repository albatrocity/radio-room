/**
 * Logarithmic queue payout.
 *
 * `n` is 1-based (first rewarded queue in the session). With `decay` 0, or `n` of 1,
 * returns `base`. Natural log: `round(base / (1 + decay * ln(n)))`, clamped at 0.
 */
export function queuePayout(base: number, n: number, decay: number): number {
  if (base <= 0 || n < 1) return 0
  if (decay <= 0 || n === 1) return Math.round(base)
  const value = base / (1 + decay * Math.log(n))
  return Math.max(0, Math.round(value))
}
