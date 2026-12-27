#!/usr/bin/env bash
# Compares tables and columns between the Replit-era schema and the local
# Supabase schema, read-only. Usage: compare-schema.sh <replit-db-url> <supabase-db-url>
# Prints columns that exist on only one side and columns whose type differs.
set -euo pipefail
export LC_ALL=C
q="select table_name||'.'||column_name||'|'||data_type||coalesce('('||numeric_precision||','||numeric_scale||')','')
   from information_schema.columns where table_schema='public' order by 1"
psql "$1" -Atc "$q" > /tmp/lecova-schema-replit.txt
psql "$2" -Atc "$q" > /tmp/lecova-schema-supabase.txt
cut -d'|' -f1 /tmp/lecova-schema-replit.txt | sort > /tmp/a; cut -d'|' -f1 /tmp/lecova-schema-supabase.txt | sort > /tmp/b
echo "Columns compared: replit $(wc -l < /tmp/a), supabase $(wc -l < /tmp/b)"
echo "--- only in Replit schema:"; comm -23 /tmp/a /tmp/b
echo "--- only in Supabase schema:"; comm -13 /tmp/a /tmp/b
echo "--- same column, different type:"; join -t'|' <(sort -t'|' -k1,1 /tmp/lecova-schema-replit.txt) <(sort -t'|' -k1,1 /tmp/lecova-schema-supabase.txt) | awk -F'|' '$2!=$3' || true
