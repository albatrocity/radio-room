# Listening Room console

Native Mac app for running a show ([ADR 0275](../../docs/adrs/0275-native-broadcast-console-runtime-modes.md)). It creates a Bridge radio room, starts the audio engine, Bridge, and Navidrome, links Media Bridge, and mixes, records, and broadcasts the show. It needs macOS 14.2 or later. The room view is optional ([ADR 0278](../../docs/adrs/0278-optional-console-room-web-view.md)): leave it off when you manage the room from another machine so the DJ Mac does not join as a listener.

To run a show with Audio Hijack, Loopback, and Farrago instead, use [`local-remote`](../local-remote/README.md) without this app ([ADR 0288](../../docs/adrs/0288-mac-app-without-advanced-mode.md)). Quit one before you start the other, because both run Bridge.

## Build

```bash
./apps/dj-console/build.sh
open "apps/dj-console/dist/Listening Room.app"
```

The app carries its own `audio-engine`, Bridge, Node, Navidrome, mpv, and ffmpeg. The first build downloads Node and Navidrome, compiles small audio-only copies of mpv and ffmpeg ([ADR 0280](../../docs/adrs/0280-bundled-audio-only-mpv-and-ffmpeg.md)), and checks every download against a known checksum. It needs Xcode, Rust, npm, and Python 3. Useful settings:

- `BUNDLE_RUNTIME=0` leaves them out, so the app uses the services already installed on this Mac.
- `ARCH=universal` builds one app for Apple Silicon and Intel Macs. It takes about twice the space. `ARCH=x64` builds for Intel only.
- `WITH_NAVIDROME=0` leaves only Navidrome out.
- `NODE_BIN` and `NAVIDROME_BIN` use local binaries instead of downloading.

Chrome and TIDAL are not included. Chrome is needed only for YouTube, and as a fallback for Spotify. To use another mpv, set its path in Settings → Advanced. Quit the app before rebuilding.

Run the tests with `swift test --package-path apps/dj-console`.

Run `./apps/dj-console/create-signing-identity.sh` once on the Mac that builds the app. It makes a self-signed certificate named `Listening Room Console`, so macOS keeps the app's permissions after an update ([ADR 0276](../../docs/adrs/0276-self-signed-console-signing-identity.md)). Without it the build is ad-hoc signed.

If Gatekeeper blocks a copied app: `xattr -dr com.apple.quarantine "Listening Room.app"`, or System Settings → Privacy & Security → Open Anyway.

## Release an update

```bash
./apps/dj-console/release.sh 0.3.0 notes.txt --publish
```

Commit and push first. This builds the universal app as version 0.3.0, signs it, and puts it on GitHub with the text in `notes.txt` ([ADR 0289](../../docs/adrs/0289-in-app-updates-with-sparkle.md)). Each Mac offers it the next time the app opens, or from **Listening Room → Check for Updates…**. Updates wait until a broadcast or recording ends. Leave out `--publish` to build and sign in `dist/release` without publishing.

- Install the app in Applications, from a `release.sh` zip. Builds from `build.sh` are version 0.0.0 and never update.
- Updates are signed with a key in the build Mac's login Keychain. Back it up with `generate_keys --account listening-room -x <file>`, from `.build/artifacts/sparkle/Sparkle/bin`. Keep that file private and out of the repository.

## First run

Setup has four steps:

1. **Account**: pick the server, then sign in with Google (passkeys work) or email.
2. **Sources**: turn on what this Mac plays, connect Spotify and TIDAL, and choose the music folder.
3. **Audio**: choose your headphones and interface, add your mics, and enter the station. The station is needed only to broadcast.
4. **Room**: create a Bridge radio room or use an existing one. The app then starts what is not running and links Bridge.

## Where things are

| Place | What it is for |
| --- | --- |
| Go Live and Record (toolbar) | The two main controls, on every page. They show the time on air and the recording time |
| Playback (bottom bar) | Play or pause (⇧⌘P), skip to the next queued track (⇧⌘→), and Auto-advance, as in the room's queue. They work with the room view off, and need a server with [ADR 0292](../../docs/adrs/0292-playback-controls-over-http.md) |
| Mixer (⌘1) | A channel strip for each source, the ducker and maximizer, and audio setup |
| Soundboard (⌘2) | Your own sounds, on pages of tiles |
| Checks (⌘3) | The sound check, then Bridge, local library, audio, and accounts. The badge counts what needs fixing |
| Start Services (toolbar) | Appears while Bridge, the mixer, or Navidrome is not running |
| Room menu (toolbar) | Lobby listing, open in browser, link Bridge again, switch or delete the room |
| Room View (toolbar) | The room beside the current page. This Mac counts as a listener while it is open |
| Settings (⌘,) | Broadcast (station and recording folder), Bridge, Library, and Advanced. Broadcast saves at once, and one Save covers the other three |

Segment themes are uploaded in the Scheduler and play through the mixer, with a level of their own.

## Services

