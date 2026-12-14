# Metadata Source Access

On Media Bridge rooms, each enabled metadata service can be **open** (anyone who can Add to Queue) or **restricted** (room admins plus plugin grants). See [ADR 0088](../adrs/0088-metadata-source-access-grants.md).

This is separate from:

- **Availability** ([ADR 0087](../adrs/0087-room-bridge-media-source-policy.md)): `metadataSourceIds` ∩ bridge CAPABILITIES
- **Personas** ([ADR 0057](../adrs/0057-user-personas-system.md)): identity labels only — not privileges in core

## Discovering services

Do not hardcode source ids as the only discovery path. Query the room catalog:

```typescript
const sources = await this.context!.catalog.listMetadataSources(this.context!.roomId)
// [{ id: "spotify", label: "Spotify" }, { id: "youtube", label: "YouTube" }, ...]
```

Use returned `id` values in config schemas (admin picks a service) and in grant checks.

## Querying access (read-only)

Plugins can evaluate the same ADR 0088 rules the server uses for search/queue without reimplementing open/restricted + grants:

```typescript
const roomId = this.context!.roomId
const userId = someUserId

const canSearchYoutube = await this.context!.catalog.canAccessMetadataSource({
  roomId,
  userId,
  sourceId: "youtube",
  action: "search",
})

const searchableIds = await this.context!.catalog.getEffectiveMetadataSourceIds(
  roomId,
  userId,
  "search",
)
```

Use these for plugin UI, recipes, or side effects that depend on what the user can already reach. Prefer grants (`grantMetadataSourceAccess`) to *unlock* restricted sources; use these helpers to *observe* effective access.

## Granting access

Implement `grantMetadataSourceAccess` on your plugin:

```typescript
async grantMetadataSourceAccess(params: {
  roomId: string
  userId: string
  sourceId: string
  action: "search" | "queue"
  /** Set on queue checks: the track being queued (ADR 0224). */
  trackId?: string
}): Promise<"grant" | "abstain"> {
  // Return "grant" to unlock a restricted source for this user/action.
  // Return "abstain" if this plugin does not apply.
  return "abstain"
}
```

Queue checks pass `trackId`, so a grant can cover a single album rather than the whole source. Item Shops uses this for picked records ([ADR 0224](../adrs/0224-record-picks.md)): a held Spotify record grants `queue` only for tracks on its album, which it checks with `context.catalog.getAlbumTrackIds({ roomId, sourceId, albumId })`. Checks without a `trackId` (search tabs, effective-source lists) should abstain unless your grant really covers the whole source.

**Semantics (fail-closed for grants):**

| Plugin behavior | Result |
| --------------- | ------ |
| Returns `"grant"` | Access allowed (any grant wins) |
| Returns `"abstain"` | No grant from this plugin |
| Throws / times out | Treated as abstain |
| Not implemented | Skipped |

Room admins always bypass restrictions. Open sources never need grants.

On restricted Local, Item Shops still wears a held Physical Media copy when it covers the queued track. A room admin can queue a Library catalog track that no held copy covers.

Access is evaluated **before** [`validateQueueRequest`](queue-validation.md). Queue validation still runs afterward and receives `mediaSourceType`.

## Recipe: persona unlocks YouTube

Personas stay labels; your plugin owns the privilege:

```typescript
async onRoomReady() {
  await this.personas.registerPersonas([
    {
      id: "youtube-access", // becomes plugin:{name}:youtube-access
      label: "YouTube Access",
      assignableByAdmin: true,
      decoratesUser: true,
    },
  ])
}

async grantMetadataSourceAccess(params) {
  const config = await this.getConfig()
  const sourceId = config?.sourceId // set via admin config from listMetadataSources()
  if (params.sourceId !== sourceId) return "abstain"

  const personas = await this.personas.getUserPersonas(params.roomId, params.userId)
  const mine = `plugin:${this.name}:youtube-access`
  return personas.some((p) => p.personaId === mine) ? "grant" : "abstain"
}
```

## Recipe: one-shot local library queue

