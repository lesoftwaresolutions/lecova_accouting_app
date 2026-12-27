#!/usr/bin/env python3
"""Run SQL from stdin on ONE hosted Supabase project and print the result like
`psql -Atq` (one row per line, columns joined by "|"). Used by the function
tests when they run against the hosted LECOVA project (dummy data only).

Uses the Supabase Management API (POST /v1/projects/<ref>/database/query).
Needs HOSTED_PROJECT_REF and SUPABASE_ACCESS_TOKEN (in this cloud session the
network proxy supplies the real token, so the variable can be a placeholder).
Only the last statement's rows are printed, which is all the tests read.
"""
import json
import os
import re
import sys
import urllib.request

ref = os.environ.get("HOSTED_PROJECT_REF", "")
if not re.fullmatch(r"[a-z]{20}", ref):
    sys.exit("Set HOSTED_PROJECT_REF to the 20-letter project ref.")
token = os.environ.get("SUPABASE_ACCESS_TOKEN") or sys.exit("Set SUPABASE_ACCESS_TOKEN.")

req = urllib.request.Request(
    f"https://api.supabase.com/v1/projects/{ref}/database/query",
    data=json.dumps({"query": sys.stdin.read()}).encode(),
    headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
    method="POST",
)
try:
    with urllib.request.urlopen(req, timeout=60) as res:
        rows = json.load(res)
except urllib.error.HTTPError as e:
    sys.exit(f"SQL failed (HTTP {e.code}): {e.read().decode()[:500]}")


def cell(v):
    if v is None:
        return ""
    if isinstance(v, bool):
        return "t" if v else "f"
    if isinstance(v, (dict, list)):
        return json.dumps(v, separators=(",", ":"))
    return str(v)


for row in rows if isinstance(rows, list) else []:
    print("|".join(cell(v) for v in row.values()))
