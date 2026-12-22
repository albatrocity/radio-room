#!/usr/bin/env bash
# Stage the DJ Mac runtime into a folder: local-remote, audio-engine, runtime/node, and bridge-daemon/.
# Used by scripts/pack-dj-mac.sh (AirDrop zip) and apps/dj-console/build.sh (inside the app).
#
# Usage: scripts/stage-dj-runtime.sh <output-dir> [arm64|x64]
#
# Environment:
#   NODE_VERSION         Node to download (default 22.16.0), checked against nodejs.org SHASUMS256.
#   NODE_BIN             Use this Node binary and skip the download. It must match the architecture.
#   WITH_NAVIDROME=1     Also stage Navidrome and its license notice.
#   NAVIDROME_VERSION    Navidrome to download (default 0.65.0), checked against the release checksums.
#   NAVIDROME_BIN        Use this Navidrome binary and skip the download.
#   WITH_MEDIA_TOOLS=1   Also build and stage mpv and ffmpeg (scripts/build-media-tools.sh).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="${1:?usage: stage-dj-runtime.sh <output-dir> [arm64|x64]}"
ARCH="${2:-$(uname -m)}"
CACHE="${ROOT}/dist/.cache"
NODE_VERSION="${NODE_VERSION:-22.16.0}"
NAVIDROME_VERSION="${NAVIDROME_VERSION:-0.65.0}"

case "$ARCH" in
  arm64) RUST_TARGET=aarch64-apple-darwin; NODE_ARCH=arm64; ND_ARCH=arm64; MACHO=arm64 ;;
  x64 | x86_64) RUST_TARGET=x86_64-apple-darwin; NODE_ARCH=x64; ND_ARCH=amd64; MACHO=x86_64 ;;
  *) echo "error: unknown architecture ${ARCH}" >&2; exit 1 ;;
esac

# Download a release file once and check it against the publisher's checksum list every time.
fetch() { # <url> <checksums-url> <cached-checksums-name>
  local file sums expected actual
  file="${CACHE}/$(basename "$1")"
  sums="${CACHE}/$3"
  mkdir -p "$CACHE"
  [[ -s "$sums" ]] || curl -fsSL -o "$sums" "$2"
  if [[ ! -f "$file" ]]; then
    echo "==> Downloading $1" >&2
    curl -fsSL -o "${file}.part" "$1"
    mv "${file}.part" "$file"
  fi
  expected="$(awk -v f="$(basename "$1")" '$2 == f { print $1; exit }' "$sums")"
  actual="$(shasum -a 256 "$file" | awk '{ print $1 }')"
  if [[ -z "$expected" || "$actual" != "$expected" ]]; then
    echo "error: checksum mismatch for $(basename "$1")" >&2
    echo "  expected: ${expected:-not listed}" >&2
    echo "  actual:   ${actual}" >&2
    rm -f "$file" "$sums"
    return 1
  fi
  echo "$file"
}

require_arch() { # <binary>
  if ! file -b "$1" | grep -q "$MACHO"; then
    echo "error: $1 is not built for ${ARCH}" >&2
    exit 1
  fi
}

mkdir -p "${OUT}/runtime" "${OUT}/bridge-daemon"

echo "==> Building local-remote (${RUST_TARGET})"
if command -v rustup >/dev/null; then rustup target add "$RUST_TARGET" >/dev/null 2>&1 || true; fi
TARGET_DIR="${ROOT}/apps/local-remote/daemon/target"
cargo build --release --target "$RUST_TARGET" \
  --manifest-path "${ROOT}/apps/local-remote/daemon/Cargo.toml" --target-dir "$TARGET_DIR"
install -m 755 "${TARGET_DIR}/${RUST_TARGET}/release/local-remote" "${OUT}/local-remote"

echo "==> Building audio-engine (${RUST_TARGET})"
ENGINE_TARGET_DIR="${ROOT}/apps/audio-engine/target"
cargo build --release --target "$RUST_TARGET" \
  --manifest-path "${ROOT}/apps/audio-engine/Cargo.toml" --target-dir "$ENGINE_TARGET_DIR"
install -m 755 "${ENGINE_TARGET_DIR}/${RUST_TARGET}/release/audio-engine" "${OUT}/audio-engine"

echo "==> Bundling bridge-daemon"
npm run bundle -w bridge-daemon --prefix "$ROOT"
BUNDLE="${ROOT}/apps/bridge-daemon/dist-bundle"
(cd "$BUNDLE" && npm install --omit=dev --no-fund --no-audit --prefer-offline)
rsync -a --delete --exclude '.npm' "${BUNDLE}/" "${OUT}/bridge-daemon/"

if [[ -z "${NODE_BIN:-}" ]]; then
  NODE_NAME="node-v${NODE_VERSION}-darwin-${NODE_ARCH}"
  NODE_BASE="https://nodejs.org/dist/v${NODE_VERSION}"
  TARBALL="$(fetch "${NODE_BASE}/${NODE_NAME}.tar.gz" "${NODE_BASE}/SHASUMS256.txt" "SHASUMS256-v${NODE_VERSION}.txt")"
  tar -xzf "$TARBALL" -C "$CACHE" "${NODE_NAME}/bin/node"
  NODE_BIN="${CACHE}/${NODE_NAME}/bin/node"
fi
require_arch "$NODE_BIN"
install -m 755 "$NODE_BIN" "${OUT}/runtime/node"

if [[ "${WITH_NAVIDROME:-0}" == 1 ]]; then
  if [[ -z "${NAVIDROME_BIN:-}" ]]; then
    ND_BASE="https://github.com/navidrome/navidrome/releases/download/v${NAVIDROME_VERSION}"
    TARBALL="$(fetch "${ND_BASE}/navidrome_${NAVIDROME_VERSION}_darwin_${ND_ARCH}.tar.gz" \
      "${ND_BASE}/navidrome_checksums.txt" "navidrome_checksums-v${NAVIDROME_VERSION}.txt")"
    ND_DIR="${CACHE}/navidrome-${NAVIDROME_VERSION}-${ND_ARCH}"
    mkdir -p "$ND_DIR"
    tar -xzf "$TARBALL" -C "$ND_DIR"
    NAVIDROME_BIN="${ND_DIR}/navidrome"
  fi
  require_arch "$NAVIDROME_BIN"
  install -m 755 "$NAVIDROME_BIN" "${OUT}/navidrome"
  ND_BUILT="$("$NAVIDROME_BIN" --version 2>/dev/null | head -1 || true)"
  mkdir -p "${OUT}/licenses"
  cat > "${OUT}/licenses/NAVIDROME.txt" <<NOTICE
This app includes an unmodified copy of Navidrome (${ND_BUILT:-${NAVIDROME_VERSION}}), run as a separate program.
Navidrome is free software under the GNU General Public License, version 3.
License: https://github.com/navidrome/navidrome/blob/master/LICENSE
Source:  https://github.com/navidrome/navidrome/releases (choose the version above)
NOTICE
  if [[ -f "$(dirname "$NAVIDROME_BIN")/LICENSE" ]]; then
    cp "$(dirname "$NAVIDROME_BIN")/LICENSE" "${OUT}/licenses/NAVIDROME-LICENSE.txt"
  fi
fi

if [[ "${WITH_MEDIA_TOOLS:-0}" == 1 ]]; then
  "${ROOT}/scripts/build-media-tools.sh" "$OUT" "$ARCH"
  require_arch "${OUT}/mpv"
  require_arch "${OUT}/ffmpeg"
fi

echo "==> Staged ${OUT}"
