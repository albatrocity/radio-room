#!/usr/bin/env bash
# Build Listening Room.app, with local-remote, audio-engine, Bridge, Node, Navidrome, mpv, and ffmpeg inside it.
#
# Usage: ./apps/dj-console/build.sh
#
# Environment:
#   ARCH=arm64|x64       Architecture to build for (default: this Mac).
#   BUNDLE_RUNTIME=0     Leave the runtime out. The app then uses the services installed on the Mac.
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

case "$ARCH" in
  arm64) SWIFT_ARCH=arm64 ;;
  x64 | x86_64) SWIFT_ARCH=x86_64 ;;
  *) echo "error: unknown architecture ${ARCH}" >&2; exit 1 ;;
esac

swift_build() {
  swift build -c release --arch "$SWIFT_ARCH" --package-path "$ROOT" --scratch-path "$SCRATCH" --product DJConsole "$@"
}
swift_build
BIN="$(swift_build --show-bin-path)/DJConsole"

# Assemble beside the old app and swap at the end, so a failed build leaves the old one in place.
mkdir -p "$OUT"
STAGE="$(mktemp -d "${OUT}/.build-app.XXXXXX")"
trap 'rm -rf "$STAGE"' EXIT
NEXT="${STAGE}/Listening Room.app"
mkdir -p "${NEXT}/Contents/MacOS" "${NEXT}/Contents/Resources"
cp "$BIN" "${NEXT}/Contents/MacOS/DJConsole"
cp "${ROOT}/Info.plist" "${NEXT}/Contents/Info.plist"

if [[ "${BUNDLE_RUNTIME:-1}" == 1 ]]; then
  WITH_NAVIDROME=1 WITH_MEDIA_TOOLS=1 "${ROOT}/../../scripts/stage-dj-runtime.sh" "${NEXT}/Contents/Resources/dj-runtime" "$ARCH"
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
codesign --force --sign "$IDENTITY" "$NEXT"
codesign --verify --deep --strict "$NEXT"

rm -rf "$APP"
mv "$NEXT" "$APP"
echo "Built ${APP} ($(du -sh "$APP" | awk '{ print $1 }'))"
