import { AdapterConfig, MetadataSourceAdapterConfig } from "@repo/types"
import { refreshTidalAccessToken } from "./operations/refreshTidalAccessToken"

type TidalApiConfig = MetadataSourceAdapterConfig | AdapterConfig

const TIDAL_API_BASE = "https://openapi.tidal.com/v2"

export interface TidalApiClient {
  accessToken: string
  refreshToken?: string
  clientId: string
  countryCode: string
  // Callback to update stored tokens after refresh
  onTokenRefresh?: (accessToken: string, refreshToken: string) => Promise<void>
}

/**
 * Get Tidal API client with stored tokens
 */
export async function getTidalApi(config: TidalApiConfig): Promise<TidalApiClient> {
  const { type } = config.authentication
  if (type !== "token" && type !== "oauth") {
    throw new Error("Invalid authentication type")
  }

  const { getStoredTokens, clientId } = config.authentication

  try {
    const { accessToken, refreshToken } = await getStoredTokens()
    if (!accessToken) {
      throw new Error("No access token provided for Tidal")
    }

    return {
      accessToken,
      refreshToken,
      clientId,
      countryCode: "US", // Default country code, could be made configurable
    }
  } catch (error) {
    throw new Error("Failed to get stored tokens for Tidal")
  }
}

/**
 * Make an authenticated request to the Tidal API
 * Automatically refreshes token on 401 errors if refresh token is available
 */
export async function tidalFetch<T>(
  client: TidalApiClient,
  endpoint: string,
  options: RequestInit = {},
): Promise<T> {
  const url = endpoint.startsWith("http") ? endpoint : `${TIDAL_API_BASE}${endpoint}`

  const makeRequest = async (accessToken: string) => {
    const headers: HeadersInit = {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/vnd.api+json",
      Accept: "application/vnd.api+json",
      ...options.headers,
    }

    return fetch(url, {
      ...options,
      headers,
    })
  }

  let response = await makeRequest(client.accessToken)

  // If 401, try to refresh the token
  if (response.status === 401 && client.refreshToken) {
    console.log("[Tidal API] Token expired, attempting refresh...")

    const clientSecret = process.env.TIDAL_CLIENT_SECRET
    if (!clientSecret) {
      throw new Error("TIDAL_CLIENT_SECRET not configured for token refresh")
    }

    try {
      const refreshed = await refreshTidalAccessToken(
        client.refreshToken,
        client.clientId,
        clientSecret,
      )

      console.log("[Tidal API] Token refreshed successfully")

      // Update the client with new token
      client.accessToken = refreshed.accessToken
      if (refreshed.refreshToken) {
        client.refreshToken = refreshed.refreshToken
      }

      // Notify about token refresh if callback provided
      if (client.onTokenRefresh) {
        await client.onTokenRefresh(refreshed.accessToken, refreshed.refreshToken)
      }

      // Retry the request with new token
      response = await makeRequest(refreshed.accessToken)
    } catch (refreshError) {
      console.error("[Tidal API] Token refresh failed:", refreshError)
      throw new Error(`Tidal API error: 401 Unauthorized - Token refresh failed`)
    }
  }

  if (!response.ok) {
    const errorBody = await response.text()
    throw new Error(`Tidal API error: ${response.status} ${response.statusText} - ${errorBody}`)
  }

  // Handle 204 No Content or empty responses
  if (response.status === 204) {
    return {} as T
  }

  // Check if response body is empty before parsing
  const text = await response.text()
  if (!text || text.trim() === "") {
    return {} as T
  }

  try {
    return JSON.parse(text)
  } catch {
    console.warn("[Tidal API] Could not parse response as JSON:", text.substring(0, 100))
    return {} as T
  }
}

type TidalResourceRef = {
  id?: string
  type?: string
  relationships?: {
    directHits?: { data?: TidalResourceRef[] }
  }
}

/**
 * Track ids from a searchSuggestions or searchResults document.
 * Suggestions nest hits under relationships.directHits; results may list
 * tracks on data or included.
 */
