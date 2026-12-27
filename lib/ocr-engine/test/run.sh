#!/usr/bin/env bash
# Reads 17 dummy documents with the on-device engine, two ways, and scores
# the answers against the known values and against the readings the old API
# server gave (server-reference.json):
#   1. the on-device engine in a web iframe,
#   2. the on-device engine as the mobile WebView sees it.
# Only generated dummy documents are used. Nothing is sent anywhere.
#   bash lib/ocr-engine/test/run.sh [work folder]
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
work="${1:-$(mktemp -d)}"
tsx="$root/lib/ocr-engine/node_modules/.bin/tsx"

echo "== dummy documents -> $work/fixtures"
"$tsx" "$here/fixtures.mts" "$work/fixtures"

echo "== build the on-device reader"
node "$root/lib/ocr-engine/build.mjs" "$work/reader" >/dev/null

echo "== on-device engine (web iframe and mobile WebView)"
node "$here/engine-side.mjs" "$work/fixtures" "$work/reader"

echo "== score"
python3 "$here/score.py" "$work/fixtures"