1. Configure Item Shops **Local library grants** (full-library and/or playlist shelves — [ADR 0098](../adrs/0098-inventory-scoped-local-library-catalog-filters.md)). Bind Navidrome playlists via the admin playlist picker when the Media Bridge is connected.
2. `grantMetadataSourceAccess`: if the user holds a **resolved** grant (full library or mapped playlist id) and `sourceId` is `local` → `"grant"` for `search` and `queue`.
3. Optional `resolveLocalLibraryCatalogFilter`: return `{ mode: "unrestricted" }` or `{ mode: "playlists", playlistIds }` so Local search/browse RPC can filter without exposing playlists in the client.
4. `validateQueueRequest`: when `params.mediaSourceType` is `local` and Local is restricted, consume the preferred grant (shelf if the track is in that playlist, else full-library). Prefer consuming only after access would allow the request.

```typescript
async validateQueueRequest(params: QueueValidationParams) {
  if (params.mediaSourceType !== "local") return allowQueueRequest()
  // Resolve held grants → checkLocalTrackPlaylistMembership → pickGrantToConsume → removeItem
  return allowQueueRequest()
}
```

(Adjust so you only decrement when the user actually needed the grant; e.g. check restricted mode via room settings if needed.)

## Room admin UI

Admins set **Admins + plugin grants only** per enabled source under Content → Media sources (bridge playback controller). That writes `metadataSourceAccess` on the room.

For playlist shelves, use Item Shops → Local library grants (`object-array`). Playlist rows use a `remote-select` fed by `LIST_BRIDGE_LOCAL_PLAYLISTS`. See ADR 0098 ops runbook.

## Catalog browse

Optional `MetadataSourceApi` methods `listArtists` / `getArtist` / `getAlbum` (and optional `listAlbums` / `getBrowseCapabilities`) power Add to Queue **Browse** and Search artist/album rows that deep-link into Browse ([ADR 0089](../adrs/0089-metadata-source-content-browse.md), [ADR 0090](../adrs/0090-hybrid-metadata-catalog-browse.md)).

- Browse is gated by the same **`search`** action as text search—no separate grant.
- Clients learn browseability via `browseableSourceIds` and `browseSourceCapabilities` on `EFFECTIVE_METADATA_SOURCES` / INIT.
- **Local** uses index-entry browse; **Spotify** uses search-entry browse. Text Search may return additive `artists` / `albums` on `TRACK_SEARCH_RESULTS`.
- Playlist-scoped grants still use artists → albums → tracks; raw playlists are never a client browse mode ([ADR 0098](../adrs/0098-inventory-scoped-local-library-catalog-filters.md)).

## Physical Media items

Plugins that hand out playlist- or album-scoped grants can expose them as browsable Physical Media ([ADR 0099](../adrs/0099-physical-media-personal-libraries.md), [ADR 0110](../adrs/0110-catalog-mode-physical-media.md)):

- Implement `listPhysicalMediaItems` (held items for a user) and `resolvePhysicalMediaItem` (item → playlist or album source). Items are `{ mediaKey, name, icon?, imageUrl?, imageUrlLarge? }`, where `mediaKey` is the item `shortId`. They ride `EFFECTIVE_METADATA_SOURCES` / INIT as `myMedia` and become the **Physical Media** browse tab.
- `BROWSE_MEDIA_ITEM` takes only `mediaKey`; the server resolves the Navidrome playlist or album id from the caller's own grants, so a client can never name a library id.
- For cover art, call `api.getLocalPlaylistArtwork` / `api.getLocalAlbumArtwork`. They re-host Navidrome art in the room image store and return `{ imageUrl, imageUrlLarge? }` urls, suitable for `ItemDefinition.imageUrl` (the UI prefers `imageUrl` over `icon`; Now Playing prefers `imageUrlLarge`). Skip it when no records qualify — an unlinked bridge just returns `{}`.
- Item Shops can stock prefixed playlists and/or every album via `derivePrefixedPlaylistsAsPhysicalMedia` / `deriveAlbumsAsPhysicalMedia`. Restricted Local filters may include `albumIds` as well as `playlistIds`.
