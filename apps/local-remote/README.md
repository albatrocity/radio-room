# local-remote

Local daemon for the DJ Mac: a Farrago soundboard over **OSC**, sidechain ducking, a macOS Now Playing watcher, and supervision of the Media Bridge. Now playing is posted to the platform API ([ADR 0204](../../docs/adrs/0204-device-trust-boundary.md)). Segment themes are uploaded in the Scheduler and played by Media Bridge ([ADR 0242](../../docs/adrs/0242-segment-theme-audio.md)); local-remote no longer fires Farrago tiles from segments ([ADR 0279](../../docs/adrs/0279-remove-segment-farrago-cues.md)).

It is for shows run with Audio Hijack. `Listening Room.app` does not use it, and the two should not run Bridge at the same time ([ADR 0288](../../docs/adrs/0288-mac-app-without-advanced-mode.md)).

On the **DJ Mac**, this binary is also the sole Audio Hijack entrypoint: it can supervise a packed **Media Bridge** Node child and expose bridge controls on the same UI ([ADR 0084](../../docs/adrs/0084-dj-mac-single-zip-supervised-bridge.md)).

## DJ Mac distribution (no toolchain on the DJ Mac)

Build on a Mac that has the monorepo + Rust (cross-compile to Intel):

```bash
npm run pack:dj-mac
# → dist/listening-room-dj-mac-darwin-x64.zip
```

AirDrop the zip → unzip/replace the folder → clear quarantine once if Gatekeeper blocks:

```bash
xattr -dr com.apple.quarantine listening-room-dj-mac
```

Start **`local-remote` only** (Audio Hijack start/stop). Bookmark **http://127.0.0.1:9876/** — OSC, soundboard (`/soundboard`), **Audio Ducking**, and Media Bridge session/rooms/services live there. Enable **Media Bridge** in the UI so the supervisor spawns `runtime/node` + `bridge-daemon/daemon.cjs`. For mic ducking, enable **Audio Ducking** and quit Ableton (see [Audio ducking](#audio-ducking-ableton-replacement)).

Configs survive zip replace:

- `~/Library/Application Support/local-remote/config.json`
- `~/.config/listening-room-bridge/config.json`

Do **not** install Rust/npm/tsx on the DJ Mac or run `npm run serve` there for production use.

## Requirements (dev / from source)

