# Listening Room console

Native Mac app for running a show ([ADR 0275](../../docs/adrs/0275-native-broadcast-console-runtime-modes.md)). It creates a Bridge radio room, starts `local-remote` / Bridge / Navidrome, links Media Bridge, and can put the room web view beside a native console. Audio Hijack, Loopback, and Farrago own capture, mix, ducking, encode, and recording, unless you choose [Simple mode](#simple-mode-preview). The room view is optional ([ADR 0278](../../docs/adrs/0278-optional-console-room-web-view.md)): leave it off when you manage the room from another machine so the DJ Mac does not join as a listener.

## Build

```bash
./apps/dj-console/build.sh
open "apps/dj-console/dist/Listening Room.app"
```

The app carries its own `local-remote`, `audio-engine`, Bridge, Node, Navidrome, mpv, and ffmpeg. The first build downloads Node and Navidrome, compiles small audio-only copies of mpv and ffmpeg ([ADR 0280](../../docs/adrs/0280-bundled-audio-only-mpv-and-ffmpeg.md)), and checks every download against a known checksum. It needs Xcode, Rust, npm, and Python 3. Useful settings:

- `BUNDLE_RUNTIME=0` leaves them out, so the app uses the services already installed on this Mac.
- `ARCH=universal` builds one app for Apple Silicon and Intel Macs. It takes about twice the space. `ARCH=x64` builds for Intel only.
- `WITH_NAVIDROME=0` leaves only Navidrome out.
- `NODE_BIN` and `NAVIDROME_BIN` use local binaries instead of downloading.

Chrome and TIDAL are not included. To use another mpv, set its path in Settings → Advanced. Quit the app before rebuilding.

Run the tests with `swift test --package-path apps/dj-console`.

Run `./apps/dj-console/create-signing-identity.sh` once on the Mac that builds the app. It makes a self-signed certificate named `Listening Room Console`, so macOS keeps the app's permissions after an update ([ADR 0276](../../docs/adrs/0276-self-signed-console-signing-identity.md)). Without it the build is ad-hoc signed.

If Gatekeeper blocks a copied app: `xattr -dr com.apple.quarantine "Listening Room.app"`, or System Settings → Privacy & Security → Open Anyway.

## First run

Setup has three steps:

1. **Account**: pick the server, then sign in with Google (passkeys work) or email.
2. **Sources**: turn on what this Mac plays, connect Spotify and TIDAL, and choose the music folder.
3. **Room**: create a Bridge radio room or use an existing one. The app then starts `local-remote` if `:9876` is down and links Bridge.

## Where things are

| Place | What it is for |
| --- | --- |
| Show (⌘1) | Current track and any check that is failing |
| Soundboard (⌘2) | Your own sounds when this app handles the audio. Otherwise Farrago tiles, fired through local-remote |
| Ducking (⌘3) | On, bypass, threshold, and levels, with Audio Hijack and Loopback |
| Mixer (⌘3) | Going live, headphones, mics, music, ducking, loudness, speech, soundboard level, voicemail, themes, and recording, when this app handles the audio |
| Checks (⌘4) | Bridge, local library, audio apps, and accounts |
| Room menu (toolbar) | Lobby listing, open in browser, link Bridge again, switch or delete the room |
| Room View (toolbar) | The room beside the current page. This Mac counts as a listener while it is open |
| Settings (⌘,) | Bridge, Library, Farrago, Ducking, and Advanced. One Save writes whichever daemon changed |

Segment themes are uploaded in the Scheduler and play through Bridge, on the output set in Settings → Bridge. They no longer fire Farrago tiles ([ADR 0279](../../docs/adrs/0279-remove-segment-farrago-cues.md)).

## Services

- The app uses `local-remote` and Navidrome if they are already running. Otherwise it starts its own copies. To use other binaries, set their paths in Settings → Advanced.
- If a service the app started crashes, the app restarts it, up to three times in five minutes. It leaves alone anything started another way.
- Quitting the app stops the services it started, after asking. That stops playback from this Mac. Services started another way keep running.
- If the app itself crashes, its services keep running and the app picks them up when it is reopened. After that it cannot tell a crash from a normal quit of those services, so it restarts that service either way.
- `audio-engine` starts only in Simple mode. Choose it in Settings → Advanced → Audio handled by → This app ([ADR 0281](../../docs/adrs/0281-simple-mode-audio-engine-process.md)).
- Logs are in `~/Library/Logs/ListeningRoomConsole/`.
- On a new Navidrome library, the app creates the account and gives it to Bridge. If Navidrome already has an account, or refuses the saved one, Setup asks for the login in the Sources step. You can change it later in Settings → Library.

`:9876` remains available for debugging.

## Simple mode (preview)

The app mixes mics, music, speech, voicemail, and segment themes to your headphones, with no Audio Hijack or Loopback. It also records and broadcasts the mix. Players are heard only through the mixer while it runs, so do not switch modes on air.

New mics start muted. Choose your headphones before turning one on, because an open mic beside the Mac's speakers feeds back.

Recordings go to `~/Music/Listening Room` unless you choose another folder on the Mixer page. They are CAF files, which QuickTime Player opens. An hour takes about 1 GB. A red timer in the toolbar shows on every page while recording.

**Hardware mixer.** Turn on **Use a hardware mixer** on the Mixer page if a desk makes your mix. Choose the interface, the outputs that carry music to the desk, and the inputs its mix comes back on. Only that mix is broadcast and recorded. Add each mic's input to duck the music. Listen on the desk. Keep the Mac's own sound output (System Settings → Sound) on a stereo device, or music arrives too quiet ([ADR 0284](../../docs/adrs/0284-hardware-mixer-mode-and-tap-device.md)).

**Ducking.** Set the threshold, the most the music may drop, and how slowly it recovers on the Mixer page. Changes glide, so you can make them on air. These settings are apart from the Loopback ones under Audio Hijack.

**Loudness.** **Maximize** raises the broadcast and recordings to the level of a normal stream, using the same threshold and ceiling as a maximizer plug-in. The page shows how much it is limiting, and the loudness in LUFS. When it is off, the mixer only stops peaks above -1 dB ([ADR 0285](../../docs/adrs/0285-built-in-maximizer-instead-of-plug-ins.md)).

**Soundboard.** Drag audio files onto the Soundboard page. The app keeps its own copies. Press a tile to play it and again to stop it, or press ⌘. on any page to stop every sound. Sets are pages of tiles: **+** adds one, right-click a set to rename, move, or delete it, and ⌥⌘1 to ⌥⌘9 switch between them. A green dot marks a set that is playing. Turn on **Edit** to change tiles without playing them. Click one to set its emoji, name, color, set, level, ducking, and whether it plays once, in a loop, or while held. Drag one to any square: empty squares stay empty, and tiles in the way move over. Select several with ⌘-click, ⌘A, or by dragging across empty space, then change or remove them together. Choose **Remote** to play tiles from phones and other computers on your network: turn it on, then scan the code or open the address. There is no password, so leave it off on a network you share with strangers ([ADR 0287](../../docs/adrs/0287-soundboard-remote-on-the-network.md)). Farrago sets are not imported ([ADR 0286](../../docs/adrs/0286-built-in-soundboard.md)).

**Delay.** A smaller **Buffer** lets you hear yourself sooner, and risks dropouts. The page shows the delay and counts dropouts.

To go on air, choose **Set Up…** under On Air on the Mixer page and enter the Shoutcast server, port, and source password from Audio Hijack. The password is kept in this Mac's Keychain. **Go Live** then connects and starts a recording ([ADR 0283](../../docs/adrs/0283-going-live-from-the-audio-engine.md)).

- If someone is already on air on the station, the app asks before it tries.
- After a lost connection the app reconnects by itself. The toolbar turns orange, and the Dock icon bounces if you are in another app.
- **End Broadcast** leaves the room open and the recording running.
- Quitting the app ends the broadcast, after asking.

## Audio Hijack session

Today the Audio Hijack session starts `local-remote`. Advanced mode starts that process from this app instead. Edit the session once:

1. Open the show session in Audio Hijack.
2. Remove the Run Script / Launch action that starts `local-remote`.
3. Leave capture, mix, encode, Now Playing, and recording blocks as they are.
4. Start `Listening Room.app` before the show so it can launch `local-remote` if needed.

Do not quit Audio Hijack to close the console. Quitting this app stops playback from Bridge.
