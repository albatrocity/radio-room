/**
 * A post-login path on this site, or the fallback. Browsers read `/\host` as `//host`, so the value
 * is resolved the way the browser would and kept only when the origin does not change.
 */
export function safeNextPath(next: unknown, fallback = "/admin"): string {
  if (typeof next !== "string" || !next.startsWith("/")) return fallback
  const base = "https://same-origin.invalid"
  try {
    const url = new URL(next, base)
    // A path such as `/x/..//host` normalizes to `//host`, which is another site again.
    if (url.origin !== base || url.pathname.startsWith("//")) return fallback
    return url.pathname + url.search + url.hash
  } catch {
    return fallback
  }
}
