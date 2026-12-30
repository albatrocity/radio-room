import { isMapsMode, mapsApiBaseUrl } from "../studio/studioMode"

/** Client for local Vite middleware or the hosted `/api/maps` store (ADR 0263). */
const LOCAL_BASE = "/__studio/trip-maps"

/** Required on writes by the local Vite middleware's guard. */
const STUDIO_HEADERS = { "X-Studio-Request": "1" }

function mapsBase(): string {
  return `${mapsApiBaseUrl()}/api/maps`
}

export async function listSavedTripMaps(): Promise<string[]> {
  try {
    if (isMapsMode()) {
      const res = await fetch(mapsBase(), { credentials: "include" })
      if (!res.ok) return []
      const body = (await res.json()) as { ids?: string[] }
      return body.ids ?? []
    }
    const res = await fetch(LOCAL_BASE)
    if (!res.ok) return []
    const body = (await res.json()) as { ids?: string[] }
    return body.ids ?? []
  } catch {
    return []
  }
}

export type SavedTripMapInfo = { id: string; updatedAt: string }

/** Saved maps with when each last changed. Null when the list can't be read. */
export async function listSavedTripMapInfo(): Promise<SavedTripMapInfo[] | null> {
  try {
    const res = isMapsMode()
      ? await fetch(mapsBase(), { credentials: "include" })
      : await fetch(LOCAL_BASE)
    if (!res.ok) return null
    const body = (await res.json()) as { maps?: SavedTripMapInfo[] }
    return body.maps ?? []
  } catch {
    return null
  }
}

export async function loadSavedTripMap(id: string): Promise<string | null> {
  try {
    if (isMapsMode()) {
      const res = await fetch(`${mapsBase()}/${encodeURIComponent(id)}`, {
        credentials: "include",
      })
      if (!res.ok) return null
      const body = (await res.json()) as { document?: unknown }
      if (!body.document) return null
      return JSON.stringify(body.document, null, 2)
    }
    const res = await fetch(`${LOCAL_BASE}/${encodeURIComponent(id)}`)
    return res.ok ? await res.text() : null
  } catch {
    return null
  }
}

export async function saveTripMapFile(
  id: string,
  json: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    if (isMapsMode()) {
      let document: unknown
      try {
        document = JSON.parse(json)
      } catch {
        return { ok: false, message: "Not valid JSON." }
      }
      const res = await fetch(`${mapsBase()}/${encodeURIComponent(id)}`, {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ document }),
      })
      if (res.ok) return { ok: true }
      const body = (await res.json().catch(() => ({}))) as { error?: string }
      return { ok: false, message: body.error || `HTTP ${res.status}` }
    }
    const res = await fetch(`${LOCAL_BASE}/${encodeURIComponent(id)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", ...STUDIO_HEADERS },
      body: json,
    })
    if (res.ok) return { ok: true }
    return { ok: false, message: (await res.text()) || `HTTP ${res.status}` }
  } catch (error) {
    return { ok: false, message: String(error) }
  }
}

/** Delete a hosted studio map copy from Postgres. Local filesystem saves are not deleted. */
export async function deleteTripMapFile(
  id: string,
): Promise<{ ok: true } | { ok: false; message: string; status?: number }> {
  if (!isMapsMode()) {
    return { ok: false, message: "Delete is only available in the hosted maps editor." }
  }
  try {
    const res = await fetch(`${mapsBase()}/${encodeURIComponent(id)}`, {
      method: "DELETE",
      credentials: "include",
    })
    if (res.status === 204) return { ok: true }
    const body = (await res.json().catch(() => ({}))) as { error?: string }
    return { ok: false, message: body.error || `HTTP ${res.status}`, status: res.status }
  } catch (error) {
    return { ok: false, message: String(error) }
  }
}
