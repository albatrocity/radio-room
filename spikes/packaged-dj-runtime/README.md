# Packaged DJ runtime spikes

Throwaway feasibility spikes for the [packaged DJ runtime plan](../../.cursor/plans/packaged_dj_runtime_5a5f3f20.plan.md). Not production code, not part of the npm workspaces. Results are recorded in the plan's "Spike results (done)" section.

Both spikes need macOS 14.2+ (process taps). They are ad-hoc signed, so macOS asks for microphone and System Audio Recording permission again after every rebuild.

## broadcast/

`BroadcastSpike.swift`: lists Core Audio processes, taps one or more of them (`CATapDescription` / `AudioHardwareCreateProcessTap`), captures the mic, synthesizes two voice strips, runs duck-off vs duck-on through a sidechain compressor and limiter, and writes WAV/MP3 plus peak/RMS stats.

```bash
./build.sh
```

```bash
/tmp/lr-broadcast-spike/BroadcastSpike.app/Contents/MacOS/BroadcastSpike list
```

```bash
/tmp/lr-broadcast-spike/BroadcastSpike.app/Contents/MacOS/BroadcastSpike /tmp/lr-broadcast-spike/out-chrome 8 bundle:com.google.Chrome.helper
```

Arguments: `<outDir> [seconds=8] [bundle:<id> | pid,pid,...]`. `list` prints tappable processes and exits. `chrome-play.html` is a test page for the Chrome tap.

## wkwebview-playback/

`WkPlaybackSpike.swift`: a WKWebView app that loads copies of Bridge's `youtube.html` / `spotify.html` from `serve.py` on `127.0.0.1:18770`. The Spotify page gets its token through a `WKScriptMessageHandlerWithReply` bridge that reads `/tmp/lr-wkwebview-spike/token`. `spotify_control.py` drives the Connect device over the Web API (`pause`, `resume`, `state`) and never prints the token.

```bash
./build.sh
```

```bash
python3 /tmp/lr-wkwebview-spike/serve.py
```

```bash
open /tmp/lr-wkwebview-spike/WkPlaybackSpike.app --args --mode youtube --video jNQXAC9IVRw
```

For Spotify, write a short-lived access token (Premium, `streaming` scope) to `/tmp/lr-wkwebview-spike/token`, then use `--mode spotify`. Delete the token file afterwards. Capture the audio with the broadcast spike: `bundle:com.apple.WebKit.GPU`.

## Not checked in

Build outputs, recordings (mic audio), logs, the Chrome profile (cookies), and the token are excluded by `.gitignore`. The sources hardcode `/tmp/lr-*-spike` paths, which is why the build scripts stage there.