export function trackIdsFromTidalSearch(
  body: { data?: TidalResourceRef[]; included?: TidalResourceRef[] },
  limit: number,
): string[] {
  const ids: string[] = []
  const push = (items?: TidalResourceRef[]) => {
    for (const item of items ?? []) {
      if (item?.type === "tracks" && item.id && !ids.includes(item.id)) ids.push(item.id)
      if (ids.length >= limit) return
    }
  }
  for (const suggestion of body.data ?? []) {
    push(suggestion.relationships?.directHits?.data)
    if (ids.length >= limit) return ids
  }
  push(body.included)
  if (ids.length < limit) push(body.data)
  return ids
}

function tidalSearchQuery(value: string): string {
  return value
    .replace(/[“”„«»]/g, " ")
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120)
}

/**
 * Search for tracks. Tidal's path-style relationship URLs
 * (`/searchSuggestions/{query}/relationships/directHits`) no longer resolve;
 * the catalog search is `filter[query]` on searchSuggestions, then searchResults.
 */
export async function searchTracks(
  client: TidalApiClient,
  rawQuery: string,
  limit = 10,
): Promise<unknown> {
  const query = tidalSearchQuery(rawQuery)
  if (!query) return { data: [], included: [] }

  const encoded = encodeURIComponent(query)
  const country = client.countryCode
  let trackIds: string[] = []

  try {
    const suggestions = await tidalFetch<{
      data?: TidalResourceRef[]
      included?: TidalResourceRef[]
    }>(
      client,
      `/searchSuggestions?filter[query]=${encoded}&include=directHits&countryCode=${country}`,
    )
    trackIds = trackIdsFromTidalSearch(suggestions, limit)
  } catch (error) {
    console.log(`[Tidal Search] suggestions failed:`, (error as Error).message.slice(0, 180))
  }

  if (trackIds.length === 0) {
    try {
      const results = await tidalFetch<{
        data?: TidalResourceRef[]
        included?: TidalResourceRef[]
      }>(
        client,
        `/searchResults?filter[query]=${encoded}&include=tracks&countryCode=${country}`,
      )
      trackIds = trackIdsFromTidalSearch(results, limit)
    } catch (error) {
      console.log(`[Tidal Search] results failed:`, (error as Error).message.slice(0, 180))
    }
  }

  if (trackIds.length === 0) {
    console.log(`[Tidal Search] No results for: "${query}"`)
    return { data: [], included: [] }
  }

  return getTracks(client, trackIds)
}

/**
 * Get a single track by ID
 */
export async function getTrack(client: TidalApiClient, trackId: string): Promise<unknown> {
  const response = await tidalFetch<unknown>(
    client,
    `/tracks/${trackId}?countryCode=${client.countryCode}&include=artists,albums`,
  )

  return response
}

/**
 * Get multiple tracks by IDs
 */
