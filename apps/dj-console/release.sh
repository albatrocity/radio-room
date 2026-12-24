#!/usr/bin/env bash
# Build a new version of Listening Room.app, sign it, and send it to every Mac that has the app (ADR 0289).
#
# Usage: ./apps/dj-console/release.sh <version> <notes file> [--publish]
#
# The notes are plain text that the app shows with the update. Without --publish everything is built and
# signed in dist/release, and nothing leaves this Mac. With it, the zip goes to a GitHub release named
# mac-v<version>, and the feed that the app reads is replaced.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
REPO="albatrocity/radio-room"
FEED_TAG="mac-app-feed"
KEY_ACCOUNT="listening-room"
OUT="${OUT:-${ROOT}/dist/release}"
SCRATCH="${SCRATCH:-${ROOT}/.build}"
DOWNLOADS="${DOWNLOADS:-https://github.com/${REPO}/releases/download}"

fail() { echo "error: $*" >&2; exit 1; }

VERSION="${1:-}"
NOTES="${2:-}"
PUBLISH="${3:-}"
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail "give a version such as 1.2.3"
[[ -s "$NOTES" ]] || fail "give a text file that says what changed"
[[ -z "$PUBLISH" || "$PUBLISH" == "--publish" ]] || fail "unknown option ${PUBLISH}"
TAG="mac-v${VERSION}"

# An update with another signature would lose the microphone permission on every Mac.
IDENTITY="${LR_SIGN_IDENTITY:-Listening Room Console}"
grep -qF "\"${IDENTITY}\"" <<<"$(security find-identity -p codesigning)" \
  || fail "the \"${IDENTITY}\" certificate is not in the keychain"

if [[ -n "$PUBLISH" ]]; then
  cd "$ROOT"
  [[ -z "$(git status --porcelain)" ]] || fail "commit your changes first"
  git fetch --quiet origin
  [[ -n "$(git branch -r --contains HEAD)" ]] || fail "push this commit first"
  RELEASES="$(gh release list --repo "$REPO" --limit 1000 --json tagName --jq '.[].tagName')"
  NEWEST="$(sed -n 's/^mac-v//p' <<<"$RELEASES" | sort -V | tail -1)"
  [[ "$VERSION" != "$NEWEST" && "$(printf '%s\n' "$NEWEST" "$VERSION" | sort -V | tail -1)" == "$VERSION" ]] \
    || fail "${VERSION} is not newer than ${NEWEST}, so no Mac would install it"
fi

ARCH="${ARCH:-universal}" VERSION="$VERSION" OUT="$OUT" SCRATCH="$SCRATCH" LR_SIGN_IDENTITY="$IDENTITY" "${ROOT}/build.sh"

APP="${OUT}/Listening Room.app"
ZIP="${OUT}/Listening-Room-${VERSION}.zip"
FEED="${OUT}/appcast.xml"
rm -f "$ZIP"
ditto -c -k --norsrc --noextattr --noacl --keepParent "$APP" "$ZIP"

# The keychain may ask once whether sign_update can use the key.
SIGN="${SCRATCH}/artifacts/sparkle/Sparkle/bin/sign_update"
SIGNATURE="$("$SIGN" --account "$KEY_ACCOUNT" -p "$ZIP")"
"$SIGN" --account "$KEY_ACCOUNT" --verify "$ZIP" "$SIGNATURE"

VERSION="$VERSION" URL="${DOWNLOADS}/${TAG}/$(basename "$ZIP")" SIGNATURE="$SIGNATURE" \
MINIMUM="$(plutil -extract LSMinimumSystemVersion raw "${APP}/Contents/Info.plist")" \
  python3 -I - "$NOTES" "$ZIP" "$FEED" <<'PY'
import os, sys
from email.utils import formatdate
from xml.sax.saxutils import escape, quoteattr

notes, archive, feed = sys.argv[1:]
env = os.environ
with open(notes, encoding="utf-8") as file:
    text = file.read().strip()
with open(feed, "w", encoding="utf-8") as file:
    file.write(f"""<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle">
  <channel>
    <title>Listening Room</title>
    <item>
      <title>{env["VERSION"]}</title>
      <pubDate>{formatdate(usegmt=True)}</pubDate>
      <sparkle:version>{env["VERSION"]}</sparkle:version>
      <sparkle:shortVersionString>{env["VERSION"]}</sparkle:shortVersionString>
      <sparkle:minimumSystemVersion>{env["MINIMUM"]}</sparkle:minimumSystemVersion>
      <description sparkle:format="plain-text">{escape(text)}</description>
      <enclosure url={quoteattr(env["URL"])} length="{os.path.getsize(archive)}" type="application/octet-stream" sparkle:edSignature={quoteattr(env["SIGNATURE"])} />
    </item>
  </channel>
</rss>
""")
PY
xmllint --noout "$FEED"

if [[ -z "$PUBLISH" ]]; then
  echo "Built and signed ${ZIP}. Nothing was published."
  exit 0
fi

# The feed goes last, so no Mac hears about a version that it cannot download yet.
gh release create "$TAG" "$ZIP" --repo "$REPO" --target "$(git rev-parse HEAD)" --latest=false \
  --title "Listening Room for Mac ${VERSION}" --notes-file "$NOTES"
if ! grep -qxF "$FEED_TAG" <<<"$RELEASES"; then
  gh release create "$FEED_TAG" --repo "$REPO" --target "$(git rev-parse HEAD)" --latest=false --prerelease \
    --title "Mac app update feed" --notes "The Mac app reads appcast.xml here to find updates. Do not delete it."
fi
gh release upload "$FEED_TAG" "$FEED" --repo "$REPO" --clobber
echo "Published ${VERSION}."
