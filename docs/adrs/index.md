# Architectural Decision Records

This directory contains Architectural Decision Records (ADRs) for the Listening Room project. ADRs document significant architectural and design decisions along with their context and consequences.

## ADR Index

| # | Decision | Status |
|------|----------|--------|
| [0001](0001-monorepo-with-turborepo.md) | Monorepo with Turborepo and npm Workspaces | Accepted |
| [0002](0002-factories-for-test-data.md) | Factories for Test Data | Accepted |
| [0003](0003-redis-for-ephemeral-room-data.md) | Redis for Ephemeral Room Data | Accepted |
| [0004](0004-state-machines-for-ui-and-socket-events.md) | State Machines for UI and Socket Event Handling | Accepted |
| [0005](0005-adapter-pattern-for-media-services.md) | Adapter Pattern for Media Services | Accepted |
| [0006](0006-plugin-system-for-room-features.md) | Plugin System for Room Features | Accepted |
| [0007](0007-unit-tests-for-platform-critical-behavior.md) | Unit Tests for Platform-Critical Behavior | Accepted |
| [0008](0008-system-events-and-broadcaster-pattern.md) | SystemEvents and Broadcaster Pattern | Accepted |
| [0009](0009-screaming-snake-case-for-socket-events.md) | SCREAMING_SNAKE_CASE for Socket Wire Protocol | Accepted |
| [0010](0010-controller-hof-closure-pattern.md) | Controller HOF + Closure Pattern | Accepted |
| [0011](0011-dependency-injection-via-app-context.md) | Dependency Injection via AppContext | Accepted |
| [0012](0012-server-side-oauth-no-client-tokens.md) | Server-Side OAuth with No Client-Side Token Exposure | Accepted |
| [0013](0013-track-identity-media-and-metadata-sources.md) | Track Identity via Explicit Media and Metadata Sources | Accepted |
| [0014](0014-emit-domain-events-from-operations-only.md) | Emit Domain Events from Operations Only | Accepted |
| [0015](0015-postgresql-for-persistent-user-data.md) | PostgreSQL for Persistent User Data | Accepted |
| [0016](0016-better-auth-with-drizzle-for-platform-authentication.md) | Better-Auth with Drizzle for Platform Authentication | Partially superseded by [0071](0071-admin-platform-identity-for-room-creation.md) |
| [0017](0017-scheduling-app-for-show-programming.md) | Scheduling App for Show Programming | Accepted |
| [0018](0018-url-search-params-for-entity-filters.md) | URL Search Params for Entity Filters (Scheduler) | Accepted |
| [0019](0019-pin-react-18-types-monorepo-wide.md) | Pin React 18 Type Packages Monorepo-Wide | Accepted |
| [0020](0020-plugin-preset-validation-in-repo-utils.md) | Plugin Preset Validation in `@repo/utils` | Accepted |
| [0021](0021-room-attached-show-and-segment-activation.md) | Room-attached Show and Segment Activation | Accepted |
| [0022](0022-rest-guest-authentication.md) | REST guest authentication (listening-room HTTP) | Partially superseded by [0058](0058-client-session-localstorage.md) |
| [0023](0023-publish-playlists-use-room-creator-oauth.md) | Publish playlists use room creator OAuth | Accepted |
| [0024](0024-post-show-publish-and-archive-flow.md) | Post-show publish and archive flow | Accepted |
| [0025](0025-local-remote-rust-daemon.md) | local-remote: Rust daemon + local control UI | Partially superseded by [0204](0204-device-trust-boundary.md) (segment socket) |
| [0026](0026-segment-room-settings-overrides.md) | Segment room settings overrides on activation | Accepted |
| [0027](0027-local-remote-scheduling-ui-cors.md) | local-remote UI: CORS for scheduling API reads | Accepted |
| [0028](0028-room-schedule-redis-snapshot.md) | Room schedule snapshot in Redis + SHOW_SCHEDULE_UPDATED | Accepted |
| [0029](0029-public-scheduling-read-for-local-remote.md) | Public read-only scheduling API for local-remote segment picker | Accepted |
| [0030](0030-local-remote-farrago-soundboard.md) | local-remote: Farrago soundboard (bidirectional OSC) | Accepted |
| [0031](0031-staleness-aware-refresh-on-visibility.md) | Staleness-Aware Refresh on Tab Visibility | Accepted |
| [0032](0032-room-public-visibility-flag.md) | Room Public Visibility Flag | Accepted |
| [0033](0033-room-title-display-when-fetch-meta-off.md) | Track Detection Toggle and Streaming Mode | Partially superseded by [0195](0195-segment-image-streaming-cover.md) (streaming-mode title, artist, artwork) |
| [0034](0034-live-room-type-rtmp-adapter.md) | Live Room Type and RTMP Adapter | Accepted |
| [0035](0035-caddy-tls-termination-for-mediamtx.md) | Caddy TLS Termination for MediaMTX | Accepted |
| [0036](0036-stream-health-webhook-for-live-rooms.md) | Stream Health Webhook for Live Rooms | Accepted |
| [0037](0037-hybrid-radio-shoutcast-rtmp-bridge.md) | Hybrid Radio — Shoutcast + Optional Experimental WebRTC | Accepted |
| [0038](0038-socket-io-client-never-give-up-reconnection.md) | Socket.IO Client — Never-Give-Up Reconnection | Accepted |
| [0039](0039-plugin-element-properties-for-now-playing.md) | Plugin `elementProps` for Now Playing (obscure / bypass roles) | Accepted |
| [0040](0040-app-controlled-playback-and-ordered-queue.md) | App-Controlled Spotify Playback and Ordered Redis Queue | Accepted |
| [0041](0041-queue-drag-reorder-authorization.md) | App-controlled queue reorder authorization and UX | Accepted |
| [0042](0042-game-sessions-and-inventory.md) | Game Sessions and Inventory as Core Infrastructure | Partially superseded by [0107](0107-game-sessions-independent-of-segment-plugin-activation.md), [0191](0191-modifier-expiry-sweep.md) |
| [0043](0043-game-state-tabs-and-composable-shop-helper.md) | Game State Tabs and Composable Shop Helper | Partially superseded by [0047](0047-shop-plugin-base-class.md) |
| [0044](0044-plugin-chat-message-transform-and-text-segments.md) | Plugin Chat Message Transform + Structured Text Segments | Accepted |
| [0045](0045-inventory-item-targeting.md) | Inventory Item Targeting via `requiresTarget` | Accepted |
| [0046](0046-derived-modifier-flags.md) | Derived Modifier Flags via `getActiveFlags` | Accepted |
| [0047](0047-shop-plugin-base-class.md) | ShopPlugin Base Class | Accepted |
| [0048](0048-plugin-user-targeted-chat.md) | Plugin user-targeted chat (private socket delivery) | Accepted |
| [0049](0049-item-shops-and-shopping-sessions.md) | Item Shops and Shopping Sessions (per-user instances) | Accepted |
| [0050](0050-inventory-defense-items.md) | Passive defense items (inventory + `DefenseService`) | Accepted |
| [0051](0051-game-studio-client-sandbox.md) | Game Studio — client-side plugin sandbox (`apps/game-studio`) | Accepted |
| [0052](0052-global-artifacts-api.md) | Global artifacts API (`context.artifacts`) | Accepted. Extended by [0179](0179-reusable-multi-slot-password-stashes.md), [0184](0184-short-lived-stash-access-grants.md) |
| [0053](0053-targeted-item-use-defense-intercept.md) | Defense `onDefenseTriggered` callbacks after passive block (modifier/queue) | Accepted |
| [0054](0054-text-effect-kind-pattern.md) | Text Effect Kind Pattern + flag stack map | Accepted |
| [0055](0055-per-socket-login-serialization.md) | Per-Socket LOGIN Serialization | Accepted |
| [0056](0056-segment-phase-pipeline-merge.md) | Segment phase pipeline merge in `applyTextEffects` | Accepted |
| [0057](0057-user-personas-system.md) | User Personas System (VIP + plugin labels) | Accepted |
| [0058](0058-client-session-localstorage.md) | Client session persistence in localStorage (`clientSession`) | Accepted |
| [0059](0059-time-cop-playback-window-plugin.md) | Queue Pacer Playback Window Plugin | Accepted |
| [0060](0060-playback-state-changed-system-event.md) | SYSTEM:PLAYBACK_STATE_CHANGED event | Accepted |
| [0061](0061-poll-voting-as-core-feature.md) | Poll voting as a core feature (not a plugin) | Accepted |
| [0062](0062-participation-mode-pvp-vs-pvg.md) | Participation mode (competitive vs inclusive) for game plugins | Accepted |
| [0063](0063-segment-attached-track-lists.md) | Segment-attached track lists and scheduler catalog search | Accepted |
| [0064](0064-radio-app-controlled-playback-default.md) | App-controlled playback default for new radio rooms | Accepted |
| [0065](0065-email-newsletter-via-resend.md) | Email newsletter via Resend (subscribers, broadcasts, webhooks) | Superseded by [0066](0066-email-newsletter-via-amazon-ses.md) |
| [0066](0066-email-newsletter-via-amazon-ses.md) | Email newsletter via Amazon SES (own-list send, SNS suppression, Redis scheduling) | Accepted |
| [0067](0067-queue-split-reserved-segment.md) | Queue split for reserved lower segment (app-controlled) | Partially superseded by [0153](0153-plugin-authored-queue-split.md) |
| [0068](0068-private-scoped-plugin-config-fields.md) | Private-scoped plugin config fields and shared schema-driven authoring | Accepted |
| [0069](0069-playback-controller-volume-and-before-play-hook.md) | Playback Controller volume and beforePlayQueuedTrack hook | Partially superseded by [0201](0201-plugin-capability-interfaces.md) (volume and transport host) |
| [0070](0070-route-transitions-via-view-transitions-api.md) | Route transitions via View Transitions API | Accepted |
| [0071](0071-admin-platform-identity-for-room-creation.md) | Admin platform identity for room creation (no Spotify create gate) | Accepted |
| [0072](0072-plugin-user-targeted-sound-effects.md) | Plugin user-targeted sound effects (optional `userId` on `queueSoundEffect`) | Accepted |
| [0073](0073-plugin-user-targeted-screen-effects.md) | Plugin user-targeted screen effects (optional `recipientUserId` on `queueScreenEffect`) | Accepted |
| [0074](0074-quick-access-admin-panels.md) | Quick Access admin panels for plugin actions | Accepted |
| [0075](0075-plugin-config-import-actions.md) | Schema-declared plugin config import actions (plugin-owned parsers) | Accepted |
| [0076](0076-admin-ui-code-splitting-for-non-admins.md) | Role-gated admin UI code splitting so non-admins do not download settings/config form | Accepted |
| [0077](0077-bridge-composite-playback-controller.md) | Bridge composite playback controller and Mac daemon | Partially superseded by [0078](0078-spotify-web-playback-sdk-device.md) and [0290](0290-spotify-in-the-mac-app.md) |
| [0078](0078-spotify-web-playback-sdk-device.md) | Spotify Web Playback SDK device in bridge Chrome | Amended by [0290](0290-spotify-in-the-mac-app.md) (plays in the Mac app; Chrome is the fallback) |
| [0079](0079-bridge-daemon-local-control-ui.md) | Bridge daemon local control UI (room discovery + config) | Partially superseded by [0084](0084-dj-mac-single-zip-supervised-bridge.md), [0204](0204-device-trust-boundary.md), and [0275](0275-native-broadcast-console-runtime-modes.md) |
| [0080](0080-now-playing-seek-and-volume-transport.md) | Now Playing seek and volume transport controls | Partially superseded by [0081](0081-volume-ui-via-volume-manager-plugin.md) |
| [0081](0081-volume-ui-via-volume-manager-plugin.md) | Live volume UI via Volume Manager plugin | Accepted |
| [0082](0082-media-bridge-link-via-redis-pubsub.md) | Media Bridge link via Redis Pub/Sub | Partially superseded by [0204](0204-device-trust-boundary.md) |
| [0083](0083-media-bridge-connection-status-to-clients.md) | Media Bridge connection status to clients | Accepted |
| [0084](0084-dj-mac-single-zip-supervised-bridge.md) | DJ Mac single-zip distribution with supervised Media Bridge | Partially superseded by [0204](0204-device-trust-boundary.md) (Redis URL injection) and [0275](0275-native-broadcast-console-runtime-modes.md) (native app entrypoint) |
| [0085](0085-multi-source-search-relevance-ranking.md) | Multi-source DJ search relevance ranking | Accepted |
| [0086](0086-metadata-search-result-cache.md) | Metadata search result cache (SimpleCache + YouTube first) | Accepted |
| [0087](0087-room-bridge-media-source-policy.md) | Room-level Media Bridge source policy (metadataSourceIds toggles) | Accepted |
| [0088](0088-metadata-source-access-grants.md) | Metadata source access (room baseline + plugin grants) | Partially superseded by [0201](0201-plugin-capability-interfaces.md) (catalog host); amended by [0224](0224-record-picks.md) (`trackId` on queue grants) |
| [0089](0089-metadata-source-content-browse.md) | Metadata source content browse (artists → albums → tracks) | Partially superseded by [0090](0090-hybrid-metadata-catalog-browse.md) |
| [0090](0090-hybrid-metadata-catalog-browse.md) | Hybrid metadata catalog browse (search-entry + Search entity rows) | Accepted |
| [0091](0091-round-robin-dj-plugin.md) | Round Robin DJ plugin (turn eligibility, Robin persona, DEPUTY_DJ_CHANGED) | Partially superseded by [0101](0101-queue-add-undo-and-round-robin-turn-restore.md) |
| [0092](0092-plugin-showwhen-membership-and-add-to-queue-area.md) | Plugin showWhen membership operators and `addToQueue` area | Accepted |
| [0093](0093-client-socket-event-allowlists-and-shared-plugin-component-actors.md) | Client socket event allowlists + shared plugin component actors | Accepted |
| [0094](0094-reaction-add-remove-delta-payloads.md) | Reaction add/remove emit delta only (`reaction` required; full store on INIT) | Accepted |
| [0095](0095-room-plugin-config-name-index.md) | Room plugin config name index SET (`room:{id}:plugins:index`) | Accepted |
| [0096](0096-playlist-bingo-per-user-cards.md) | Playlist Bingo per-user cards via GET_MY_GAME_STATE | Partially superseded by [0097](0097-plugin-contribute-to-user-game-state.md) |
| [0097](0097-plugin-contribute-to-user-game-state.md) | Plugin `contributeToUserGameState` for private per-user payloads | Partially superseded by [0154](0154-plugin-emit-invalidates-user-state-opt-out.md) |
| [0098](0098-inventory-scoped-local-library-catalog-filters.md) | Inventory-scoped Local library catalog filters (playlist shelves) | Partially superseded by [0099](0099-physical-media-personal-libraries.md) |
| [0099](0099-physical-media-personal-libraries.md) | Physical Media personal libraries (derived items, Record Store, myMedia) | Partially superseded by [0155](0155-physical-media-condition-wear-and-conversion.md) (§3 wear, §11 resolved frames); §8 storage by [0186](0186-redis-coordination-s3-media.md) |
| [0100](0100-dual-inventory-slot-pools.md) | Dual inventory slot pools (`inventory` vs `collection`) | Accepted (amended by [0160](0160-playback-device-gating.md) — third `"playback"` pool) |
| [0101](0101-queue-add-undo-and-round-robin-turn-restore.md) | Queue-add undo: cancel held picks and restore Round Robin turns | Accepted |
| [0102](0102-handwritten-disc-label-for-coverless-jewel-cases.md) | Handwritten disc label for coverless jewel cases | Accepted |
| [0103](0103-physical-media-track-previews.md) | Physical Media track previews (ffmpeg RPC, Redis cache, client ducking) | Partially superseded by [0186](0186-redis-coordination-s3-media.md) (S3 storage) |
| [0104](0104-game-state-item-detail-subroute.md) | Game State item detail subroute (`detailView`, per-tab stack) | Accepted (point 1 superseded by [0106](0106-game-state-nav-machine.md); list Details chrome superseded by [0126](0126-collection-row-opens-item-detail.md) / [0127](0127-shared-item-detail-list-row.md)) |
| [0105](0105-add-to-queue-ui-session-persistence.md) | Add to Queue UI session persistence (mode, source, browse location) | Accepted |
| [0106](0106-game-state-nav-machine.md) | Game State nav stack in a machine (tab + detail frames, preview teardown) | Partially superseded by [0130](0130-game-state-overlay-lifecycle-in-machines.md) |
| [0107](0107-game-sessions-independent-of-segment-plugin-activation.md) | Game sessions independent of segment plugin activation | Accepted |
| [0108](0108-local-catalog-browse-result-cache.md) | Local CatalogBrowse result cache (album/playlist tracks in Redis) | Accepted |
| [0109](0109-local-remote-loopback-sidechain-ducking.md) | local-remote: Loopback sidechain ducking engine (Ableton replacement) | Partially superseded by [0281](0281-simple-mode-audio-engine-process.md) (the Mac app ducks in its engine; `local-remote` with Audio Hijack still uses Loopback) |
| [0110](0110-catalog-mode-physical-media.md) | Catalog-mode Physical Media (albums + prefixed playlist toggles) | Partially superseded by [0111](0111-physical-media-rarity-signals.md) (rarity) and [0113](0113-cd-era-album-cd-lp-split.md) (CD-era format) |
| [0111](0111-physical-media-rarity-signals.md) | Physical Media rarity from ratings and title tags | Accepted |
| [0112](0112-observed-transport-state.md) | Playback snapshots distinguish "unobservable" from "stopped" | Accepted |
| [0113](0113-cd-era-album-cd-lp-split.md) | CD-era catalog albums: 60/40 CD vs LP | Accepted |
| [0114](0114-player-item-gifting-and-trading.md) | Player item gifting and trading (core inventory protocol) | Partially superseded by [0115](0115-trade-invite-inbox.md) |
| [0115](0115-trade-invite-inbox.md) | Trade invite inbox and Trades/Gifts Game State tab | Partially superseded by [0129](0129-trade-session-lock-confirm-attention.md), [0144](0144-client-notification-center.md) |
| [0116](0116-trade-session-sticky-notes.md) | Trade session sticky notes | Partially superseded by [0120](0120-targeted-trade-typing.md) |
| [0117](0117-integrated-room-panel-slot.md) | Integrated room panel slot (lg+) | Partially superseded by [0128](0128-add-to-queue-overlays-integrated-panel.md) |
| [0118](0118-resizable-room-layout-columns.md) | Resizable room layout columns (lg+) | Partially superseded by [0143](0143-resizable-room-layout-columns-at-md.md) |
| [0119](0119-private-music-uploads-presign.md) | Private music uploads via presigned S3 PUT (`uploads/` prefix) | Accepted |
| [0120](0120-targeted-trade-typing.md) | Targeted TRADE_TYPING (socket-only, counterpart delivery) | Accepted |
| [0121](0121-installable-web-app-no-service-worker.md) | Installable web app without a service worker | Partially superseded by [0125](0125-padded-teal-pwa-icons.md) |
| [0122](0122-overlay-safe-area-via-chakra-recipes.md) | Overlay safe-area via Chakra dialog/drawer slot recipes | Accepted |
| [0123](0123-launch-placeholder-without-service-worker.md) | Launch placeholder without a service worker | Accepted |
| [0124](0124-browser-chrome-follows-primary-solid.md) | Browser chrome follows `primary.solid` after load | Accepted |
| [0125](0125-padded-teal-pwa-icons.md) | Padded teal PWA icons | Accepted |
| [0126](0126-collection-row-opens-item-detail.md) | Collection row opens item detail; Gift/Sell lives on detail | Partially superseded by [0127](0127-shared-item-detail-list-row.md) |
| [0127](0127-shared-item-detail-list-row.md) | Shared item-detail list row (`ItemDetailListItem`) | Accepted |
| [0128](0128-add-to-queue-overlays-integrated-panel.md) | Add to Queue overlays the integrated panel (`modalsMachine` parallel `queue` region) | Accepted |
| [0129](0129-trade-session-lock-confirm-attention.md) | Trade session lock/confirm notifications and session attention | Partially superseded by [0144](0144-client-notification-center.md) |
| [0130](0130-game-state-overlay-lifecycle-in-machines.md) | Game State overlay lifecycle in machines (not surface `useEffect`s) | Partially superseded by [0133](0133-stored-artifacts-once-per-session.md) |
| [0131](0131-trade-complete-inventory-toast.md) | Completed-trade toast; Inventory nav only if viewing the session | Partially superseded by [0144](0144-client-notification-center.md) |
| [0132](0132-spotify-sdk-playback-error-lease-renewal.md) | Spotify SDK `playback_error` reconnects the device and reattaches playback | Accepted |
| [0133](0133-stored-artifacts-once-per-session.md) | Stored artifacts fetched once per game session (`userGameStateMachine`) | Accepted |
| [0134](0134-chat-image-server-processing.md) | Chat image server-side resize, compress, and EXIF strip | Partially superseded by [0186](0186-redis-coordination-s3-media.md) (S3 storage) |
| [0135](0135-quick-access-read-only-status.md) | Quick Access read-only status fields (`quickAccessStatus`) | Accepted |
| [0136](0136-inventory-owned-client-visuals.md) | Inventory-owned client visuals (lazy web FX + room-type shop SKUs) | Accepted (radio Web Audio analysis superseded by [0140](0140-radio-element-playback-oscilloscope-tabled.md); MSE analysis tap in [0141](0141-radio-mse-transport-and-oscilloscope.md)) |
| [0137](0137-radio-stream-player-web-audio.md) | Radio stream player: Web Audio MPEG decode (no Howler) | Superseded by [0140](0140-radio-element-playback-oscilloscope-tabled.md) |
| [0138](0138-radio-pause-aborts-fetch.md) | Radio pause aborts fetch (no warm MPEG stream) | Accepted (audible-path clauses superseded by [0140](0140-radio-element-playback-oscilloscope-tabled.md)) |
| [0139](0139-radio-stream-lifecycle-machine.md) | Radio stream lifecycle in a machine, audio path imperative | Accepted |
| [0140](0140-radio-element-playback-oscilloscope-tabled.md) | Radio playback owned by an `<audio>` element; oscilloscope tabled | Superseded by [0141](0141-radio-mse-transport-and-oscilloscope.md) |
| [0141](0141-radio-mse-transport-and-oscilloscope.md) | Radio MSE transport and aligned Oscilloscope | Accepted |
| [0142](0142-track-playlist-stats.md) | Track playlist stats (published-show history) | Accepted |
| [0143](0143-resizable-room-layout-columns-at-md.md) | Resizable room layout columns at md+ (integrated panel stays lg+) | Accepted |
| [0144](0144-client-notification-center.md) | Client notification center (attention records + toasts) | Accepted |
| [0145](0145-feedback-topics-as-core-feature.md) | Feedback topics as a core feature (Redis + admin inbox + export) | Accepted |
| [0146](0146-feedback-overlays-integrated-panel.md) | Feedback overlays the integrated panel (`modalsMachine` parallel `feedback` region) | Accepted |
| [0147](0147-user-inventory-peek.md) | User inventory peek (private by default; item use / trading / `inventory_peek` flag; optional derived `condition`) | Accepted |
| [0148](0148-transactional-defense-and-user-toast.md) | Transactional defense check (`omitBlockedModifier`) + `USER_TOAST` | Accepted |
| [0149](0149-inventory-peek-flag-and-identity-pierce.md) | Timed `inventory_peek` flag + viewer identity pierce (X-Ray) | Accepted |
| [0150](0150-presented-identity-grant.md) | Core presented-identity grant (optional engage toggle) | Accepted |
| [0151](0151-round-robin-forward-and-back-mode.md) | Round Robin forward-and-back (snake) mode | Accepted |
| [0152](0152-plugin-authored-core-polls.md) | Plugin-authored core polls (`source.pluginName`, `announce`, `getPollVotes`) | Partially superseded by [0201](0201-plugin-capability-interfaces.md) (poll host) |
| [0153](0153-plugin-authored-queue-split.md) | Plugin-authored queue split (`source.pluginName` on `DJService` / `context.queue`) | Partially superseded by [0201](0201-plugin-capability-interfaces.md) (queue host) |
| [0154](0154-plugin-emit-invalidates-user-state-opt-out.md) | Plugin `emit` may skip `USER_GAME_STATE_INVALIDATED` | Accepted |
| [0155](0155-physical-media-condition-wear-and-conversion.md) | Physical Media condition, wear, and conversion | Partially superseded by [0157](0157-physical-media-condition-artwork.md) (§6 artwork seam). Amended by [0159](0159-physical-media-restoration-items.md), [0160](0160-playback-device-gating.md), and [0170](0170-broken-media-dead-weight.md) |
| [0156](0156-mutable-inventory-stack-metadata.md) | Mutable inventory stack metadata (`updateItemMetadata`) | Accepted |
| [0157](0157-physical-media-condition-artwork.md) | Physical Media condition artwork as an overlay modifier | Partially superseded by [0165](0165-physical-media-queue-condition-snapshot.md) (§2 Now Playing always-mint) |
| [0158](0158-shopping-session-condition-bounds.md) | Shopping session condition bounds (Record Store min/max) | Accepted |
| [0159](0159-physical-media-restoration-items.md) | Physical Media restoration items (CD Cleaner, Dust Cloth, Pencil; `mediaOrigin` + `mediaOriginTitle` on convert) | Accepted. Amended by [0170](0170-broken-media-dead-weight.md) |
| [0160](0160-playback-device-gating.md) | Playback-device gating (third slot pool, `playbackFormats`) | Accepted. Amended by [0166](0166-hifi-playback-devices-skip-wear.md) and [0223](0223-van-shared-playback-formats.md) (room-shared formats) |
| [0161](0161-spotify-device-readiness-on-demand.md) | Spotify SDK device readiness is prepared on demand, not by reload-looping | Accepted |
| [0162](0162-economy-scale-for-game-sessions.md) | Economy scale for game sessions (`costScale` / `earnScale`, `intent: "exact"`) | Accepted |
| [0163](0163-the-fed-economy-controller.md) | The Fed — optional plugin driving `costScale` toward target affordability | Accepted |
| [0164](0164-inventory-item-dom-animations.md) | Inventory item DOM animations (named catalog + `degraded` / `restored`) | Accepted |
| [0165](0165-physical-media-queue-condition-snapshot.md) | Physical Media queue condition snapshot on Now Playing | Accepted |
| [0166](0166-hifi-playback-devices-skip-wear.md) | Hifi playback devices skip wear (`gentlePlayback`) | Accepted |
| [0167](0167-shared-radio-analysis-tap.md) | Shared radio analysis tap (refcount + seismograph) | Partially superseded by [0168](0168-beat-detector-now-playing-info.md) |
| [0168](0168-beat-detector-now-playing-info.md) | Beat Detector in Now Playing info (Sweetwater SKU) | Partially superseded by [0175](0175-item-shop-themes-and-assignment-rarity.md) (shop placement) |
| [0169](0169-vu-meter-now-playing-overlay.md) | VU Meter on Now Playing artwork (Sweetwater SKU) | Partially superseded by [0175](0175-item-shop-themes-and-assignment-rarity.md) (Beat Detector shop note) |
| [0170](0170-broken-media-dead-weight.md) | Broken media is dead weight (no skip; cheap/common; Green Room delist) | Accepted |
| [0171](0171-chromatic-tuner-now-playing-info.md) | Chromatic Tuner in Now Playing info (Sweetwater SKU) | Partially superseded by [0175](0175-item-shop-themes-and-assignment-rarity.md) (Beat Detector shop note) |
| [0172](0172-cooperative-participation-mode.md) | Cooperative participation mode (plugin-local; Lyric Hero) | Accepted |
| [0173](0173-asset-cdn-cors-for-browser-decoded-media.md) | Asset CDN CORS for browser-decoded media | Accepted |
| [0174](0174-programme-ducking-for-sound-effects.md) | Programme ducking for sound effects (`duck` on `queueSoundEffect`) | Accepted |
| [0175](0175-item-shop-themes-and-assignment-rarity.md) | Item shop themes and assignment rarity | Accepted |
| [0176](0176-room-shop-assignment-rarity-overrides.md) | Room shop assignment rarity overrides (admin UI) | Accepted |
| [0177](0177-listener-whats-new-from-bundled-markdown.md) | Listener What’s new from bundled markdown | Accepted |
| [0178](0178-media-bridge-tts-say-output.md) | Media Bridge TTS (`say`) to a dedicated CoreAudio output | Partially superseded by [0201](0201-plugin-capability-interfaces.md) (speech host) and [0282](0282-clips-through-the-audio-engine.md) (Simple mode plays speech in the engine) |
| [0179](0179-reusable-multi-slot-password-stashes.md) | Reusable, multi-slot password stashes (`contents[]`, deposit/withdraw, container return) | Partially superseded by [0181](0181-empty-stash-container-return.md) (points 4 and 8) |
| [0180](0180-tour-laminate-punch-accrual.md) | Tour Laminate: per-copy punch accrual | Accepted |
| [0181](0181-empty-stash-container-return.md) | Empty stashes persist; container return is best-effort | Accepted |
| [0182](0182-stash-last-touched-at.md) | Stash `lastTouchedAt` stamped by the artifacts API | Accepted. Extended by [0184](0184-short-lived-stash-access-grants.md) |
| [0183](0183-item-use-cross-shop-state-access.md) | Item-use handlers reach shop state through `shopAccess` | Accepted |
| [0184](0184-short-lived-stash-access-grants.md) | Short-lived stash access grants (password-free retrieve) | Accepted |
| [0185](0185-lock-picking-items-and-crack-resolution.md) | Lock-picking items and the crack-resolution seam | Accepted |
| [0186](0186-redis-coordination-s3-media.md) | Redis coordination and content-addressed S3 media | Accepted |
| [0187](0187-declarative-item-use-forms.md) | Declarative item-use forms (`useForm`) | Partially superseded by [0193](0193-item-use-forms-composed-with-target-pickers.md) (point 4) |
| [0188](0188-kickstarter-campaigns-coin-escrow.md) | Kickstarter campaigns and coin escrow | Accepted |
| [0189](0189-poll-closes-at-auto-close.md) | Poll `closesAt` auto-close | Accepted |
| [0190](0190-durable-plugin-scheduler.md) | Durable plugin scheduler | Partially superseded by [0201](0201-plugin-capability-interfaces.md) (schedule host). Extended by [0196](0196-plugin-playback-timeline.md) |
| [0191](0191-modifier-expiry-sweep.md) | Claimed modifier expiry sweep | Accepted |
| [0192](0192-plugin-storage-and-leaderboard-helpers.md) | Plugin storage helpers (`getJson`/`updateJson`/`appendCapped`) and `createLeaderboard` | Accepted |
| [0193](0193-item-use-forms-composed-with-target-pickers.md) | Item-use forms composed with target pickers (+ field capabilities) | Accepted |
| [0194](0194-ephemeral-plugin-users-and-action-mirroring.md) | Ephemeral plugin users and action mirroring (spawn/chat/react APIs) | Partially superseded by [0201](0201-plugin-capability-interfaces.md) (schedule host) |
| [0195](0195-segment-image-streaming-cover.md) | Segment title and image as the streaming-mode Now Playing display | Accepted |
| [0196](0196-plugin-playback-timeline.md) | Plugin playback timeline (transport and playback-anchored schedules) | Partially superseded by [0201](0201-plugin-capability-interfaces.md) (playback host) |
| [0197](0197-plugin-catalog-search.md) | Plugin catalog search (`searchTracks`) | Partially superseded by [0201](0201-plugin-capability-interfaces.md) (catalog host) |
| [0198](0198-plugin-queue-blocks.md) | Plugin queue blocks and pins (`enqueueTracks`) | Partially superseded by [0200](0200-queue-follow-ups-before-queue-changed.md) (public `suppressQueueChanged` only). Queue host is [0201](0201-plugin-capability-interfaces.md) |
| [0199](0199-item-models-and-lore.md) | Item 3D models (CDN GLB, `three` viewer) and lore | Accepted. Amended by [0297](0297-static-sites-on-s3-and-cloudfront.md) (models publish from the web workflow) |
| [0200](0200-queue-follow-ups-before-queue-changed.md) | Queue follow-ups commit before `QUEUE_CHANGED` | Accepted |
| [0201](0201-plugin-capability-interfaces.md) | Plugin capability interfaces (`context.polls`, `schedule`, `queue`, `playback`, `catalog`) | Accepted |
| [0202](0202-plugin-registry-package-and-generic-settings-state.md) | Plugin registry package (`@repo/plugins`) and generic `settings.plugin` state | Accepted |
| [0203](0203-departed-user-record-ttl.md) | Departed listener user records kept for two days | Accepted |
| [0204](0204-device-trust-boundary.md) | Device trust boundary (HTTP now-playing, `/device` socket for playback and segment cues) | Partially superseded by [0209](0209-segment-cue-delivery.md) (segment cue delivery) |
| [0205](0205-newsletter-signup-guards.md) | Newsletter signup guards (POST-only confirm, form token, honeypot, Redis caps) | Accepted |
| [0206](0206-skipper-persona-plugin.md) | Skipper persona plugin (delegated skip with a waiting track) | Partially superseded by [0210](0210-skipper-own-track-skip.md) (own-track skip) |
| [0207](0207-single-adapter-bridge-module-instance.md) | One `@repo/adapter-bridge` module instance in the API (static imports only) | Accepted |
| [0208](0208-round-robin-roster-opt-out-and-reset.md) | Round Robin roster opt-out and reset rounds | Accepted |
| [0209](0209-segment-cue-delivery.md) | Segment cues fan out on the local device sockets and across API processes | Partially superseded by [0279](0279-remove-segment-farrago-cues.md) |
| [0210](0210-skipper-own-track-skip.md) | Skipper own-track skip (`skipOwnTracks` without persona) | Accepted |
| [0211](0211-user-pause-and-play-start-hold.md) | User pause and play-start hold for app-controlled advance | Accepted |
| [0212](0212-show-voicemail.md) | Show voicemail (anonymous recorder, segment role, bridge URL sidechain) | Partially superseded by [0282](0282-clips-through-the-audio-engine.md) (Simple mode plays it in the engine) |
| [0213](0213-road-trips-v1.md) | Road trips v1: ledger of legs, trip mode as a loaded map, sites as timed stops, van parts and incidents (+ `schedulesIgnoreEnabled`, store-aware tab `showWhen`, Quick Access live status, plugin detail frame) | Partially superseded by [0220](0220-site-narrative-chat.md) (decision 9), [0228](0228-trip-events.md) (decision 12's closed incident catalog), and [0268](0268-status-bar-plugin-area.md) (strip area); the rest stands |
| [0214](0214-declared-plugin-capabilities.md) | Declared plugin capabilities (`requestCapability`); Item Shops `shopAccess` with custom offers | Accepted (composed-offer amendment 2026-10-16). Partially superseded by [0222](0222-physical-media-carry.md) (`shopIds` removed) |
| [0215](0215-trip-maps-portable-json.md) | Trip Maps as portable JSON (`@repo/road-trip-map`, `parseTripMap`, Game Studio editor) | Accepted (composed site shops amendment 2026-10-16). Partially superseded by [0222](0222-physical-media-carry.md) (catalog shop picker and per-shop presets removed) and [0228](0228-trip-events.md) (`scriptedEvents` replaced by `events`). Amended by [0295](0295-one-stop-list-and-event-challenges.md) (`stops`, version 2) and [0296](0296-reuse-from-saved-trip-maps.md) (copying from saved maps) |
| [0216](0216-presentation-themes.md) | Presentation themes for system messages and plugin-authored polls | Accepted |
| [0217](0217-trip-funds-escrow-pool-and-levy.md) | Trip funds: shared `EscrowPoolHelper` and proportional levy in plugin-base, `pool-card`, short funds still served, fuel on the ledger (amends [0188](0188-kickstarter-campaigns-coin-escrow.md)) | Accepted |
| [0218](0218-shared-model-viewer-and-studio-site-assets.md) | Shared `@repo/model-viewer` (sole `three` importer) for items and sites; Game Studio publishes content-addressed site art to the CDN with designer credentials (extends 0199, amends 0215) | Accepted |
| [0219](0219-trip-timeline-room-export.md) | Trip timeline in the room export | Accepted |
| [0220](0220-site-narrative-chat.md) | Site narrative is chat prose, not a road sign | Accepted (arrival order amendment 2026-10-19). Amended by [0238](0238-site-system-message.md) (arrival and departure render as `site` messages) |
| [0221](0221-game-studio-trip-simulator.md) | Game Studio trip simulator steps the pure trip runtime (`TripSim.stepNext`, `@repo/plugin-road-trip/sim`, `POST /trip-sim`) | Accepted (shop rounds amendment 2026-10-19) |
| [0222](0222-physical-media-carry.md) | Physical media carry (`{ formats?, genres? }`) on trip site services and shop entries; record genres from Navidrome; trips stop naming catalog shops (partially supersedes 0214, 0215) | Accepted (amended by [0224](0224-record-picks.md): the carry moves under `library`; amended by [0267](0267-physical-media-offer-count.md): optional `count`) |
| [0223](0223-van-shared-playback-formats.md) | The van shares playback formats while a trip map is loaded (`tuning.vanPlayback`, `shopAccess.setSharedPlayback`; amends 0160) | Accepted |
| [0224](0224-record-picks.md) | Record picks: designer-chosen albums from any source (`PhysicalMediaPick`, `PhysicalMediaStock` = `library` carry + `picks`), track-scoped `grantMetadataSourceAccess` (`trackId`), `getAlbumTrackIds` (amends 0088, 0222) | Accepted. Decision 10 partially superseded by [0230](0230-studio-navidrome-snapshot.md). Amended by [0267](0267-physical-media-offer-count.md) (`count`) |
| [0225](0225-pull-off-sign-hold.md) | Pulling off holds signs and skip polls for sites within 3 mi past the stop until the van leaves (`pullOffHold`; amends 0213) | Accepted |
| [0226](0226-system-message-actions-and-theme-icons.md) | System message `meta.action` button (game modal tab target via `navigateToTarget`), Lucide names in `meta.icon`, poll theme `optionIcon` (amends 0216) | Accepted |
| [0227](0227-road-trip-van-motion-and-refill-window.md) | Room-scoped `roadTripVanMotionMachine` for van flourishes; `TripStore.fuel.refill` window animates the gauge during refuels | Accepted |
| [0228](0228-trip-events.md) | Trip events: incidents composed from presets (`map.events`, `compileEventSteps`, families, beats; partially supersedes 0213 decision 12 and 0215's `scriptedEvents`) | Superseded by [0295](0295-one-stop-list-and-event-challenges.md) |
| [0229](0229-poll-presentation-subject-id.md) | Poll presentation `subjectId`: the id of whatever a plugin poll's sign names (amends 0216) | Accepted |
| [0230](0230-studio-navidrome-snapshot.md) | Game Studio Navidrome snapshot: live Subsonic or read-only `navidrome.db`; pick id is `album.id` (partially supersedes [0224](0224-record-picks.md) decision 10) | Partially superseded by [0243](0243-studio-navidrome-login.md) (live login source). The snapshot, pick ids, and file mode stand |
| [0231](0231-trip-flow-and-branches.md) | Trip flow (one statechart of flat typed machines behind `dispatch`) and trip branches: layers, routes, outcomes, choices (`linearize`, `describeTripFlow`; amends 0213 d5 and 0228) | Partially superseded by [0236](0236-trip-defined-maps.md). Amended by [0295](0295-one-stop-list-and-event-challenges.md) (event choices are poll options) |
| [0232](0232-site-departure-outcomes.md) | Site `onDepart` outcomes apply when the van leaves a stop, while the trip is still driving (amends 0231) | Partially superseded by [0245](0245-story-beats.md) (unified `beats`) |
| [0233](0233-site-parked-status.md) | Site `parkedStatus` replaces the van's "Parked" word while stopped there | Accepted |
| [0234](0234-poll-presentation-body.md) | Poll presentation `body`: the sentence under a themed poll's headline (amends 0216) | Accepted |
| [0235](0235-site-departure-narrative.md) | Site `departNarrative` posts when the van leaves a stop, before `onDepart` outcomes; `narrative` is the on-visit prose (amends 0220, 0232) | Partially superseded by [0245](0245-story-beats.md) (unified `beats`) |
| [0236](0236-trip-defined-maps.md) | Trip-defined maps (`map.maps`, `road-trip:map-{id}`) unlock every locked layer that opts in via `layers[].maps`; replaces Local Map and `unlockItems` (partially supersedes 0231) | Accepted |
| [0237](0237-trip-books-gas-canister-weighted-votes.md) | Trip books (series levels, reader buffs cleared at trip end, van knowledge credited on incident signs), a driving-only Gas Canister that tops up without resolving anything, multipliers on positive gains only, `shop:price` modifiers, and one-shot weighted poll votes | Accepted |
| [0238](0238-site-system-message.md) | Site system messages: the site narrative System message select can post the info-alert row with the site icon (amends 0220) | Accepted |
| [0239](0239-trip-conditions-and-key-items.md) | Trip conditions (`when` on outcomes, narrative cases, and shop offers; snapshot semantics; `ConditionFacts`) and trip key items (`map.keyItems`, `road-trip:key-{id}`, held by the van; `give-key`, `take-key`, `give-item` outcomes) | Partially superseded by [0245](0245-story-beats.md) (decision 11, first-match cases) |
| [0240](0240-narrative-sound-effects.md) | Narrative sound effects (`narrativeSounds` on sites and the trip map; Game Studio CDN upload for mp3/wav/ogg) | Accepted |
| [0241](0241-scheduler-voicemail-inbox.md) | Scheduler voicemail inbox (platform-admin REST list/hide, shared `@repo/voicemail-inbox`) | Accepted |
| [0242](0242-segment-theme-audio.md) | Segment theme audio (public CDN `themeAudioUrl`, activation hook via bridge `playUrl` ducked sidechain) | Partially superseded by [0279](0279-remove-segment-farrago-cues.md) and [0282](0282-clips-through-the-audio-engine.md) (Simple mode plays it in the engine) |
| [0243](0243-studio-navidrome-login.md) | Game Studio saves one Navidrome login in `studio-library.json`, edited from a header popover; env and daemon config remain the fallback (partially supersedes [0230](0230-studio-navidrome-snapshot.md)) | Accepted |
| [0244](0244-trip-sim-rewind-and-auto-pace.md) | Trip simulator checkpoint rewind (`capture`/`restore`) and timed auto-play pace (`1x`–`8x`) on the sim page (amends [0221](0221-game-studio-trip-simulator.md)) | Accepted |
| [0245](0245-story-beats.md) | Unified story beats (`beats`) on sites and events: arrival, elapsed minutes, and departure with `when`, `narrative`, and `outcomes` (partially supersedes [0228](0228-trip-events.md), [0232](0232-site-departure-outcomes.md), [0235](0235-site-departure-narrative.md), [0239](0239-trip-conditions-and-key-items.md)) | Accepted. Amended by [0295](0295-one-stop-list-and-event-challenges.md) (event step outcomes) |
| [0246](0246-give-physical-media.md) | Physical media in `give-item` outcomes (`pick` and `library` modes, `distinct` per recipient, `ShopAccessCapability.resolvePhysicalMediaGive`) | Accepted |
| [0247](0247-story-beat-user-effects.md) | Ambient user effects from story beats (`apply-effect` outcome, `USER_EFFECT`, `GameSessionPluginAPI.applyAmbientModifier`) | Accepted |
| [0248](0248-key-item-gated-events.md) | Key-item gated trip events (event-level `when`; skipped entirely at its mile, fuel events as an ordered fallback chain) | Accepted. Amended by [0295](0295-one-stop-list-and-event-challenges.md) (`stops`) |
| [0249](0249-story-beat-item-effects-catalog.md) | Every item interface and text effect for `apply-effect` (`USER_EFFECT_CATALOG`, per-effect stack caps, optional `stacks`; partially supersedes [0247](0247-story-beat-user-effects.md)) | Accepted |
| [0250](0250-trip-editor-card-render-isolation.md) | Trip editor card render isolation (`TripCardDraft` slice, id-based stable callbacks, stable derived props, collapsible Story sections) | Accepted |
| [0251](0251-story-beat-van-effects.md) | Timed van effects from story beats (`van-effect`: speed, economy, immunity, headway, waive-fee; `TripState.grants` + `factor` threshold) | Accepted. Amended by [0295](0295-one-stop-list-and-event-challenges.md) (`loan-part` replaces immunity and headway) |
| [0252](0252-story-beat-polls.md) | Story beat polls (`poll` outcome, `{ chose, option }` condition, stop-local `BeatRun.decisions`, deferred arming) | Accepted. Amended by [0295](0295-one-stop-list-and-event-challenges.md) (option results) |
| [0253](0253-story-beat-depart.md) | Leave a site from a story beat (`depart` outcome; rejected on departure beats; an open gas fund still holds the van) | Accepted |
| [0254](0254-site-dialogue.md) | Site dialogue: trip-map `characters` roster and beat `speaker`; posts as system `meta.type: "dialogue"` speech bubbles (amends 0220 / 0238 for person-voice) | Partially superseded by [0256](0256-trip-history-dialogue.md) (Trip tab portraits) and [0265](0265-trip-character-cap.md) (roster cap); the rest stands |
| [0255](0255-story-beat-give-coin.md) | Give coins from a story beat (`give-coin` outcome: amount to everyone or one random online traveler) | Accepted |
| [0256](0256-trip-history-dialogue.md) | Trip tab history shows a character portrait bubble beside each spoken line (`narrativeLines`; amends 0254 decision 6) | Accepted |
| [0257](0257-host-layer-and-key-controls.md) | Host controls for layers and key items (admin-socket `hostBoard` roster; `setLayer` / `setKeyItem` reuse host flow events; spoiler-safe store) | Accepted |
| [0258](0258-queue-rewards-plugin.md) | Queue rewards plugin (separate from loyalty; pay `score`+`coin` on `QUEUE_CHANGED` with optional log decay) | Accepted |
| [0259](0259-story-beat-reveal-site.md) | Reveal a stop from a story beat (`reveal` outcome → `SITE_REVEAL`; amends [0213](0213-road-trips-v1.md) fog of war) | Accepted |
| [0260](0260-story-beat-van-parts.md) | Install and remove van parts from story beats (`install-part` / `remove-part`; lasting `TripState.parts`, Van-tab Mods credit; Deluxe Tires rename) | Accepted |
| [0261](0261-beat-condition-moment.md) | When an elapsed beat's condition is checked (`whenAt`: arrival snapshot vs live keys at the minute; amends [0245](0245-story-beats.md)) | Accepted |
| [0262](0262-story-beat-shop-price.md) | Adjust shop prices from a story beat (`adjust-price`: stay-scoped round scale; mark up, mark down, or free) | Accepted |
| [0263](0263-hosted-trip-maps.md) | Hosted trip maps at maps.listeningroom.club (S3 + CloudFront, admin auth like scheduler, Postgres studio copies, API art publish) | Accepted. Amended by [0296](0296-reuse-from-saved-trip-maps.md) (saved maps are the reuse library), [0297](0297-static-sites-on-s3-and-cloudfront.md) (the other static sites followed) |
| [0264](0264-browser-navidrome-sqlite.md) | Hosted maps open a designer-picked navidrome.db in-browser via sql.js; shared `@repo/navidrome-db` queries (amends 0230 / 0263) | Accepted |
| [0265](0265-trip-character-cap.md) | Trip character roster cap is 24 (`TRIP_CHARACTERS_MAX`; amends [0254](0254-site-dialogue.md) decision 1) | Accepted |
| [0266](0266-show-segment-trip-map.md) | Show-segment hosted Trip Map attachment (`trip_map_id` on placement; activation calls `loadMap`; amends [0263](0263-hosted-trip-maps.md) paste-only handoff) | Accepted |
| [0267](0267-physical-media-offer-count.md) | Per-stop physical media offer count (`count` 1–8 or `"all"` on stock; omitted draws 3) | Accepted |
| [0268](0268-status-bar-plugin-area.md) | Status bar plugin area (above the chat from `sm` up; amends [0213](0213-road-trips-v1.md) strip area) | Partially superseded by [0269](0269-status-bar-in-reactions-row.md) (phone slot); the rest stands |
| [0269](0269-status-bar-in-reactions-row.md) | Status bar takes the phone reactions row (heart and smile stay; chips open from the smile) | Accepted |
| [0270](0270-elapsed-beat-recap.md) | Elapsed story beats in the trip recap (`elapsedNarrative` recorded when a minute-beat fires; Trip tab and room export; amends [0245](0245-story-beats.md) and [0256](0256-trip-history-dialogue.md)) | Accepted |
| [0271](0271-trip-exit-polls-export-once.md) | Trip exit polls appear once in the room export (timeline only; `omitPollIds`; amends [0219](0219-trip-timeline-room-export.md)) | Accepted |
| [0272](0272-trip-summary-speech-quotes.md) | Trip summary spoken lines are blockquotes a page can render as portrait bubbles (amends [0219](0219-trip-timeline-room-export.md)) | Accepted |
| [0273](0273-trip-summary-beat-timestamps.md) | Trip summary story-beat lines carry the fire clock (`at` on the line; amends [0256](0256-trip-history-dialogue.md) / [0272](0272-trip-summary-speech-quotes.md)) | Accepted |
| [0274](0274-stop-challenges-and-queued-tracks.md) | Stop challenges and queued tracks (`challenge` / `enqueue` outcomes, `{ solved }` condition, challenge hold, chat solve in `transformChatMessage`; amends 0245, 0252, 0253) | Accepted. Amended by [0295](0295-one-stop-list-and-event-challenges.md) (challenges on events, gear, time limits) |
| [0275](0275-native-broadcast-console-runtime-modes.md) | Native broadcast console with Advanced and Simple runtime modes | Partially superseded by [0278](0278-optional-console-room-web-view.md) (room web view is optional), [0280](0280-bundled-audio-only-mpv-and-ffmpeg.md) (mpv is bundled), [0281](0281-simple-mode-audio-engine-process.md) (Simple mode engine process), and [0288](0288-mac-app-without-advanced-mode.md) (no runtime modes; the app runs Bridge itself) |
| [0276](0276-self-signed-console-signing-identity.md) | Self-signed signing identity for the broadcast console | Accepted |
| [0277](0277-console-google-signin-system-session.md) | Console Google sign-in uses the system authentication session and a one-time cookie handoff | Accepted |
| [0278](0278-optional-console-room-web-view.md) | Console room web view is optional so the DJ Mac need not join as a listener | Accepted |
| [0279](0279-remove-segment-farrago-cues.md) | local-remote no longer fires Farrago tiles from segments | Accepted |
| [0280](0280-bundled-audio-only-mpv-and-ffmpeg.md) | The Mac app ships its own audio-only mpv and ffmpeg | Accepted |
| [0281](0281-simple-mode-audio-engine-process.md) | Simple mode audio engine as its own process, with shared DSP, process taps, and an aggregate clock | Partially superseded by [0284](0284-hardware-mixer-mode-and-tap-device.md) (the taps have a device of their own), [0287](0287-soundboard-remote-on-the-network.md) (the soundboard page is on the network), and [0288](0288-mac-app-without-advanced-mode.md) (the app has no other mode) |
| [0282](0282-clips-through-the-audio-engine.md) | Speech, voicemail, and themes play through the audio engine in Simple mode | Partially superseded by [0288](0288-mac-app-without-advanced-mode.md) (the environment chooses the player) |
| [0283](0283-going-live-from-the-audio-engine.md) | The audio engine broadcasts to the station itself in Simple mode | Accepted |
| [0284](0284-hardware-mixer-mode-and-tap-device.md) | Simple mode can use a hardware mixer, and the process tap has its own device | Accepted |
| [0285](0285-built-in-maximizer-instead-of-plug-ins.md) | Simple mode has a built-in maximizer and loudness meter instead of hosting plug-ins | Accepted |
| [0286](0286-built-in-soundboard.md) | Simple mode has a built-in soundboard, kept and played by the audio engine | Partially superseded by [0288](0288-mac-app-without-advanced-mode.md) (the app has no Farrago page) |
| [0287](0287-soundboard-remote-on-the-network.md) | Other devices on the network can play the built-in soundboard from a web page | Accepted |
| [0288](0288-mac-app-without-advanced-mode.md) | The Mac app mixes every show itself and runs Bridge directly, without `local-remote` | Accepted |
| [0289](0289-in-app-updates-with-sparkle.md) | In-app updates with Sparkle and GitHub releases | Accepted |
| [0290](0290-spotify-in-the-mac-app.md) | The Mac app plays Spotify in its own web view, with Chrome as the fallback | Accepted |
| [0291](0291-a-commanded-track-must-be-heard.md) | A commanded track must be heard | Accepted |
| [0292](0292-playback-controls-over-http.md) | Playback controls over HTTP | Accepted |
| [0293](0293-sound-check-listens-to-real-players.md) | The sound check listens to real players | Accepted |
| [0294](0294-final-mix-to-a-virtual-device.md) | The final mix can go to a virtual device | Accepted |
| [0295](0295-one-stop-list-and-event-challenges.md) | One stop list (`map.stops` of sites and events, `schemaVersion` 2) and challenges on events (gear, `pace`, `onExpire`, step outcomes; supersedes 0228, amends 0215, 0231, 0245, 0248, 0251, 0252, 0274) | Accepted |
| [0296](0296-reuse-from-saved-trip-maps.md) | Reuse sites and characters from saved trip maps (`libraryFromMap`, copies without story; amends 0215, 0263) | Accepted |
| [0297](0297-static-sites-on-s3-and-cloudfront.md) | Web, scheduler and archive on S3 and CloudFront, deployed by GitHub Actions; DNS stays on Netlify (amends 0199 §5, 0263) | Accepted |

## Creating a New ADR

1. Copy the template below into a new file: `docs/adrs/NNNN-title.md` (use the next available number, zero-padded to 4 digits).
2. Fill in the Context, Decision, and Consequences sections.
3. Add an entry to the index table above.

### Template

```markdown
# NNNN. Title

**Date:** YYYY-MM-DD
**Status:** Accepted | Proposed | Deprecated | Superseded by [NNNN]

## Context

Why this decision was needed.

## Decision

What was decided.

## Consequences

What follows from the decision -- both positive and negative.
```
