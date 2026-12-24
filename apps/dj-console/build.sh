#!/usr/bin/env bash
# Build Listening Room.app, with audio-engine, Bridge, Node, Navidrome, mpv, and ffmpeg inside it.
#
# Usage: ./apps/dj-console/build.sh
#
# Environment:
#   ARCH=arm64|x64|universal   Mac to build for: Apple Silicon, Intel, or both (default: this Mac).
#   WITH_NAVIDROME=0     Leave Navidrome out. The app then uses the one installed on the Mac.
#   BUNDLE_RUNTIME=0     Leave the runtime out. The app then uses the services installed on the Mac.
#   VERSION=1.2.3        Make a released build, which has this version and looks for updates. release.sh sets it.
#                        Other builds are version 0.0.0 and never update themselves.
#   FEED_URL             Where a released build looks for updates.
#   LR_SIGN_IDENTITY     Signing identity (default: "Listening Room Console" from the keychain).
#   OUT, SCRATCH         Output folder and Swift build folder.
#   NODE_BIN, NAVIDROME_BIN, NODE_VERSION, NAVIDROME_VERSION: see scripts/stage-dj-runtime.sh.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
OUT="${OUT:-${ROOT}/dist}"
SCRATCH="${SCRATCH:-${ROOT}/.build}"
ARCH="${ARCH:-$(uname -m)}"
APP="${OUT}/Listening Room.app"
IDENTITY="${LR_SIGN_IDENTITY:-}"
VERSION="${VERSION:-}"
FEED_URL="${FEED_URL:-https://github.com/albatrocity/radio-room/releases/download/mac-app-feed/appcast.xml}"

if [[ -n "$VERSION" && ! "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "error: VERSION must look like 1.2.3" >&2
  exit 1
fi

case "$ARCH" in
  arm64) ARCHS=(arm64) ;;
  x64 | x86_64) ARCHS=(x86_64) ;;
  universal) ARCHS=(arm64 x86_64) ;;
  *) echo "error: unknown architecture ${ARCH}" >&2; exit 1 ;;
esac

if [[ "$ARCH" == universal && -n "${NODE_BIN:-}${NAVIDROME_BIN:-}" ]]; then
  echo "error: NODE_BIN and NAVIDROME_BIN are for one architecture. Leave them out of a universal build" >&2
  exit 1
fi

swift_build() { # <arch> <product> [options...]
  local arch="$1" product="$2"
  shift 2
  swift build -c release --arch "$arch" --package-path "$ROOT" --scratch-path "$SCRATCH" --product "$product" "$@"
}
BINS=()
PLAYER_BINS=()
for arch in "${ARCHS[@]}"; do
  swift_build "$arch" DJConsole
  swift_build "$arch" SpotifyPlayer
  BIN="$(swift_build "$arch" DJConsole --show-bin-path)"
  BINS+=("${BIN}/DJConsole")
  PLAYER_BINS+=("${BIN}/SpotifyPlayer")
done

# Add the programs of a second runtime to the first, so each holds both architectures.
merge_runtime() { # <into> <from>
  local program other
  if ! diff <(cd "$1" && find . -type f | sort) <(cd "$2" && find . -type f | sort) >&2; then
    echo "error: the two runtimes do not have the same files" >&2
    return 1
  fi
  while IFS= read -r -d '' program; do
    file -b "$program" | grep -q "Mach-O" || continue
    other="$2/${program#"$1"/}"
    # A module that already holds both is the same file twice.
    cmp -s "$program" "$other" && continue
    lipo -create "$program" "$other" -output "${program}.both"
    chmod 755 "${program}.both"
    mv "${program}.both" "$program"
  done < <(find "$1" -type f \( -perm -u+x -o -name '*.node' -o -name '*.dylib' \) -print0)
}

# Assemble beside the old app and swap at the end, so a failed build leaves the old one in place.
mkdir -p "$OUT"
STAGE="$(mktemp -d "${OUT}/.build-app.XXXXXX")"
trap 'rm -rf "$STAGE"' EXIT
NEXT="${STAGE}/Listening Room.app"
mkdir -p "${NEXT}/Contents/MacOS" "${NEXT}/Contents/Resources"
lipo -create "${BINS[@]}" -output "${NEXT}/Contents/MacOS/DJConsole"
cp "${ROOT}/Info.plist" "${NEXT}/Contents/Info.plist"
cp "${ROOT}/AppIcon.icns" "${NEXT}/Contents/Resources/AppIcon.icns"

