#!/usr/bin/env bash
# Usage: ./build.sh <out-dir> [build-tag]. Signs with the console's identity so grants can be tested across builds.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; OUT="$1"; APP="$OUT/EngineSpike.app"
rm -rf "$APP"; mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources" "$OUT/src"
cp "$HERE/Info.plist" "$APP/Contents/"
cp "$HERE/Engine.swift" "$OUT/src/main.swift"; echo "let buildTag = \"${2:-1}\"" >> "$OUT/src/main.swift"
swiftc -O -swift-version 5 "$OUT/src/main.swift" -o "$APP/Contents/Resources/engine"
cp "$HERE/Host.swift" "$OUT/src/main.swift"; swiftc -O "$OUT/src/main.swift" -o "$APP/Contents/MacOS/EngineSpike"
ID="${LR_SIGN_IDENTITY:-Listening Room Console}"
codesign --force --sign "$ID" "$APP/Contents/Resources/engine"; codesign --force --sign "$ID" "$APP"
codesign -dv "$APP" 2>&1 | grep -E "Identifier|CDHash"
