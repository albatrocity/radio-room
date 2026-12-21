#!/usr/bin/env bash
# Builds BroadcastSpike.app (ad-hoc signed) into /tmp/lr-broadcast-spike, where the spike expects to run.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
OUT=/tmp/lr-broadcast-spike
APP="$OUT/BroadcastSpike.app"
mkdir -p "$APP/Contents/MacOS"
cp "$HERE/Info.plist" "$APP/Contents/Info.plist"
cp "$HERE/chrome-play.html" "$OUT/chrome-play.html"
swiftc -O -parse-as-library "$HERE/BroadcastSpike.swift" -o "$APP/Contents/MacOS/BroadcastSpike" \
  -framework AVFoundation -framework CoreAudio
codesign --force --sign - "$APP"
echo "Built $APP"
