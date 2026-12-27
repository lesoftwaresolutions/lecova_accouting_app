#!/usr/bin/env bash
# Removes what the function tests left on the HOSTED LECOVA project after a test
# run, so the project goes back to its dummy seed state. DUMMY DATA ONLY.
#
# It touches nothing outside the two dummy businesses (Alice, Bob) and records
# created in them since SINCE, the dummy
# test user carol.viewer@lecova.test (all their files and documents: the seed has none),
# and audit entries created since SINCE (the
# test run's start time) for those businesses or with no business. Files are
# deleted through the Storage API, rows in one database transaction.
#
#   HOSTED_PROJECT_REF=<ref> SUPABASE_ACCESS_TOKEN=<token> H_URL=https://<ref>.supabase.co \
#   H_SECRET=<secret key> SINCE='2026-12-27 09:00:00+00' supabase/tests/tools/hosted-test-cleanup.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
: "${HOSTED_PROJECT_REF:?}" "${H_URL:?}" "${H_SECRET:?}" "${SINCE:?set SINCE to the test run start time}"
[[ "$H_URL" == "https://$HOSTED_PROJECT_REF.supabase.co" ]] || { echo "H_URL is not project $HOSTED_PROJECT_REF" >&2; exit 1; }
A=aaaaaaaa-0000-4000-8000-000000000001
B=bbbbbbbb-0000-4000-8000-000000000002
sql() { python3 "$here/hosted-sql.py"; }

# Safety: only the dummy seed's businesses may exist with these ids, and they must be demo businesses.
demo=$(echo "select count(*) from public.businesses where id in ('$A','$B') and is_demo" | sql)
[[ "$demo" == "2" ]] || { echo "Refusing: the dummy businesses are not both present and marked demo." >&2; exit 1; }

# 1. Files under the dummy businesses (the seed has none, and tests backdate some, so no date filter).
names=$(echo "select name from storage.objects where bucket_id='documents' and (name like '$A/%' or name like '$B/%')" | sql)
if [[ -n "$names" ]]; then
  body=$(python3 -c 'import json,sys;print(json.dumps({"prefixes":sys.stdin.read().split()}))' <<<"$names")
  curl -sf -X DELETE "$H_URL/storage/v1/object/documents" -H "apikey: $H_SECRET" -H "Authorization: Bearer $H_SECRET" \
    -H "Content-Type: application/json" --data-binary "$body" > /dev/null
fi
echo "files removed: $(wc -w <<<"$names")"

# 2. Rows, in one transaction. Row triggers are paused for this transaction only,
#    so removing test rows does not write new audit entries.
sql <<SQL
begin;
set local session_replication_role = replica;
-- Records the browser journeys add to the dummy businesses during the run (seed records are older).
delete from public.import_rows where batch_id in (select id from public.import_batches where business_id in ('$A','$B') and created_at >= '$SINCE');
delete from public.import_batches where business_id in ('$A','$B') and created_at >= '$SINCE';
delete from public.accounting_transactions where business_id in ('$A','$B') and created_at >= '$SINCE';
delete from public.platform_earnings where business_id in ('$A','$B') and created_at >= '$SINCE';
delete from public.invoices where business_id in ('$A','$B') and created_at >= '$SINCE';
delete from public.clients where business_id in ('$A','$B') and created_at >= '$SINCE';
delete from public.recurring_rules where business_id in ('$A','$B') and created_at >= '$SINCE';
delete from public.mileage_logs where business_id in ('$A','$B') and created_at >= '$SINCE';
delete from public.vehicles where business_id in ('$A','$B') and created_at >= '$SINCE';
-- Invoice numbering starts again where the remaining invoices leave it (the seed has none).
update public.businesses b set next_invoice_number = 1 + coalesce((select count(*) from public.invoices i where i.business_id = b.id), 0) where b.id in ('$A','$B');
delete from private.rate_limits where profile_id in (select id from auth.users where email like '%@lecova.test') and window_start >= '$SINCE';
delete from public.documents where business_id in ('$A','$B');
delete from private.upload_checks where business_id in ('$A','$B');
delete from public.business_members where profile_id in (select id from auth.users where email = 'carol.viewer@lecova.test');
delete from public.profiles where id in (select id from auth.users where email = 'carol.viewer@lecova.test');
delete from auth.identities where user_id in (select id from auth.users where email = 'carol.viewer@lecova.test');
delete from auth.users where email = 'carol.viewer@lecova.test';
delete from public.beta_invites where email = 'carol.viewer@lecova.test';
update public.beta_invites set revoked = false where email in ('alice.rider@lecova.test','bob.trader@lecova.test');
delete from public.audit_log where created_at >= '$SINCE' and (business_id in ('$A','$B') or business_id is null);
set local session_replication_role = origin;
commit;
select 'rows cleaned';
SQL
