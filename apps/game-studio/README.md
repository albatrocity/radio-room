# Game Studio

Game Studio is a local sandbox for testing in-game items, shopping sessions, coins, modifiers, and road-trip maps. It does **not** need Docker, Redis, or the main API—only Node.js and this repository.

**Hosted trip maps:** designers without a local clone can author and simulate maps at [maps.listeningroom.club](https://maps.listeningroom.club) (platform-admin login, same as the scheduler). See [ADR 0263](../../docs/adrs/0263-hosted-trip-maps.md) and [infra/maps/README.md](../../infra/maps/README.md). For local album picks on the hosted app, load a checkpointed `navidrome.db` in the header ([ADR 0264](../../docs/adrs/0264-browser-navidrome-sqlite.md)); the file stays in that browser tab. This README is the local engineer loop (`make game-studio`), including the Room UI preview and Navidrome library.

**Local Docker (same mode as production):** `docker compose up maps` serves Game Studio with `VITE_STUDIO_MODE=maps` at **http://127.0.0.1:8006**. Saves go to Postgres via `/api/maps` (what the scheduler’s Road trip map picker lists). Port **8006** is intentional so it does not collide with `make game-studio` on **8005** (filesystem saves under `apps/game-studio/maps/`). The API needs `MAPS_URL=http://127.0.0.1:8006` (compose sets this by default).

`make game-studio` starts the sandbox and a preview of the real room page side by side. You edit in Game Studio. The room page is what listeners see.

## What you will edit

All current items, shop definitions, and use/sell behaviors for the studio live in **`packages/plugin-item-shops/`** (for example `items/`, `shops/`, and `behaviors`). Game Studio imports that package directly. Change code there, save, and the dev server will hot-reload your work.

Road-trip maps are authored in the studio itself (**Trip maps** in the header). Saved maps land in `apps/game-studio/maps/`.

---

## First-time setup (new to this repo)

You only need the monorepo root—do not run `npm install` only inside `apps/game-studio`; workspaces link `@repo/*` packages from the root.

### 1. Install Node.js

This repository needs **Node.js 22.16 or newer**. The version to install is in [`.nvmrc`](../../.nvmrc) (`22.16.0`). Node 20 is not supported.

Install Node through a version manager so you can switch versions later:

| Platform      | Tool                                                          | Install                                                                                                                                                             |
| ------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| macOS / Linux | **[nvm](https://github.com/nvm-sh/nvm)**                      | Follow the [nvm install instructions](https://github.com/nvm-sh/nvm#installing-and-updating), then run the commands below in Terminal.                              |
| Windows       | **[nvm-windows](https://github.com/coreybutler/nvm-windows)** | Install from the [releases page](https://github.com/coreybutler/nvm-windows/releases), then open **PowerShell** or **cmd** (elevated if the installer requires it). |

**macOS / Linux (nvm)** — from the repository folder (the one that contains `.nvmrc`), install and select that version:

```bash
nvm install
nvm use
```

`nvm install` with no version reads `.nvmrc`. If you are not in the repository folder yet, use `nvm install 22.16.0` and `nvm use 22.16.0`.

**Windows (nvm-windows)** — install **22.16.0** or a newer 22.x release:

```text
nvm list available
nvm install 22.16.0
nvm use 22.16.0
```

Use the same version string for both `install` and `use`.

Check in a terminal:

```bash
node -v
npm -v
```

You should see **v22.16.0** or a newer 22.x release. If you see `v20`, switch with the `nvm use` command above before continuing.

### 2. Get the repository

**Recommended:** Install **[GitHub Desktop](https://desktop.github.com/)**, sign in to GitHub, and use **File → Clone repository** to clone this repo (fork or upstream) into a folder on your machine. Open that folder in your editor and continue with step 3.

**Optional:** To clone from the command line on **Windows**, install **[Git for Windows](https://git-scm.com/download/win)** and use Git Bash or PowerShell:

```bash
git clone <your-fork-or-upstream-url> radio-room
cd radio-room
```

macOS users who already have Git (e.g. via Xcode Command Line Tools) can run the same commands in Terminal. Use whatever folder name you chose when cloning.

### 3. Install dependencies (required: repository root)

From the **root** of the repository (the folder that contains `package.json` and `apps/`):

```bash
npm install
```

This installs all workspaces, including `apps/game-studio` and `packages/plugin-item-shops`.

You can start the studio as soon as `npm install` finishes. You do **not** need Docker, an AWS login, Spotify keys, or a music library for the first run. Those are only for publishing trip art and for searching records, covered further down.

---

## Run Game Studio

From the **repository root** (the folder that contains `package.json`, `apps/`, and the `Makefile`):

```bash
make game-studio
```

Leave that terminal open. It starts **three** programs and labels their logs `bridge`, `studio`, and `web`:

1. **`studio-bridge`** — a small stand-in for the API, on **http://127.0.0.1:3099**. Game Studio sends the sandbox to it; the room page reads from it.
2. **Game Studio** — the editor, on **http://localhost:8005**.
3. **The room preview** — the real web app, on **http://localhost:8000**, pointed at the bridge instead of the main API.

After a few seconds it tries to open **two** pages in your default browser (**macOS:** `open`, **Linux:** `xdg-open`):

- **http://localhost:8005** — Game Studio. This is where you edit.
- **http://localhost:8000/rooms/studio-room** — the room listeners would see. The room id matches [`STUDIO_ROOM_ID`](./src/studio/constants.ts).

Keep **both** pages open. Closing Game Studio stops the sandbox from updating the room. If a page never appears, paste those addresses into the browser yourself. The room page can take a little longer than Game Studio; refresh it if the first load fails.

The header in Game Studio has three pages: **Sandbox** (items, shops, players), **Trip maps** (design a road trip), and **Trip sim** (play that map one step at a time).

**Game Studio only (no room preview):** if you do not need the room page:

```bash
npm run dev -w game-studio
```

That opens nothing by itself. Go to **http://localhost:8005**.

**Windows without `make`:** from the repository root, start the same three programs:

```bash
npx concurrently -n bridge,studio,web -c blue,green,magenta \
  "npm run dev -w studio-bridge" \
  "npm run dev -w game-studio" \
  "npm run dev:studio-bridge -w web"
```

Then open **http://localhost:8005** and **http://localhost:8000/rooms/studio-room** yourself.

`npm run dev -w game-studio` alone does **not** start the room preview.

If you want `make` on Windows, you can install it (e.g. [Chocolatey](https://chocolatey.org/): `choco install make`, or [Scoop](https://scoop.sh/): `scoop install make`, or use **WSL** and run the Linux flow there).

---

## Preview the real Room UI

**`make game-studio`** already starts the room preview and tries to open both pages. Use plain **`npm run dev -w web`** only when pointing at the full stack API—not for `studio-room` preview (port **3000** has no stub room).

Uses [`apps/web/.env.studio-bridge`](../../apps/web/.env.studio-bridge) (`VITE_API_URL=http://127.0.0.1:3099`). Alternatively: `VITE_API_URL=http://127.0.0.1:3099 npm run dev -w web`.

Room id matches [`STUDIO_ROOM_ID`](./src/studio/constants.ts).

Use a **username / identity that exists in your Game Studio sandbox** (session storage / stored user in the web app), or sign in as the first sandbox user—otherwise the bridge will still log you in as the first player it finds.

**Gifting and trading:** Start a sandbox game session (sessions default to `allowTrading: true` in Game Studio). Gift and Trade in the Room UI preview use the same sockets as production (`OFFER_GIFT` / `ACCEPT_GIFT`, `TRADE_*`) with in-memory escrow in the studio tab—keep Game Studio open so the bridge can forward commands.

**Override bridge URL from Game Studio:** set `VITE_STUDIO_BRIDGE_URL` if the bridge is not on `http://127.0.0.1:3099`.

**Road trip preview:** start the bridge with `STUDIO_BRIDGE_TRIP_PREVIEW=1` to add a sample trip (strip with gas gauge, Trip and Van tabs with installed parts and the speed breakdown, a road-sign skip poll, and road signs in all four variants) to `studio-room`. The `previewFueling` action shows the voluntary gas pool card, and `previewIncident` shows a blown tire on the Van tab and strip. The web client doesn't send the `tripPreview` handshake query, so the env var is the way to turn it on for the Room UI. See [`apps/studio-bridge/README.md`](../studio-bridge/README.md#road-trip-preview).

---

## Trip map editor

Open **Trip maps** in the header (**http://localhost:8005/#/trip-maps**) to design road-trip maps ([ADR 0215](../../docs/adrs/0215-trip-maps-portable-json.md)). It imports only the pure `@repo/road-trip-map` package; no plugin code runs.

The page has two setting blocks, then add-buttons, a route timeline, and a **roads board** (the cards you actually edit) with a sidebar.

- **Trip** sets the map id, title, drive minutes, optional deadline, planned departure, **room type** (jukebox, radio, or live — lint warns when a shop offer isn't sold in that room; the default is radio), funds mode, and the voluntary pool window. **Preview cost scale** and **Room wallets** are estimates for the gas bill (the default wallet total is 12 × 500 coins). **Scale locations**, under drive minutes, keeps sites, events, and side roads in the same place along the drive when you change its length; stop lengths stay the same. Trip **narrative sounds** (the clip that plays when the van departs) sit under this block.
- **Van** sets base mph, tanks per trip, tank size, and the low-fuel share. **Van plays** picks which record formats the van's stereo plays for everyone while the map is loaded, and whether it plays them without wear ([ADR 0223](../../docs/adrs/0223-van-shared-playback-formats.md)); a stop selling a format the van can't play gets a lint warning.
- **Add site** offers a blank site (you type the name and slug) or a preset: Gas station, Mechanic, Record shop, Venue (destination). The same choices appear in the board's "+ Insert" popover and when you click a road or layer on the timeline.
- **From a saved map…** ([ADR 0296](../../docs/adrs/0296-reuse-from-saved-trip-maps.md)) copies a site or character out of another saved map. It's in **Add site**, the "+ Insert" popover, **Add branch**, and (as **+ From map**) the sidebar's Characters section. A site brings its art, lore, shop, services, and the people who live there or speak there without a home; its story beats, placement, and stop settings stay behind. Offers that depend on the other trip (its keys, its maps, or a condition) are left out, and the toast says how many. Later edits to either copy don't affect the other. Locally the picker reads `apps/game-studio/maps/`; hosted, it reads the maps in Postgres.
- **Add branch** is four separate buttons. **Route** is a side road. **Layer** is a named group of stops that stay hidden until something unlocks them; the sidebar lists layers, and the eye icon hides one from the board while you edit. **Map** is an item this trip can sell (`road-trip:map-{id}`). A layer opts into the maps that reveal it; using the map unlocks every still-locked layer that lists it ([ADR 0236](../../docs/adrs/0236-trip-defined-maps.md)). **Key** is a named object the van holds once (`road-trip:key-{id}`). It does nothing by itself: give it from a site's visit or departure, sell it from a shop, and read it with a condition. The Flow panel lists who gives, takes, sells, and reads each key. Buying one in a room moves it from the buyer into the van. A side route can require an unlocked layer (**+ Requires unlocked layer** in route settings): it becomes a purple pill such as "only while Overlook is unlocked", and the fork card on the parent road shows the same pill.
- The timeline shows the main road and any side roads. Drag a pin to set its mile. Faint ticks show where each site reveals at base speed. The fuel curve under the route is the gauge if nobody votes. **Gas if nobody votes**, in the sidebar, lists each gas site's arrival level, gallons, and cost at the preview cost scale. A gas desert shows up in the lint panel.
- Stops and events are edited on **cards** on the roads board, in mile order. Click a gap between two stops to insert a site or event there. Selecting a pin scrolls its card into view. A layer, map, or key opens in the sidebar instead. The **route outline** above the board stays in the page (zoom, drag pins, gas curve). On a wide layout, a **vertical minimap** sticks beside the board: one column per road, clustered stop markers, and a band for the stretch on screen; drag it to scroll there. **Undo** / **Redo** (⌘Z / ⌘⇧Z) cover the session draft.
- A stop card previews its skip poll. **Story beats** ([ADR 0245](../../docs/adrs/0245-story-beats.md)) are the stop's timeline: arrival, elapsed minutes while parked, and departure. Each beat can post a chat narrative (with an optional presentation: plain prose, a road sign, or an info / success / warning / error alert) and a list of outcomes. Outcomes can unlock or lock a layer, divert onto a route, **give or take a key item**, **give an item** to everyone online or one traveler, **apply a timed UI effect**, grant a timed **van effect** (speed, economy, a loaned part, or a fee waiver) ([ADR 0251](../../docs/adrs/0251-story-beat-van-effects.md)), open a mid-stop **room poll** whose answers can each post a line and run outcomes, and whose winner later beats can require ([ADR 0252](../../docs/adrs/0252-story-beat-polls.md)), open a **challenge** that holds the van until the room solves it ([ADR 0274](../../docs/adrs/0274-stop-challenges-and-queued-tracks.md), [0295](../../docs/adrs/0295-one-stop-list-and-event-challenges.md)), or **Leave now** to end the stay early (not on a departure beat; an open gas fund still holds the van) ([ADR 0253](../../docs/adrs/0253-story-beat-depart.md)). Each story beat, outcome, and shop offer can carry a **condition**: a key the van holds, or (on the same stop) which option won a story poll — click **+ Condition** once the trip has keys or an earlier beat opens a poll; it becomes an amber or ballot pill. A deeper condition shows as JSON. The Flow panel and the overview export draw conditions the same way. Key conditions are checked when that behavior fires, against the van as it is then, so a key given in the same outcome list does not satisfy a later `when` ([ADR 0239](../../docs/adrs/0239-trip-conditions-and-key-items.md)); poll conditions wait until that poll closes.
- **Services** on the card toggles gas (with its price), Mechanic (an Engine Failure tow destination), and **Sells physical media** in two halves that pool into one bin. **From the room's library** ticks formats and adds genre chips to narrow the bin, or leaves both empty to sell every record in the library; genres must match the album's Navidrome genre ([ADR 0222](../../docs/adrs/0222-physical-media-carry.md)). **Picked albums** searches Spotify and your Navidrome (or takes a pasted Spotify album link) and saves a snapshot of each album into the map, with a format select and editable lore ([ADR 0224](../../docs/adrs/0224-record-picks.md)). Lookups go through studio-bridge, so `make game-studio` has to be running. For local albums, the header **Live | Database** control switches between a live Subsonic login and a read-only `navidrome.db` file pointer ([ADR 0230](../../docs/adrs/0230-studio-navidrome-snapshot.md)); pick ids are that file's `album.id`, so use a copy of the DJ Mac database when maps must resolve in the room. File mode has no covers. Spotify still needs studio-bridge env (see [studio-bridge](../studio-bridge/README.md#record-picker-lookups)). Each traveler sees a sample of records drawn from both halves (3 by default, or 1–8 / every record in the bin — [ADR 0267](../../docs/adrs/0267-physical-media-offer-count.md)). The shop section builds custom offers from the shared catalog (Item Shops, van parts and consumables, and the other road-trip items) plus this trip's maps and keys: search, set a price and stock, and remove. Shop **Opening message** is a separate line, posted only when that shop opens. Room-restricted items and Sweetwater or Green Room shop effects are marked on the row. A shelf lists 12 offers. **Show N random picks per traveler** turns the list into a pool of up to 40, with a preview of one traveler's shelf. **Buyback rate** applies to everything the stand buys back, records included.
- **Events** ([ADR 0295](../../docs/adrs/0295-one-stop-list-and-event-challenges.md)) are stops without a road sign: they happen while the van drives. **Add event** offers starting points: Traffic jam, Blown tire, Engine failure, Out of gas, Pulled over, and Story only. The card has a name, icon, placement, an optional stop time with its status, and the same **story beats** as a site. What the van does follows from the beats, and a badge says which: it drives past, drives on while the room votes, slows, or is held. A poll alone never stops the van. A **challenge** stops the van, or makes it crawl, until someone answers in chat, uses an item you ticked, or time runs out; "When it's solved" and "If time runs out" each take a line and outcomes. With no time limit the van waits until the host releases it. Events also have four outcomes that sites don't: **Room pays**, **Wait**, **Tow and repair**, and **Fuel truck**. They run in order, after any challenge or poll. Once an event that held or slowed the van clears, only timed beats that check its poll or challenge still post; **Leave now** drops those too. Mile events are orange pins below the route; drag them or set the mile. An out-of-fuel event has no mile: it replaces the built-in one when the tank runs dry. The card shows what the event would cost with no parts installed, and marks the fees the AAA Card would cover. A tow with no Mechanic ahead shows up in the lint panel. An event can also **require a key item**: when the van reaches the mile without it, the whole event is skipped; several out-of-fuel events are tried in order and the first whose requirement holds runs ([ADR 0248](../../docs/adrs/0248-key-item-gated-events.md)). Key-gated cards get an amber edge. Story beats on sites and events read as a timeline: the timing select is the coloured chip (green start, blue timed, grey end), and **+** between two beats inserts one timed to fall between them. Maps in the older two-list format don't open; a saved draft in that format is set aside, and the editor offers it as a download.
- **Look & lore** on the stop card takes an image, a 3D model (`.glb`, 2 MB max), and Markdown lore: drop a file or click to pick one. The model previews on a live 3D stage. **Narrative sounds** on a stop are arrival and departure; trip departure is on the Trip block ([ADR 0240](../../docs/adrs/0240-narrative-sound-effects.md)). Sounds take MP3, WAV, or Ogg (2 MB max) the same way. Files publish to the asset CDN through a dev-only middleware (`/__studio/assets`, [ADR 0218](../../docs/adrs/0218-shared-model-viewer-and-studio-site-assets.md)) that uses **your** AWS credentials: put `AWS_PROFILE=<profile>` in `apps/game-studio/.env.local` (or export it) and run `aws sso login --profile <profile>`; the profile needs the map-designer policy from `infra/cdn`. `make game-studio` also reads `apps/game-studio/.env` when that file exists. Images are re-encoded to WebP; identical files are reused. Until an upload finishes, it counts as a lint error and Copy JSON / Save stay disabled. Without credentials, the section says so and you can still paste CDN URLs. You can design the whole map without AWS. Optional: `ASSET_S3_BUCKET` and `VITE_ASSET_CDN_BASE_URL` override the bucket and CDN base.
- The sidebar **Lint** panel uses the same rules as loading a map in a room. Click an issue that names a site to select it. Art that isn't on the asset CDN is a warning. **Flow** lists forks, layers, maps, keys, and paths. **Projections (main road)** shows drive time if the room skips every optional stop, follows poll defaults, or stops everywhere.
- **File** stays pinned at the top of the editor. **Copy JSON** pastes into road-trip's **Load map** action in a room. **Export overview** downloads `<id>-overview.html`, a readable copy of the map, once the draft parses. **Save** writes `apps/game-studio/maps/<id>.json` through a dev-only middleware (`/__studio/trip-maps`), or to Postgres via `/api/maps` in hosted maps mode. **Open** reloads a saved map and **Import JSON** loads pasted JSON. In hosted maps mode, **Delete map…** removes a saved map from the database (detach it from any show segment in the scheduler first, or delete fails with 409). **Reset map** clears sites, events, routes, layers, maps, and key items; trip and van settings stay. Your working draft is kept in localStorage.

---

## Trip simulator

Open **Trip sim** in the header (**http://localhost:8005/#/trip-sim**) to play a Trip Map one timeline event at a time against the Room UI preview ([ADR 0221](../../docs/adrs/0221-game-studio-trip-simulator.md)). It runs the real trip runtime from `@repo/plugin-road-trip/sim` in the browser; the API, Redis, and the scheduler stay off.

- **Load** the Trip map editor draft or a saved `maps/<id>.json`. A map with lint errors doesn't start; fix it in the editor.
- **Depart**, then **Next event** fires the next pending thing: a reveal, an exit poll opening or closing, a junction or story poll, an arrival, the end of a stop, a fuel threshold, a map event, an event's story beat, a challenge running out of time, or an event step. The panel shows the sim clock, T+ from departure, the mile, the speed, and what fires next. **End trip** is available while the van is driving. The timeline lists every logged event, plus narrative lines and sound cues as they fire.
- **Decisions** are made here, before stepping: exit poll votes (a tie or no votes uses the site's default), junction and story polls, voluntary chip-ins, items that solve the open challenge (Fix-a-Flat, CB Radio), solving or giving up a challenge, a host skip, **layers**, **key items**, and **maps**. Toggle a layer or a key as the host; the panel lists what the van holds. **Use** on a map unlocks every still-locked layer that opts into it, as if a traveler bought it and used it. Stops already behind the van are missed when a layer unlocks. Found narratives and item handouts show up in the room chat. The host incident buttons start the built-in Traffic jam, Blown tire, or Engine failure presets; custom variations fire at their mile.
- With `make game-studio` running, every change updates `studio-room`: the strip, Trip and Van tabs, road signs and narrative in chat, the road-sign exit poll, and the pool card. The van doesn't glide between steps; it sits where the sim is. Votes and chip-ins in the room don't change the simulation. No env flag is needed, and the sim replaces the `STUDIO_BRIDGE_TRIP_PREVIEW` fixture while loaded.
- **Reset** unloads the sim and clears its chat lines and poll from the room. The sim survives switching studio pages, not a page reload.
- At a stop with a shop, the sandbox's Item Shops opens a real round, so the room's **Item Shop** tab shows the stop's offers and record bin (starting a sandbox game session if none is running). Records come from the header's active local source (live Navidrome or a `navidrome.db` snapshot) through studio-bridge, as a bridge room's would, and Spotify picks stock too. Without a reachable local library, a library-only bin is unavailable, as it would be in a room without the Media Bridge.
- **Live** is one Navidrome login, edited from the header's Connection popover and saved on this machine ([ADR 0243](../../docs/adrs/0243-studio-navidrome-login.md)). `NAVIDROME_*` or the Media Bridge daemon config is used when nothing is saved.
- Automatic-mode levies split three sample wallets.

---

## Useful commands (from repository root)

| Command                              | Purpose                                                                              |
| ------------------------------------ | ------------------------------------------------------------------------------------ |
| `make game-studio`                   | Bridge (**3099**) + Game Studio (**8005**) + room preview (**8000**); opens both pages |
| `npm run dev -w game-studio`         | Game Studio only (**8005**). No room preview.                                        |
| `npm run dev -w studio-bridge`       | Bridge only (**3099**)                                                               |
| `npm run dev:studio-bridge -w web`   | Room preview only (**8000**), pointed at the bridge                                  |
| `npm run build -w game-studio`       | Production build into `apps/game-studio/dist`                                        |
| `npm run check-types -w game-studio` | Typecheck the app                                                                    |

---

## Notes

- **State:** Progress is stored in the browser (localStorage) so refresh and most HMR updates do not wipe the sandbox. Use the in-app **Reset** control to clear it.
- **No Docker:** You do not need `docker compose` for Game Studio. The room preview still only needs Node 22.16+ and this repo.
- **Node:** If `make game-studio` fails immediately, check `node -v`. It has to be **v22.16.0** or newer (`.nvmrc`). Run `nvm use` in the repository folder and try again.
- **Main app:** The full Listening Room stack (web app, API, etc.) is documented in the [root README](../../README.md); you can ignore it until you need it.

For plugin architecture and server-side behavior, see [Plugin Development](../../docs/PLUGIN_DEVELOPMENT.md) and [AGENTS.md](../../AGENTS.md).
