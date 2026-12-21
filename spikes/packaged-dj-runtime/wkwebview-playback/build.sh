#!/usr/bin/env bash
# Builds WkPlaybackSpike.app (ad-hoc signed) and stages static pages into /tmp/lr-wkwebview-spike.
# The Swift and Python sources hardcode that path for out/, static/, and the token file.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
OUT=/tmp/lr-wkwebview-spike
APP="$OUT/WkPlaybackSpike.app"
mkdir -p "$APP/Contents/MacOS" "$OUT/out" "$OUT/static"
cp "$HERE/Info.plist" "$APP/Contents/Info.plist"
cp "$HERE"/static/*.html "$OUT/static/"
cp "$HERE/serve.py" "$HERE/spotify_control.py" "$OUT/"
swiftc -O "$HERE/WkPlaybackSpike.swift" -o "$APP/Contents/MacOS/WkPlaybackSpike" \
  -framework Cocoa -framework WebKit
codesign --force --sign - "$APP"
echo "Built $APP"
