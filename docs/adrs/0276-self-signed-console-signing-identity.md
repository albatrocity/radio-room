# 0276. Self-signed signing identity for the broadcast console

**Date:** 2026-12-21
**Status:** Accepted

## Context

macOS binds microphone, System Audio Recording, and Keychain grants to an app's code identity. Ad-hoc signatures change on every build, so an update can drop those grants and leave a tap silent. A paid Apple Developer Program membership would allow Developer ID signing and notarization. That membership is out of scope for this product.

## Decision

1. Sign `Listening Room.app` and nested helpers with a **free self-signed code-signing certificate** created once on the build Mac with `apps/dj-console/create-signing-identity.sh` and kept in Keychain. It is not added to the trusted certificates, because signing does not need that.
2. Do not use ad-hoc signing for distributed builds. Ad-hoc remains acceptable for throwaway spikes.
3. Do not notarize, do not buy Developer ID, and do not submit to the Mac App Store.
4. A copied or AirDropped app is still quarantined. First launch uses the same Gatekeeper override as today's zip: `xattr -dr com.apple.quarantine`, or System Settings → Privacy & Security → Open Anyway.
5. `Info.plist` still carries `NSMicrophoneUsageDescription` and `NSAudioCaptureUsageDescription`. Those prompts are independent of notarization.

## Consequences

- Successive builds keep the same designated requirement, so permission grants can survive updates.
- Operators still perform one first-run Gatekeeper step.
- The certificate lives with the build machine; losing it means grants reset on the next identity change.

## See also

- [0289](0289-in-app-updates-with-sparkle.md): updates that the app installs itself skip that step
- [0275](0275-native-broadcast-console-runtime-modes.md)
- [0084](0084-dj-mac-single-zip-supervised-bridge.md)
