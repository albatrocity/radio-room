import { afterEach, describe, expect, it, vi } from "vitest"
import { searchTracks, trackIdsFromTidalSearch, type TidalApiClient } from "./tidalApi"

const client: TidalApiClient = {
  accessToken: "token",
  clientId: "client",
  countryCode: "US",
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/vnd.api+json" },
  })
}

describe("trackIdsFromTidalSearch", () => {
  it("reads track ids nested under suggestion direct hits", () => {
    expect(
      trackIdsFromTidalSearch(
        {
          data: [
            {
              type: "searchSuggestions",
              id: "s1",
              relationships: {
                directHits: {
                  data: [
                    { type: "tracks", id: "111" },
                    { type: "albums", id: "album" },
                    { type: "tracks", id: "222" },
                  ],
                },
              },
            },
          ],
        },
        10,
      ),
    ).toEqual(["111", "222"])
  })

  it("falls back to included and data track resources", () => {
    expect(
      trackIdsFromTidalSearch(
        {
          data: [{ type: "tracks", id: "333" }],
          included: [{ type: "tracks", id: "444" }],
        },
        10,
      ),
    ).toEqual(["444", "333"])
  })

  it("stops at the limit and skips duplicate ids", () => {
    expect(
      trackIdsFromTidalSearch(
        {
          data: [
            {
              type: "searchSuggestions",
              relationships: {
                directHits: {
                  data: [
                    { type: "tracks", id: "1" },
                    { type: "tracks", id: "1" },
                    { type: "tracks", id: "2" },
                  ],
                },
              },
            },
          ],
          included: [{ type: "tracks", id: "3" }],
        },
        2,
      ),
    ).toEqual(["1", "2"])
  })
})

describe("searchTracks", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("uses filter[query] search and hydrates the direct-hit track", async () => {
    const urls: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL) => {
        const url = String(input)
        urls.push(url)
        if (url.includes("/searchSuggestions?")) {
          return jsonResponse({
            data: [
              {
                type: "searchSuggestions",
                relationships: {
                  directHits: { data: [{ type: "tracks", id: "1748541" }] },
                },
              },
            ],
          })
        }
        if (url.includes("/tracks?filter[id]=1748541")) {
          return jsonResponse({
            data: [{ id: "1748541", attributes: { title: "Santa Claus Is Comin' to Town" } }],
            included: [],
          })
        }
        return jsonResponse({ error: "unexpected" }, 500)
      }),
    )

    const result = await searchTracks(client, "Bruce Springsteen Santa Claus")

    expect(urls[0]).toContain("/searchSuggestions?filter[query]=")
    expect(urls[0]).toContain("include=directHits")
    expect(urls[0]).not.toContain("/relationships/directHits")
    expect(urls.some((url) => url.includes("/searchResults/"))).toBe(false)
    expect(result).toMatchObject({
      data: [{ id: "1748541" }],
    })
  })

  it("falls back to searchResults when suggestions have no tracks", async () => {
    const urls: string[] = []
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL) => {
        const url = String(input)
        urls.push(url)
        if (url.includes("/searchSuggestions?")) {
          return jsonResponse({ data: [{ type: "searchSuggestions" }] })
        }
        if (url.includes("/searchResults?")) {
          return jsonResponse({
            included: [{ type: "tracks", id: "500426" }],
          })
        }
        if (url.includes("/tracks?filter[id]=500426")) {
          return jsonResponse({ data: [{ id: "500426" }] })
        }
        return jsonResponse({ error: "unexpected" }, 500)
      }),
    )

    await searchTracks(client, "Natalie Imbruglia Torn")

    expect(urls[1]).toContain("/searchResults?filter[query]=")
    expect(urls[1]).toContain("include=tracks")
    expect(urls[1]).not.toContain("/relationships/tracks")
    expect(urls[2]).toContain("/tracks?filter[id]=500426")
  })
})