# Spotify plays in an app of its own (ADR 0290).
PLAYER="${NEXT}/Contents/Helpers/Listening Room Spotify.app"
mkdir -p "${PLAYER}/Contents/MacOS"
lipo -create "${PLAYER_BINS[@]}" -output "${PLAYER}/Contents/MacOS/SpotifyPlayer"
cp "${ROOT}/SpotifyPlayer-Info.plist" "${PLAYER}/Contents/Info.plist"

if [[ -n "$VERSION" ]]; then
  for plist in "${NEXT}/Contents/Info.plist" "${PLAYER}/Contents/Info.plist"; do
    plutil -replace CFBundleShortVersionString -string "$VERSION" "$plist"
    plutil -replace CFBundleVersion -string "$VERSION" "$plist"
  done
  plutil -insert SUFeedURL -string "$FEED_URL" "${NEXT}/Contents/Info.plist"
fi

# The updater. Its XPC services are only for sandboxed apps, and its headers only for building.
SPARKLE="${NEXT}/Contents/Frameworks/Sparkle.framework"
mkdir -p "${NEXT}/Contents/Frameworks"
ditto "${SCRATCH}/artifacts/sparkle/Sparkle/Sparkle.xcframework/macos-arm64_x86_64/Sparkle.framework" "$SPARKLE"
for part in XPCServices Headers PrivateHeaders Modules; do
  rm -rf "${SPARKLE:?}/${part}" "${SPARKLE}/Versions/B/${part}"
done
cp "${SCRATCH}/artifacts/sparkle/Sparkle/LICENSE" "${NEXT}/Contents/Resources/SPARKLE-LICENSE.txt"

if [[ "${BUNDLE_RUNTIME:-1}" == 1 ]]; then
  RUNTIME="${NEXT}/Contents/Resources/dj-runtime"
  for arch in "${ARCHS[@]}"; do
    WITH_AUDIO_ENGINE=1 WITH_NAVIDROME="${WITH_NAVIDROME:-1}" WITH_MEDIA_TOOLS=1 \
      "${ROOT}/../../scripts/stage-dj-runtime.sh" "${STAGE}/runtime-${arch}" "$arch"
    if [[ ! -d "$RUNTIME" ]]; then
      mv "${STAGE}/runtime-${arch}" "$RUNTIME"
    else
      merge_runtime "$RUNTIME" "${STAGE}/runtime-${arch}"
    fi
  done
fi

if [[ -z "$IDENTITY" ]]; then
  # Without -v, because a self-signed certificate is never on the list of trusted ones.
  IDENTITY="$(security find-identity -p codesigning 2>/dev/null | awk -F'"' '/Listening Room Console/ { print $2; exit }')"
fi
if [[ -z "$IDENTITY" ]]; then
  IDENTITY="-"
  echo "warning: no 'Listening Room Console' identity found; ad-hoc signing this build." >&2
  echo "         Create one with apps/dj-console/create-signing-identity.sh so permissions survive an update." >&2
fi

# Sign the programs inside first. The app's signature covers theirs.
if [[ -d "${NEXT}/Contents/Resources/dj-runtime" ]]; then
  while IFS= read -r -d '' binary; do
    if file -b "$binary" | grep -q "Mach-O"; then
      codesign --force --sign "$IDENTITY" "$binary"
    fi
  done < <(find "${NEXT}/Contents/Resources/dj-runtime" -type f \( -perm -u+x -o -name '*.node' -o -name '*.dylib' \) -print0)
fi
for part in "${SPARKLE}/Versions/B/Autoupdate" "${SPARKLE}/Versions/B/Updater.app" "$SPARKLE" "$PLAYER"; do
  codesign --force --sign "$IDENTITY" "$part"
done
codesign --force --sign "$IDENTITY" "$NEXT"
codesign --verify --deep --strict "$NEXT"

rm -rf "$APP"
mv "$NEXT" "$APP"
echo "Built ${APP} ($(du -sh "$APP" | awk '{ print $1 }'))"
