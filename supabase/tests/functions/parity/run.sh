#!/usr/bin/env bash
# Parity check: the Supabase "reports" function must give exactly the same
# figures as the API server's engine gave for the same (dummy) records. The API
# server was removed in stage 11; its answers are kept in express-reference.json.
#
# Needs: the local Supabase stack running with `supabase functions serve` and
# the bundles built. LOCAL DUMMY DATA ONLY: refuses any Supabase URL other
# than 127.0.0.1.
#
#   SUPABASE=<path to supabase CLI> ./run.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../../.." && pwd)"
: "${SUPABASE:?set SUPABASE to the supabase CLI}"
status="$(cd "$root" && "$SUPABASE" status -o json 2>/dev/null)"
api="$(python3 -c 'import sys,json;print(json.load(sys.stdin)["API_URL"])' <<<"$status")"
[[ "$api" == http://127.0.0.1:* ]] || { echo "Refusing: not the local Supabase stack" >&2; exit 1; }
export ANON="$(python3 -c 'import sys,json;print(json.load(sys.stdin)["ANON_KEY"])' <<<"$status")"
export OUT_DIR="$(mktemp -d)"

echo "1. Reset local Supabase and add the dummy parity rows"
(cd "$root" && "$SUPABASE" db reset >/dev/null)
docker exec -i supabase_db_lecova-local psql -U postgres -q -v ON_ERROR_STOP=1 < "$here/dummy-rows.psql" >/dev/null

echo "2. Ask the function and compare with the recorded answers"
node "$here/fn-side.mjs"
python3 "$here/cmp.py"
rm -rf "$OUT_DIR"
