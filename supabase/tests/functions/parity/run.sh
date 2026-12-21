#!/usr/bin/env bash
# Parity check: the Supabase "reports" function must give exactly the same
# figures as the API server's engine for the same (dummy) records.
#
# Needs: the local Supabase stack running with `supabase functions serve`,
# the bundles built, and a local PostgreSQL for the API server (the Express
# test database's server). LOCAL DUMMY DATA ONLY: this script refuses any
# Supabase URL other than 127.0.0.1 and any database name without "parity".
#
#   SUPABASE=<path to supabase CLI> PARITY_DB=postgresql://postgres@localhost:55432/lecova_parity \
#     SCHEMA_FROM_DB=lecova_test PGHOST=/var/tmp/lecova-pg PGPORT=55432 ./run.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../../.." && pwd)"
: "${SUPABASE:?set SUPABASE to the supabase CLI}"
: "${PARITY_DB:?set PARITY_DB}"
: "${SCHEMA_FROM_DB:=lecova_test}"
[[ "$PARITY_DB" == *parity* ]] || { echo "PARITY_DB must name a *parity* database" >&2; exit 1; }
status="$(cd "$root" && "$SUPABASE" status -o json 2>/dev/null)"
api="$(python3 -c 'import sys,json;print(json.load(sys.stdin)["API_URL"])' <<<"$status")"
[[ "$api" == http://127.0.0.1:* ]] || { echo "Refusing: not the local Supabase stack" >&2; exit 1; }
export ANON="$(python3 -c 'import sys,json;print(json.load(sys.stdin)["ANON_KEY"])' <<<"$status")"
export OUT_DIR="$(mktemp -d)"
dbname="${PARITY_DB##*/}"

echo "1. Reset local Supabase and add the dummy parity rows"
(cd "$root" && "$SUPABASE" db reset >/dev/null)
docker exec -i supabase_db_lecova-local psql -U postgres -q -v ON_ERROR_STOP=1 < "$here/dummy-rows.psql" >/dev/null

echo "2. Copy the same rows into $dbname (API server schema)"
psql -U postgres -Atqc "drop database if exists $dbname" -c "create database $dbname"
pg_dump -U postgres -s "$SCHEMA_FROM_DB" | psql -U postgres -q -d "$dbname" >/dev/null
for t in profiles businesses business_members vehicles accounting_transactions mileage_logs platform_earnings invoices documents import_rows; do
  cols=$(comm -12 \
    <(docker exec supabase_db_lecova-local psql -U postgres -Atc "select column_name from information_schema.columns where table_schema='public' and table_name='$t'" | sort) \
    <(psql -U postgres -d "$dbname" -Atc "select column_name from information_schema.columns where table_schema='public' and table_name='$t'" | sort) | paste -sd,)
  docker exec supabase_db_lecova-local psql -U postgres -Atc "\copy (select $cols from public.$t) to stdout" > "$OUT_DIR/$t.copy"
  printf 'set session_replication_role=replica;\n\\copy public.%s (%s) from %s\n' "$t" "$cols" "'$OUT_DIR/$t.copy'" | psql -U postgres -d "$dbname" -q -v ON_ERROR_STOP=1
done

echo "3. Compute both sides and compare"
(cd "$root/artifacts/api-server" && DATABASE_URL="$PARITY_DB" ./node_modules/.bin/tsx "$here/express-side.mts")
node "$here/fn-side.mjs"
python3 "$here/cmp.py"
psql -U postgres -Atqc "drop database $dbname"
rm -rf "$OUT_DIR"
