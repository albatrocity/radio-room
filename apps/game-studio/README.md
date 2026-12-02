# Game Studio

Game Studio is a **browser-only** sandbox for testing in-game items, shopping sessions, coins, modifiers, and related plugin behavior. It does **not** need Docker, Redis, or the main API—only Node.js and this repository.

## What you will edit

All current items, shop definitions, and use/sell behaviors for the studio live in **`packages/plugin-item-shops/`** (for example `items/`, `shops/`, and `behaviors`). Game Studio imports that package directly. Change code there, save, and the dev server will hot-reload your work.

---

## First-time setup (new to this repo)

You only need the monorepo root—do not run `npm install` only inside `apps/game-studio`; workspaces link `@repo/*` packages from the root.

### 1. Install Node.js (LTS)

Use a current **LTS** Node.js (the repo pins compatible versions via npm workspaces). We recommend installing Node through a version manager:

| Platform      | Tool                                                          | Install                                                                                                                                                             |
| ------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| macOS / Linux | **[nvm](https://github.com/nvm-sh/nvm)**                      | Follow the [nvm install instructions](https://github.com/nvm-sh/nvm#installing-and-updating), then run the commands below in Terminal.                              |
| Windows       | **[nvm-windows](https://github.com/coreybutler/nvm-windows)** | Install from the [releases page](https://github.com/coreybutler/nvm-windows/releases), then open **PowerShell** or **cmd** (elevated if the installer requires it). |

**macOS / Linux (nvm)** — install and select LTS:

```bash
nvm install --lts
nvm use --lts
```

**Windows (nvm-windows)** — pick an **LTS** version from the list (often an even major such as `22.x.x`):

```text
nvm list available
nvm install <version>
nvm use <version>
```

Use the same `<version>` string for both `install` and `use`.

Check in a terminal:

```bash
node -v
npm -v
```

You should see a recent LTS (e.g. v20 or v22).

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

---

## Run Game Studio

From the **repository root**:

```bash
make game-studio
```

This starts **three** dev servers:

1. **`studio-bridge`** — Socket.IO + HTTP on **http://127.0.0.1:3099**.
2. **Game Studio** — Vite on **http://localhost:8005** (sandbox UI).
3. **`apps/web`** — **`npm run dev:studio-bridge`** so **`VITE_API_URL`** points at the bridge (not the main API).

After a short delay it tries to open **http://localhost:8000/rooms/studio-room** (same room id as [`STUDIO_ROOM_ID`](./src/studio/constants.ts)) in your default browser (**macOS:** `open`, **Linux:** `xdg-open`). Use the Game Studio tab so sandbox state keeps syncing to the bridge.

Open **http://localhost:8005** anytime for the sandbox UI if you closed that tab.

**Game Studio only (no bridge):** if you do not need the web Room UI preview:

```bash
npm run dev -w game-studio
```

**Windows without `make`:** run all three dev servers yourself (from repo root):

```bash
npx concurrently -n bridge,studio,web -c blue,green,magenta \
  "npm run dev -w studio-bridge" \
  "npm run dev -w game-studio" \
  "npm run dev:studio-bridge -w web"
```

Then open **http://localhost:8000/rooms/studio-room** manually.

If you want `make` on Windows, you can install it (e.g. [Chocolatey](https://chocolatey.org/): `choco install make`, or [Scoop](https://scoop.sh/): `scoop install make`, or use **WSL** and run the Linux flow there).

---

## Preview the real Room UI

**`make game-studio`** already starts **`apps/web`** in bridge mode and tries to open **http://localhost:8000/rooms/studio-room**. Use plain **`npm run dev -w web`** only when pointing at the full stack API—not for `studio-room` preview (port **3000** has no stub room).

Uses [`apps/web/.env.studio-bridge`](../../apps/web/.env.studio-bridge) (`VITE_API_URL=http://127.0.0.1:3099`). Alternatively: `VITE_API_URL=http://127.0.0.1:3099 npm run dev -w web`.

Room id matches [`STUDIO_ROOM_ID`](./src/studio/constants.ts).

Use a **username / identity that exists in your Game Studio sandbox** (session storage / stored user in the web app), or sign in as the first sandbox user—otherwise the bridge will still log you in as the first player it finds.

**Gifting and trading:** Start a sandbox game session (sessions default to `allowTrading: true` in Game Studio). Gift and Trade in the Room UI preview use the same sockets as production (`OFFER_GIFT` / `ACCEPT_GIFT`, `TRADE_*`) with in-memory escrow in the studio tab—keep Game Studio open so the bridge can forward commands.

**Override bridge URL from Game Studio:** set `VITE_STUDIO_BRIDGE_URL` if the bridge is not on `http://127.0.0.1:3099`.

**Road trip preview:** start the bridge with `STUDIO_BRIDGE_TRIP_PREVIEW=1` to add a sample trip (strip with gas gauge, Trip and Van tabs with installed parts and the speed breakdown, a road-sign skip poll, and road signs in all four variants) to `studio-room`. The `previewFueling` action shows the voluntary gas pool card, and `previewIncident` shows a blown tire on the Van tab and strip. The web client doesn't send the `tripPreview` handshake query, so the env var is the way to turn it on for the Room UI. See [`apps/studio-bridge/README.md`](../studio-bridge/README.md#road-trip-preview).

---

## Trip map editor

Open **Trip maps** in the header (**http://localhost:8005/#/trip-maps**) to design road-trip maps ([ADR 0215](../../docs/adrs/0215-trip-maps-portable-json.md)). It imports only the pure `@repo/road-trip-map` package; no plugin code runs.

- Set route drive minutes, mph, deadline, and planned departure; add sites from the library (generic presets, including a Record shop) or a blank site with its own name and slug and drag pins to set their mile. Faint ticks show where each site reveals at base speed.
- Select a pin to edit it in the inspector, with a live preview of its skip poll. The **Lifecycle** section has two moments, each with a chat narrative, an optional system-message variant (info, success, warning, error), narrative cases, and outcomes. **On visit** posts when the van stops; the exit sign still says where it parked. **On departure** posts when the van pulls back onto the road, before its outcomes (for example, a hint that sets up an unlocked layer); ending the trip while parked, or arriving at the destination, never posts it ([ADR 0235](../../docs/adrs/0235-site-departure-narrative.md)). A **narrative case** replaces that moment's narrative when its condition holds; the first match wins and the plain narrative is the fallback. Outcomes can unlock or lock a layer, divert onto a route, **give or take a key item**, or **give an item** to everyone online or one traveler. Each outcome and each shop offer can carry a **when**: only if the van has a key, unless it does, or all/any of several keys. A deeper condition shows as JSON. Conditions are checked when that behavior fires, against the van as it is then, so a key given in the same outcome list does not satisfy a later `when` ([ADR 0239](../../docs/adrs/0239-trip-conditions-and-key-items.md)). The Services section toggles gas (with its price), Mechanic (an Engine Failure tow destination), and **Sells physical media** in two halves that pool into one bin. **From the room's library** ticks formats and adds genre chips to narrow the bin, or leaves both empty to sell every record in the library; genres must match the album's Navidrome genre ([ADR 0222](../../docs/adrs/0222-physical-media-carry.md)). **Picked albums** searches Spotify and your Navidrome (or takes a pasted Spotify album link) and saves a snapshot of each album into the map, with a format select and editable lore ([ADR 0224](../../docs/adrs/0224-record-picks.md)). Lookups go through studio-bridge. For local albums, the header **Live | Database** control switches between a live Subsonic login and a read-only `navidrome.db` file pointer ([ADR 0230](../../docs/adrs/0230-studio-navidrome-snapshot.md)); pick ids are that file's `album.id`, so use a copy of the DJ Mac database when maps must resolve in the room. File mode has no covers. Spotify still needs studio-bridge env (see [studio-bridge](../studio-bridge/README.md#record-picker-lookups)). Each traveler sees 3 records drawn from both halves. The shop section builds custom offers from every Item Shops catalog item and every van part and consumable: search, set a price and stock, and remove. Shop **Opening message** is a separate line, posted only when that shop opens. Room-restricted items and Sweetwater or Green Room shop effects are marked on the row. A shelf lists 12 offers. **Show N random picks per traveler** turns the list into a pool of up to 40, with a preview of one traveler's shelf. **Buyback rate** applies to everything the stand buys back, records included.
- The second settings row sets tanks per trip, tank size, the low-fuel share, the funds mode, and the voluntary pool window. **Van plays** picks which record formats the van's stereo plays for everyone while the map is loaded, and whether it plays them without wear ([ADR 0223](../../docs/adrs/0223-van-shared-playback-formats.md)); a stop selling a format the van can't play gets a lint warning. Under the route, a fuel curve shows the gauge if nobody votes. **Gas if nobody votes** lists each gas site's arrival level, gallons, and cost at the preview cost scale. A gas desert shows up in the lint panel.
- **Events** ([ADR 0228](../../docs/adrs/0228-trip-events.md)) start blank (**Add event**: a narrative-only event mid-route) or from a preset (Traffic jam, Blown tire, Engine failure, Out of gas) and open in the inspector: name, icon, the chat narrative and its variant, the cleared sign, family, effect (narrative only, slow down with a factor and duration, or stop), the resolution chain (items, a room fee, a wait, tow-or-shoulder, fuel truck), and **Narrative Beats**, timed lines posted in chat until the event clears. Mile events are orange pins below the route; drag them or set the mile. An Out of gas event has no mile: it replaces the built-in one when the tank runs dry, and a map holds one. The inspector shows what the event would cost with no parts installed, and marks the fees the AAA Card would cover. A tow with no Mechanic ahead shows up in the lint panel. Drafts and imports that still use `scriptedEvents` are converted on load.
- **Look & lore** in the inspector takes an image, a 3D model (`.glb`, 2 MB max), and Markdown lore per site: drop a file or click to pick one. The model previews on a live 3D stage. **Narrative sounds** (arrival, site departure, trip departure; [ADR 0240](../../docs/adrs/0240-narrative-sound-effects.md)) take MP3, WAV, or Ogg (2 MB max) the same way. Files publish to the asset CDN through a dev-only middleware (`/__studio/assets`, [ADR 0218](../../docs/adrs/0218-shared-model-viewer-and-studio-site-assets.md)) that uses **your** AWS credentials: put `AWS_PROFILE=<profile>` in `apps/game-studio/.env.local` (or export it) and run `aws sso login --profile <profile>`; the profile needs the map-designer policy from `infra/cdn`. Images are re-encoded to WebP; identical files are reused. Until an upload finishes, it counts as a lint error and Copy JSON / Save stay disabled. Without credentials, the section says so and you can still paste CDN URLs. Optional: `ASSET_S3_BUCKET` and `VITE_ASSET_CDN_BASE_URL` override the bucket and CDN base.
- The lint panel uses the same rules as loading a map in a room. Click an issue to select its site. Art that isn't on the asset CDN is a warning.
- **Add branch** also adds a **key item**: a named object the van holds once (`road-trip:key-{id}`). It does nothing by itself. Give it from a site's departure or visit, sell it from a shop, and read it with a condition. The Flow panel lists who gives, takes, sells, and reads each key. Buying one in a room moves it from the buyer into the van.
- **Copy JSON** and paste it into road-trip's **Load map** action in a room. **Save** writes `apps/game-studio/maps/<id>.json` through a dev-only middleware (`/__studio/trip-maps`); **Files** reopens saved maps or imports pasted JSON. Your working draft is kept in localStorage.

---

## Trip simulator

Open **Trip sim** in the header (**http://localhost:8005/#/trip-sim**) to play a Trip Map one timeline event at a time against the Room UI preview ([ADR 0221](../../docs/adrs/0221-game-studio-trip-simulator.md)). It runs the real trip runtime from `@repo/plugin-road-trip/sim` in the browser; the API, Redis, and the scheduler stay off.

- **Load** the Trip map editor draft or a saved `maps/<id>.json`. A map with lint errors doesn't start; fix it in the editor.
- **Depart**, then **Next event** fires the next pending thing: a reveal, an exit poll opening or closing, an arrival, the end of a stop, a fuel threshold, a map event, an event's narrative beat, or an incident step. The panel shows the sim clock, T+ from departure, the mile, and what fires next. The timeline lists every logged event.
- **Decisions** are made here, before stepping: exit poll votes (a tie or no votes uses the site's default), voluntary chip-ins, incident items (Fix-a-Flat, CB Radio), a host skip, and **key items**. Toggle a key as the host; the panel lists what the van holds. Found narratives and item handouts show up in the room chat. The host incident buttons start the built-in Traffic jam, Blown tire, or Engine failure presets; custom variations fire at their mile.
- With `make game-studio` running, every change updates `studio-room`: the strip, Trip and Van tabs, road signs and narrative in chat, the road-sign exit poll, and the pool card. The van doesn't glide between steps; it sits where the sim is. Votes and chip-ins in the room don't change the simulation. No env flag is needed, and the sim replaces the `STUDIO_BRIDGE_TRIP_PREVIEW` fixture while loaded.
- **Reset** unloads the sim and clears its chat lines and poll from the room. The sim survives switching studio pages, not a page reload.
- At a stop with a shop, the sandbox's Item Shops opens a real round, so the room's **Item Shop** tab shows the stop's offers and record bin (starting a sandbox game session if none is running). Records come from the header's active local source (live Navidrome or a `navidrome.db` snapshot) through studio-bridge, as a bridge room's would, and Spotify picks stock too. Without a reachable local library, a library-only bin is unavailable, as it would be in a room without the Media Bridge.
- **Live** is one Navidrome login, edited from the header's Connection popover and saved on this machine ([ADR 0243](../../docs/adrs/0243-studio-navidrome-login.md)). `NAVIDROME_*` or the Media Bridge daemon config is used when nothing is saved.
- Automatic-mode levies split three sample wallets.

---

## Useful commands (from repository root)

| Command                              | Purpose                                                      |
| ------------------------------------ | ------------------------------------------------------------ |
| `make game-studio`                   | **studio-bridge** (3099) + Game Studio dev server (**8005**) |
| `npm run dev -w game-studio`         | Game Studio only (**8005**)                                  |
| `npm run dev -w studio-bridge`       | Bridge only (**3099**)                                       |
| `npm run build -w game-studio`       | Production build into `apps/game-studio/dist`                |
| `npm run check-types -w game-studio` | Typecheck the app                                            |

---

## Notes

- **State:** Progress is stored in the browser (localStorage) so refresh and most HMR updates do not wipe the sandbox. Use the in-app **Reset** control to clear it.
- **No Docker:** You do not need `docker compose` for Game Studio (the Room UI preview still only needs Node + this repo).
- **Main app:** The full Listening Room stack (web app, API, etc.) is documented in the [root README](../../README.md); you can ignore it until you need it.

For plugin architecture and server-side behavior, see [Plugin Development](../../docs/PLUGIN_DEVELOPMENT.md) and [AGENTS.md](../../AGENTS.md).
