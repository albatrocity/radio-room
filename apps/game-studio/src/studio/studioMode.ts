import { resolveBrowserApiBaseUrl } from "@repo/utils"

/** Hosted maps app at maps.listeningroom.club (ADR 0263). */
export function isMapsMode(): boolean {
  return import.meta.env.VITE_STUDIO_MODE === "maps"
}

export function studioBridgeUrl(): string {
  return import.meta.env.VITE_STUDIO_BRIDGE_URL ?? "http://127.0.0.1:3099"
}

/** API origin for the hosted maps app (Better Auth + `/api/maps`). */
export function mapsApiBaseUrl(): string {
  return resolveBrowserApiBaseUrl(
    String(import.meta.env.VITE_API_URL ?? ""),
    typeof window === "undefined" ? null : window.location,
  ).replace(/\/$/, "")
}