- [Rust](https://rustup.rs/) (stable), `cargo` on your `PATH`
- Network access to the platform API (`platformApiBaseUrl`) and `deviceIngressSecret` matching `DEVICE_INGRESS_SECRET`
- For Farrago on the same Mac: enable **OSC Input** and note the **UDP port** (Settings → Controllers)

## Run (from source)

From the monorepo root:

```bash
npm run dev --workspace=local-remote
```

Or from this directory:

```bash
npm run dev
```

Open **http://127.0.0.1:9876/** (default). Set the platform API URL, device ingress secret, room id, and OSC host/port, then **Save & apply**.

> **Note:** Changing `httpListen` is written to config but only takes effect after you restart the app.

## Config file

Default path (first run creates it):

- **macOS:** `~/Library/Application Support/local-remote/config.json`
- **Linux:** `~/.config/local-remote/config.json`

JSON uses **camelCase** (e.g. `roomId`, `platformApiBaseUrl`, `deviceIngressSecret`, `features.soundboard.oscListenPort`). `redisUrl`, `features.osc.segmentMap`, and `features.osc.defaultArgs` may still be present in older files. They are ignored.

## Farrago soundboard (optional)

Browser UI at **`/soundboard`** to list Farrago **sets**, show **tiles** (title + color from OSC), and **play** them. Farrago does not send `/ping` replies back to the sender’s UDP socket—it emits updates on **OSC Output**, so local-remote opens a **second UDP port** to receive them ([ADR 0030](../../docs/adrs/0030-local-remote-farrago-soundboard.md)).

1. Enable **OSC** in local-remote: **OSC host** (e.g. `127.0.0.1`) and **OSC UDP port** = Farrago **OSC Input** port.
2. Enable **Farrago soundboard** on the settings page (or set `features.soundboard.enabled` / `features.soundboard.oscListenPort` in `config.json`). Pick a **listen port** that is **not** Farrago’s Input port (e.g. Input `8000`, listen `9877`).
3. In Farrago → Settings → Controllers, set **OSC Output** to **`127.0.0.1:{oscListenPort}`** (same port as `oscListenPort`).
4. Open **`http://127.0.0.1:9876/soundboard`** (adjust host if you changed `httpListen`) and click **Refresh from Farrago** (sends `/ping`). Tile **icons** are not available via Farrago’s OSC docs; the UI uses a generic speaker icon.

**API:** `GET /api/soundboard/state`, `POST /api/soundboard/ping`, `POST /api/soundboard/play`, `POST /api/soundboard/stop` (JSON body `{ "set": 0, "x": 0, "y": 0 }` or `{ "useSelectedSet": true, "x": 0, "y": 0 }` for the current Farrago selection).

## Audio ducking (Ableton replacement)

Sidechain compressor on a multi-channel Loopback device (default name **`Ducking`**) so Ableton Live is not required for mic ducking ([ADR 0109](../../docs/adrs/0109-local-remote-loopback-sidechain-ducking.md)).

**Operator checklist (DJ Mac):**

1. Keep the existing Loopback **Ducking** graph and Audio Hijack session as-is (AH still writes sidechain/programme into Ducking; return via Neve).
2. **Quit Ableton Live** (it must not also open the Ducking device).
3. In **http://127.0.0.1:9876/** → **Audio Ducking**: enable the engine (applies immediately), confirm device name `Ducking`, channels **1/2** sidechain / **3/4** programme / **5/6** out (1-based). Device/channel edits still need **Save & apply**; **Enable** / **Bypass** do not. Saving Redis, OSC, or Media Bridge settings does not restart ducking streams.
4. Talk into mics: meters should show sidechain level + gain reduction; music on Neve Out / Show Output should duck.
5. Rebuild via `npm run pack:dj-mac` after changing this binary — ducking ships inside `local-remote` (no Node child).

Config keys live under `features.ducking` in `config.json`. Status/meters: `GET /api/ducking/status`.

## OSC connection test

Use the **Test OSC to Farrago** button (`/ping`) or call `POST /api/osc-test` with JSON (defaults shown):

```bash
curl -s -X POST http://127.0.0.1:9876/api/osc-test \
  -H 'Content-Type: application/json' \
  -d '{"host":"127.0.0.1","port":8000,"address":"/ping","waitForReply":true,"replyTimeoutMs":500}'
```

Example tile path. `args: [1]` is sent as OSC integer `i` because the address ends in `/play`:

```bash
curl -s -X POST http://127.0.0.1:9876/api/osc-test \
  -H 'Content-Type: application/json' \
  -d '{"host":"127.0.0.1","port":8090,"address":"/set/selected/tile/0/0/play","args":[1],"waitForReply":true,"replyTimeoutMs":500}'
```

- **`address`** defaults to `/ping` ([Farrago documents](https://rogueamoeba.com/support/manuals/farrago/?page=osc) replies to ping for controller sync).
- **`waitForReply`**: if true, waits for any UDP packet **on the same ephemeral socket**. **Farrago usually will not reply there**: it pushes OSC to the **OSC Output** destination in Settings, not back to the sender. So `replyReceived: false` is **normal** even when Farrago received the message. **`bytesSent` > 0** means your machine successfully sent UDP to that host:port.
- **Same Mac as Farrago:** prefer host **`127.0.0.1`** (the LAN IP in Farrago’s dialog is mainly “where to aim from other devices”).
- **Tiles not firing:** `/play` and `/select` must be an OSC **integer** `1`, not a float. local-remote sends that integer (no args still sends `1`). `replyReceived: false` does not mean Farrago missed the packet. Confirm the grid path and that **OSC Input** is enabled on the port you send to (Companion’s default is `8090`).

## Build release binary

Native (current arch) binary only:

```bash
npm run build --workspace=local-remote
# output: dist/local-remote (macOS/Linux; on Windows use dist/local-remote.exe and adjust the `cp` line in package.json if needed)
```

For the **Intel DJ Mac pack** (local-remote + Node + bridge-daemon), use `npm run pack:dj-mac` from the monorepo root instead.

Workspace npm scripts pass **`--target-dir daemon/target`** so outputs land under `apps/local-remote/daemon/target/` even when `CARGO_TARGET_DIR` is set globally.

## Run in the background (macOS `launchd`)

Example `~/Library/LaunchAgents/com.listeningroom.local-remote.plist`:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
 "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.listeningroom.local-remote</string>
  <key>ProgramArguments</key>
  <array>
    <string>/ABS/PATH/TO/repo/apps/local-remote/dist/local-remote</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>/tmp/local-remote.log</string>
  <key>StandardErrorPath</key>
  <string>/tmp/local-remote.err</string>
</dict>
</plist>
```

Then:

```bash
launchctl load ~/Library/LaunchAgents/com.listeningroom.local-remote.plist
```

Adjust the binary path after `npm run build --workspace=local-remote`.

## Logging

Set `RUST_LOG` (e.g. `RUST_LOG=local_remote=debug,info`).
