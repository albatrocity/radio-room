# 0263. Hosted trip maps (maps.listeningroom.club)

**Date:** 2026-12-11
**Status:** Accepted

## Context

Trip maps are authored in Game Studio ([0215](0215-trip-maps-portable-json.md), [0218](0218-shared-model-viewer-and-studio-site-assets.md)). Designers still need Node, a clone of the monorepo, and `make game-studio` to open the editor. An Electron desktop app was considered so designers could skip that setup, but the editor is already a browser app, and every schema change would need a new unsigned installer. The scheduler already shows how a second static admin origin signs in with Better Auth and the same `role === "admin"` gate.

Alternatives considered:

- **Electron desktop app.** One Node runtime for studio-bridge, `sharp`, and the designer's AWS keys. No auto-update and no code signing in the first pass; every editor change is a new installer.
- **Fold the editor into the scheduler.** Shares login, but the scheduler is a thin client for shows and segments. The map editor carries the schema, the model viewer, and the trip runtime, and would force a scheduling rebuild on every map-editor change.
- **A third Netlify site.** Easy, but the web app and scheduler already spend full monorepo install minutes on Netlify. A third site would burn the minutes that plan is already short on.

## Decision

1. **Host the Trip Map editor and in-browser trip sim at `https://maps.listeningroom.club`.** A production Vite build of `apps/game-studio` with `VITE_STUDIO_MODE=maps` shows Trip maps and Trip sim, starts on `#/trip-maps`, and hides the sandbox and the Navidrome header control. Hash routes stay. `make game-studio` remains the local sandbox, including the listener-room window and a designer's Navidrome library ([0051](0051-game-studio-client-sandbox.md)).

2. **Static host on S3 + CloudFront.** Terraform in `infra/maps` creates a private bucket, a CloudFront distribution with SPA error responses to `/index.html`, an ACM certificate in `us-east-1`, and a Netlify DNS CNAME for `maps`. The domain's DNS zone stays on Netlify; there is no Netlify site and no Netlify build. GitHub Actions builds with OIDC and syncs the bucket.

3. **Same admin login as the scheduler.** The maps origin uses `@repo/auth/client` (Google and email). Only `session.user.role === "admin"` may use the editor. `MAPS_URL` joins Better Auth `trustedOrigins` and the API CORS allowlist, matching `SCHEDULER_URL`.

4. **Studio map copies live in Postgres; rooms still paste JSON (amended by [0266](0266-show-segment-trip-map.md)).** Table `trip_map` holds `{ id, document, hash, updated_by, timestamps }`. Admin routes under `/api/maps` list, read, write, and delete. `PUT` runs `parseTripMap` and rejects error-severity lint. The 800 KB cap stays. A room still loads a map by pasting JSON into plugin settings ([0215](0215-trip-maps-portable-json.md)). Copy JSON remains a handoff into a real room. Show placements may also point at a hosted map id and load it on segment activation ([0266](0266-show-segment-trip-map.md)).

5. **Hosted art publish is the admin API.** `POST /api/maps/assets?kind=image|model|sound` accepts a raw body (registered before `express.json()`), runs the same `sharp` / GLB / sound checks as the Vite middleware, and writes content-addressed keys under `assets/maps/` with the API's bucket credentials. WebP settings, content-addressed keys, immutable cache, and no delete are unchanged from [0218](0218-shared-model-viewer-and-studio-site-assets.md). The Vite plugin remains the local path for `make game-studio`. Processing lives in a shared helper both hosts import.

6. **Hosted Spotify album search, plus an optional in-browser Navidrome snapshot.** `GET /api/maps/records/search` and `GET /api/maps/records/spotify/:id` use the existing client-credentials album helpers. Live Subsonic is unavailable on the hosted origin; designers may load a checkpointed `navidrome.db` into the tab via sql.js ([0264](0264-browser-navidrome-sqlite.md)). Trip sim runs `TripSim` in the browser and does not call studio-bridge.

7. **CDN CORS.** `https://maps.listeningroom.club` joins the asset CDN CORS allowlist so the model viewer and sounds can fetch published art. The API sender IAM user gains `s3:GetObject` on `assets/maps/*` so content-addressed `HeadObject` stays a no-op.

## Consequences

- Designers with an admin account open the editor in a browser. A merge that changes the editor or the item catalog is the release; there is no installer.
- Local `make game-studio` still writes `apps/game-studio/maps` and still opens the room preview. Hosted sim has no listener-room window and empty library bins.
- Applying `infra/cdn` (CORS + GetObject) and `infra/maps`, setting `MAPS_URL` on the API, running the migration, and a one-time import of existing map JSON are manual ops steps. See [infra/maps/README.md](../../infra/maps/README.md).
- Moving the Heroku API, the scheduler, or listeningroom.club onto AWS is out of scope; this stack is the pattern those can follow later. *The scheduler, the web app and the archive followed in [0297](0297-static-sites-on-s3-and-cloudfront.md).*

## See also

- [0051](0051-game-studio-client-sandbox.md) — local Game Studio sandbox
- [0215](0215-trip-maps-portable-json.md) — Trip Map format; rooms still paste JSON
- [0218](0218-shared-model-viewer-and-studio-site-assets.md) — site art publishing rules
- [0221](0221-game-studio-trip-simulator.md) — trip sim in the browser