- **Record the screen with the show's sound:** choose a virtual device in Settings → Broadcast → **Also send the mix to**. Press ⇧⌘5, open **Options**, and choose the same device under **Microphone**. You need a virtual device, such as BlackHole or Loopback ([ADR 0294](../../docs/adrs/0294-final-mix-to-a-virtual-device.md)).
- **Sound Check** is at the top of Checks, which opens after you create a room. Play the test sound, play a song from each source, speak into each mic, and test the station login. Each line turns green once it is heard. Nothing goes on air, and you can go live without it ([ADR 0293](../../docs/adrs/0293-sound-check-listens-to-real-players.md)).
- The app uses Bridge and Navidrome if they are already running. Otherwise it starts its own copies. A Bridge that another program started, such as `local-remote`, does not send speech and themes to the mixer. Checks says so.
- If a service the app started crashes, the app restarts it, up to three times in five minutes. It leaves alone anything started another way.
- Quitting the app stops the services it started, after asking. That stops playback from this Mac. Services started another way keep running.
- If the app itself crashes, its services keep running and the app picks them up when it is reopened. After that it cannot tell a crash from a normal quit of those services, so it restarts that service either way.
- Spotify plays in an invisible player inside the app ([ADR 0290](../../docs/adrs/0290-spotify-in-the-mac-app.md)). If it cannot play, Bridge opens Chrome and uses that. To always use Chrome, turn on **Play Spotify in Chrome** in Settings → Advanced and restart Bridge. Turn off the YouTube source if you do not want Chrome to open at all.
- If Spotify stops by itself, Bridge tries to start the song again, and refreshes the player if that does not help. To do it by hand, choose **Reconnect Spotify** (⇧⌘R) in the Show menu, the Room menu, or Checks. The song goes on from the same place ([ADR 0291](../../docs/adrs/0291-a-commanded-track-must-be-heard.md)).
- Bridge keeps its settings in `~/.config/listening-room-bridge/config.json`, and serves a debug page at `:18766`.
- Logs are in `~/Library/Logs/ListeningRoomConsole/`.
- On a new Navidrome library, the app creates the account and gives it to Bridge. If Navidrome already has an account, or refuses the saved one, Setup asks for the login in the Sources step. You can change it later in Settings → Library.

## Audio

The app mixes mics, music, speech, voicemail, and segment themes to your headphones, and records and broadcasts the mix ([ADR 0281](../../docs/adrs/0281-simple-mode-audio-engine-process.md)). Players are heard only through the mixer while it runs.

New mics start muted. Choose your headphones before turning one on, because an open mic beside the Mac's speakers feeds back.

Recordings go to `~/Music/Listening Room` unless you choose another folder. The arrow next to **Record** opens the folder, shows the last recording, and changes where they go. They are CAF files, which QuickTime Player opens. An hour takes about 1 GB. **Rec** in the toolbar shows the time on every page. Click it to stop.

**Mixer page.** Each source has a channel strip with a fader, a peak meter, and mute. Strips are columns when they fit and rows in a narrow pane, such as beside the room. Meters are after the fader.

- Drag a fader or knob. Hold Shift for fine steps, double-click to reset, or click its number to type one.
- Double-click a mic's name to rename it. Clear the name to go back to its input number.
- **Duck** sends a strip to the ducker's sidechain. The headphones button is a mic's monitor.
- **Ducker** on Music and **Maximizer** on Master open their settings below the strips.
- The number beside a level is its highest peak. Click it to clear it.
- **Setup…** opens devices, buffer, and hardware mixer.

**Hardware mixer.** Turn on **Use a hardware mixer** in the mixer's setup if a desk makes your mix. Choose the interface, the outputs that carry music to the desk, and the inputs its mix comes back on. Only that mix is broadcast and recorded. Add each mic's input to duck the music. Listen on the desk. Keep the Mac's own sound output (System Settings → Sound) on a stereo device, or music arrives too quiet ([ADR 0284](../../docs/adrs/0284-hardware-mixer-mode-and-tap-device.md)).

**Ducking.** The ducker has the usual compressor controls. Range is the most the music may drop. Changes glide, so you can make them on air.

**Loudness.** The maximizer raises the broadcast and recordings to the level of a normal stream, using the same threshold and ceiling as a maximizer plug-in. The master strip shows how much it is limiting, and the loudness in LUFS. When it is off, the mixer only stops peaks above -1 dB ([ADR 0285](../../docs/adrs/0285-built-in-maximizer-instead-of-plug-ins.md)).

**Soundboard.** Drag audio files onto the Soundboard page. The app keeps its own copies. New tiles duck the music. Press a tile to play it and again to stop it, or press ⌘. on any page to stop every sound. Sets are pages of tiles: **+** adds one, right-click a set to rename, move, or delete it, and ⌥⌘1 to ⌥⌘9 switch between them. A green dot marks a set that is playing. Turn on **Edit** to change tiles without playing them. Click one to set its emoji (up to two), name, color, set, level, ducking, and whether it plays once, in a loop, or while held. Drag one to any square: empty squares stay empty, and tiles in the way move over. Select several with ⌘-click, ⌘A, or by dragging across empty space, then change or remove them together. Choose **Remote** to play tiles from phones and other computers on your network: turn it on, then scan the code or open the address. There is no password, so leave it off on a network you share with strangers ([ADR 0287](../../docs/adrs/0287-soundboard-remote-on-the-network.md)). Farrago sets are not imported ([ADR 0286](../../docs/adrs/0286-built-in-soundboard.md)).

**Delay.** A smaller **Buffer** lets you hear yourself sooner, and risks dropouts. The page shows the delay and counts dropouts.

To go on air, choose **Set Up…** in Settings → Broadcast and enter the Shoutcast server, port, and source password. The password is kept in this Mac's Keychain. **Go Live** then connects and starts a recording ([ADR 0283](../../docs/adrs/0283-going-live-from-the-audio-engine.md)).

- If someone is already on air on the station, the app asks before it tries.
- After a lost connection the app reconnects by itself. The toolbar turns orange, and the Dock icon bounces if you are in another app.
- Click **On Air** for the number of listeners, the title they see, and **End Broadcast**, which leaves the room open and the recording running.
- Quitting the app ends the broadcast, after asking.
