# 0296. Reuse sites and characters from saved trip maps

**Date:** 2026-12-30
**Status:** Accepted

## Context

Trip maps share a world: the same shops and people should turn up in more than one trip. Each map was built from blank sites or generic presets, so a returning place had to be rebuilt by hand. Story beats are rewritten for each trip; only the place and its people carry over.

Alternatives considered:

- **A library table** (`id`, `kind`, `name`, `document` JSON). One official version of each entry, but it needs a migration, admin routes, a filesystem equivalent for local Game Studio, and a "Save to library" habit. Every entry would start as a site on a saved map anyway.
- **Live links from a map to a shared entry.** An edit would reach every map, including ones already played. Maps would stop being self-contained JSON ([0215](0215-trip-maps-portable-json.md)), and rooms would need a step that resolves links before loading.

## Decision

1. **Saved maps are the library.** The editor's "From a saved map…" picker reads every saved map except the one being edited (`trip_map` when hosted, `apps/game-studio/maps/` locally), newest first. There is no new table or route. Only maps in the current `schemaVersion` are read; others are named as skipped. Lint errors don't exclude a map.

2. **Reuse is a copy.** Nothing links the copy to its source, and `schema.ts` has no provenance field.

3. **An entry holds only what belongs to the place or person.** `libraryFromMap` (`@repo/road-trip-map`) picks listed fields. A site keeps its name, icon, description, lore, image, model, narrative sounds, shop, and services. Its beats, placement, role, reveal and skip-poll settings, and stop length stay behind. A new schema field is left out until it is listed.

4. **People come with their site:** characters whose `homeSiteId` is that site, plus anyone who speaks there and has no home. A character already in the draft with the same name is kept instead of duplicated.

5. **Every copy gets new ids.** Character ids are generated (`character-7`), so equal ids in two maps are unrelated.

6. **Trip-specific offers are dropped and counted:** the source trip's own keys and maps, and any offer with a `when`. They depend on keys or beats that don't come along.

## Consequences

- A place used in three maps is listed three times. Removing it from a map, or deleting the map, removes that copy from the picker.
- Copied art keeps working, because CDN objects are content-addressed and never deleted ([0218](0218-shared-model-viewer-and-studio-site-assets.md)).
- Opening the picker downloads every saved map (at most 800 KB each). That suits dozens of maps, not hundreds.
- A curated table can be added later as a second source in `tripLibrary.ts`. Entries carry no map-specific ids, so they can be stored as they are, and `libraryFromMap` can fill the table from existing maps.

## See also

- [0215](0215-trip-maps-portable-json.md) — portable map JSON (amended: the editor can copy from other saved maps)
- [0254](0254-site-dialogue.md) — character roster
- [0263](0263-hosted-trip-maps.md) — hosted map storage (amended: `trip_map` is also the reuse library)
- [0295](0295-one-stop-list-and-event-challenges.md) — `stops`, version 2
