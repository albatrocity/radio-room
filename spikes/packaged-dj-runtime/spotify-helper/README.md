# Spotify helper spike

Stage 4e of the [Simple mode audio engine plan](../../../.cursor/plans/simple_mode_audio_engine.plan.md), which has the results. Not used by the app, which has its own version in `apps/dj-console/Sources/SpotifyPlayer` ([ADR 0290](../../../docs/adrs/0290-spotify-in-the-mac-app.md)).

- `main.swift`: an invisible web view that Bridge would start and drive over stdin and stdout, one JSON object per line. It reports the ID of the process that plays its sound, and ends when its input closes.
- `pipePage.ts`: the part of a puppeteer `Page` that `SpotifyDeviceHost` uses, over that pipe.

```bash
swiftc -O main.swift -o helper
```

It has to run from an app bundle with its own bundle ID, `LSUIElement`, and `NSAllowsLocalNetworking`.
