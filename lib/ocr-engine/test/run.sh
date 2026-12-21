#!/usr/bin/env bash
# Reads 17 dummy documents three ways and compares the answers:
#   1. the existing server path (Express OCR + parsers),
#   2. the on-device engine in a web iframe,
#   3. the on-device engine as the mobile WebView sees it.
# Only generated dummy documents are used. Nothing is sent anywhere.
#   bash lib/ocr-engine/test/run.sh [work folder]
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
work="${1:-$(mktemp -d)}"
tsx="$root/artifacts/api-server/node_modules/.bin/tsx"

echo "== dummy documents -> $work/fixtures"
"$tsx" "$here/fixtures.mts" "$work/fixtures"

echo "== server path"
(cd "$root/artifacts/api-server" && "$tsx" "$here/express-side.mts" "$work/fixtures")

echo "== build the on-device reader"
node "$root/lib/ocr-engine/build.mjs" "$work/reader" >/dev/null

echo "== on-device engine (web iframe and mobile WebView)"
node "$here/engine-side.mjs" "$work/fixtures" "$work/reader"

echo "== score"
python3 "$here/score.py" "$work/fixtures"
