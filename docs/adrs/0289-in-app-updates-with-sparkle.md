# 0289. In-app updates with Sparkle and GitHub releases

**Date:** 2026-12-24
**Status:** Accepted

## Context

A new version of the Mac app reached the DJ Mac as a zip over AirDrop. macOS quarantines a copied app, so every version needed the Gatekeeper override again ([0276](0276-self-signed-console-signing-identity.md)). The app is not notarized, and replacing it stops the engine, Bridge, and Navidrome, which must not happen during a show.

## Decision

1. **Sparkle** — The app embeds Sparkle 2, pinned to an exact version. It does not need notarization. Each update is signed with an EdDSA key that is in the build Mac's login Keychain (account `listening-room`), and the public half is in `Info.plist`. The signature is checked before the zip is opened.
2. **Same code-signing certificate** — `release.sh` refuses to build without it, so macOS sees the update as the same app and keeps its permissions.
3. **Public GitHub releases in this repository** — Each version is a release named `mac-v<version>`. The feed is `appcast.xml` on a fixed release, `mac-app-feed`, because "latest release" could be some other part of the project. A private repository would need a GitHub token on every Mac.
4. **Only released builds update** — `build.sh` adds the feed address when it is given a version. Other builds are version 0.0.0 with no updater, so a release never replaces a build under test.
5. **Never during a show** — The app looks for an update when it opens and once a day, and installs one only when asked. It does not look while on air, while recording, or while an engine that may be on air has not answered. If a show starts during the download, the update waits until the app quits. Quitting stops the services first, as always.

## Consequences

- The first version with the updater still has to be copied by hand. Keep the app in Applications: macOS runs a quarantined app elsewhere from a read-only place, where it cannot be replaced.
- Anyone can download the app.
- The EdDSA key and the certificate both live on the build Mac and need a backup. Without the certificate, permissions must be granted again. Without the EdDSA key, the next version has to be copied by hand.
- Every update is the full universal zip, about 190 MB.
- Going back to an older version means publishing it again with a higher number.

## See also

- [0288](0288-mac-app-without-advanced-mode.md)