export async function getTracks(client: TidalApiClient, trackIds: string[]): Promise<unknown> {
  const ids = trackIds.join(",")
  // First get tracks with artists and albums
  const response = await tidalFetch<{
    data: Array<{ id: string; relationships?: { albums?: { data?: Array<{ id: string }> } } }>
    included?: Array<{ id: string; type?: string; attributes?: Record<string, unknown> }>
  }>(client, `/tracks?filter[id]=${ids}&countryCode=${client.countryCode}&include=artists,albums`)

  // Extract unique album IDs to fetch their images
  const albumIds = new Set<string>()
  console.log(`[Tidal API] Extracting album IDs from ${response.data?.length ?? 0} tracks`)
  for (const track of response.data ?? []) {
    console.log(
      `[Tidal API] Track ${track.id} relationships:`,
      Object.keys((track as any).relationships ?? {}),
    )
    const albumId = track.relationships?.albums?.data?.[0]?.id
    if (albumId) {
      albumIds.add(albumId)
      console.log(`[Tidal API] Found album ID: ${albumId}`)
    }
  }

  // Fetch album images if we have albums
  console.log(`[Tidal API] Album IDs to fetch images for:`, Array.from(albumIds))
  if (albumIds.size > 0) {
    try {
      const albumIdsStr = Array.from(albumIds).join(",")
      console.log(`[Tidal API] Fetching coverArt for albums: ${albumIdsStr}`)
      const albumsWithImages = await tidalFetch<{
        data: Array<{ id: string; relationships?: { coverArt?: { data?: Array<{ id: string }> } } }>
        included?: Array<{
          id: string
          type?: string
          attributes?: { url?: string; width?: number; height?: number }
        }>
      }>(
        client,
        `/albums?filter[id]=${albumIdsStr}&countryCode=${client.countryCode}&include=coverArt`,
      )
      console.log(`[Tidal API] coverArt response data length:`, albumsWithImages.data?.length)
      console.log(
        `[Tidal API] coverArt response included length:`,
        albumsWithImages.included?.length,
      )

      // Merge image data into the included array
      if (albumsWithImages.included?.length) {
        response.included = response.included ?? []
        // Add image resources to included
        console.log(
          `[Tidal API] Album images included types:`,
          Array.from(new Set(albumsWithImages.included.map((i) => i.type).filter(Boolean))),
        )
        for (const imageResource of albumsWithImages.included) {
          if (
            imageResource.type === "imageResources" ||
            imageResource.type === "images" ||
            imageResource.type === "artworks" ||
            imageResource.attributes?.url
          ) {
            response.included.push(imageResource as any)
          }
        }

        // Update album data with coverArt relationship
        for (const albumWithImages of albumsWithImages.data ?? []) {
          const existingAlbum = response.included.find(
            (item) => item.type === "albums" && item.id === albumWithImages.id,
          )
          if (existingAlbum && albumWithImages.relationships?.coverArt) {
            ;(existingAlbum as any).relationships = {
              ...(existingAlbum as any).relationships,
              coverArt: albumWithImages.relationships.coverArt,
            }
            console.log(
              `[Tidal API] Added coverArt to album ${albumWithImages.id}:`,
              albumWithImages.relationships.coverArt.data?.length,
              "images",
            )
          }
        }
      }

      console.log(`[Tidal API] Fetched images for ${albumIds.size} albums`)
    } catch (err) {
      console.log(`[Tidal API] Failed to fetch album images:`, err)
      // Continue without images
    }
  }

  return response
}

/**
 * Get user's collection (saved tracks)
 * Requires collection.read scope
 */
export async function getUserCollection(client: TidalApiClient, userId: string): Promise<unknown> {
  const response = await tidalFetch<unknown>(
    client,
    `/userCollections/${userId}/relationships/tracks?countryCode=${client.countryCode}&include=artists,albums`,
  )

  return response
}

/**
 * Add tracks to user's collection
 * Requires collection.write scope
 */
export async function addToUserCollection(
  client: TidalApiClient,
  userId: string,
  trackIds: string[],
): Promise<void> {
  await tidalFetch<void>(client, `/userCollections/${userId}/relationships/tracks`, {
    method: "POST",
    body: JSON.stringify({
      data: trackIds.map((id) => ({ type: "tracks", id })),
    }),
  })
}

/**
 * Remove tracks from user's collection
 * Requires collection.write scope
 */
export async function removeFromUserCollection(
  client: TidalApiClient,
  userId: string,
  trackIds: string[],
): Promise<void> {
  await tidalFetch<void>(client, `/userCollections/${userId}/relationships/tracks`, {
    method: "DELETE",
    body: JSON.stringify({
      data: trackIds.map((id) => ({ type: "tracks", id })),
    }),
  })
}

/**
 * Check if tracks are in user's collection
 * Note: Tidal API may not have a direct "check saved" endpoint like Spotify
 * This implementation fetches the collection and checks locally
 */
