# 0280. The Mac app ships its own audio-only mpv and ffmpeg

**Date:** 2026-12-21
**Status:** Accepted

## Context

Bridge plays the local library, speech, voicemail, and segment themes with mpv, and encodes track previews with ffmpeg ([0103](0103-physical-media-track-previews.md)). [0275](0275-native-broadcast-console-runtime-modes.md) left both as separate installs, so a co-host needed Homebrew before local audio worked. Copying Homebrew's mpv is not enough: it needs about 47 other libraries and only runs on the macOS version it was built for or later.

## Decision

1. `scripts/build-media-tools.sh` builds mpv and ffmpeg from pinned, checksum-verified sources for macOS 14 and later, on Apple Silicon or Intel. Every library is linked in, so each is one file that depends only on macOS.
2. mpv has no video output. ffmpeg only encodes MP3. Both keep all of ffmpeg's decoders and http(s) input.
3. Both are built without GPL parts, under the LGPL. They run as separate programs, and the app carries their licenses and source links in `dj-runtime/licenses`.
4. The app stages them beside `local-remote`, which passes that folder to Bridge as `BRIDGE_BUNDLED_BIN_DIR`. Bridge uses a path set in Settings first, then the bundled copy, then Homebrew.
5. The AirDrop zip ([0084](0084-dj-mac-single-zip-supervised-bridge.md)) does not include them.

## Consequences

- A co-host can play local audio without Homebrew.
- The first build on a Mac compiles both, then reuses the result until the script changes.
- We own security updates: bump the versions and checksums in the script.
- mpv requires subtitle and rendering libraries even without video, so the build includes them, with small patches that the script applies.
- Audio Hijack or Loopback may need its mpv source chosen again, because the program is at a new path.
- **Supersedes** the part of [0275](0275-native-broadcast-console-runtime-modes.md) that keeps mpv a separate install.

## See also

- [0275](0275-native-broadcast-console-runtime-modes.md)
- [0276](0276-self-signed-console-signing-identity.md)
- `scripts/build-media-tools.sh`, `scripts/stage-dj-runtime.sh`