export async function checkSavedTracks(
  client: TidalApiClient,
  userId: string,
  trackIds: string[],
): Promise<boolean[]> {
  try {
    const collection = (await getUserCollection(client, userId)) as {
      data?: Array<{ id: string }>
    }
    const savedIds = new Set(collection.data?.map((item) => item.id) ?? [])
    return trackIds.map((id) => savedIds.has(id))
  } catch (error) {
    // If we can't access the collection, assume nothing is saved
    console.error("Error checking saved tracks:", error)
    return trackIds.map(() => false)
  }
}

// =============================================================================
// Playlist Operations
// =============================================================================

/**
 * Create a new playlist for a user
 * Requires playlists.write scope
 * See: https://tidal-music.github.io/tidal-api-reference/
 */
export async function createPlaylist(
  client: TidalApiClient,
  userId: string,
  title: string,
  description?: string,
): Promise<{ id: string; title: string; url?: string }> {
  console.log(`[Tidal API] Creating playlist "${title}" for user ${userId}`)

  // JSON:API format - POST to /playlists with folder relationship
  const response = await tidalFetch<{
    data: {
      id: string
      type: string
      attributes: {
        name?: string
        title?: string
        description?: string
        externalLinks?: Array<{ href: string; meta: { type: string } }>
      }
    }
  }>(client, `/playlists`, {
    method: "POST",
    body: JSON.stringify({
      data: {
        type: "playlists",
        attributes: {
          name: title,
          description: description || "",
          privacy: "PUBLIC",
        },
        relationships: {
          // Link to user's root folder
          folder: {
            data: {
              type: "userCollectionFolders",
              id: "root",
            },
          },
        },
      },
    }),
  })

  console.log(
    `[Tidal API] Created playlist response:`,
    JSON.stringify(response, null, 2).substring(0, 500),
  )

  // Get the external URL if available
  const externalUrl = response.data.attributes.externalLinks?.find(
    (link) => link.meta.type === "TIDAL_SHARING",
  )?.href

  return {
    id: response.data.id,
    title: response.data.attributes.name || response.data.attributes.title || title,
    url: externalUrl || `https://tidal.com/browse/playlist/${response.data.id}`,
  }
}

/**
 * Add tracks to an existing playlist
 * Requires playlists.write scope
 * Note: Tidal limits batch size to 20 tracks, so we chunk the requests
 */
export async function addTracksToPlaylist(
  client: TidalApiClient,
  playlistId: string,
  trackIds: string[],
): Promise<void> {
  console.log(`[Tidal API] Adding ${trackIds.length} tracks to playlist ${playlistId}`)

  const BATCH_SIZE = 20

  // Chunk track IDs into batches of 20
  for (let i = 0; i < trackIds.length; i += BATCH_SIZE) {
    const batch = trackIds.slice(i, i + BATCH_SIZE)
    const startPosition = i

    console.log(
      `[Tidal API] Adding batch ${Math.floor(i / BATCH_SIZE) + 1}: ${batch.length} tracks (positions ${startPosition}-${startPosition + batch.length - 1})`,
    )

    await tidalFetch<void>(client, `/playlists/${playlistId}/relationships/items`, {
      method: "POST",
      body: JSON.stringify({
        data: batch.map((id, index) => ({
          type: "tracks",
          id,
          meta: {
            itemPosition: startPosition + index, // Position in the playlist
          },
        })),
      }),
    })
  }

  console.log(`[Tidal API] Successfully added all ${trackIds.length} tracks to playlist`)
}

/**
 * Get user's playlists
 * Requires playlists.read scope
 */
export async function getUserPlaylists(
  client: TidalApiClient,
  userId: string,
): Promise<Array<{ id: string; title: string }>> {
  const response = await tidalFetch<{
    data: Array<{
      id: string
      type: string
      attributes: { title: string }
    }>
  }>(client, `/users/${userId}/playlists?countryCode=${client.countryCode}`)

  return response.data.map((playlist) => ({
    id: playlist.id,
    title: playlist.attributes.title,
  }))
}
