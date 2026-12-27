-- LECOVA stage 7: what the web app needs to run on Supabase alone.
--
--  1. set_import_decisions: saves the review choices for many statement rows in
--     one call (the API server's PATCH /imports/:id/rows), instead of one
--     request per row.
--  2. Rate limits kept in the database, because Edge Functions keep nothing
--     between requests. Same limits as the API server:
--       - assistant questions: 30 a minute per person;
--       - uploads: 40 new files every 10 minutes per person.
--
-- Nothing here deletes or rewrites existing records.

-- ======================================================================= rate limits
create table private.rate_limits (
  profile_id uuid not null,
  bucket text not null,
  window_start timestamptz not null,
  hits integer not null default 0,
  primary key (profile_id, bucket, window_start)
);
revoke all on private.rate_limits from public, anon, authenticated;

-- Counts one use in a fixed window; fails with 429 once the limit is reached.
create function private.hit_rate_limit(p_profile uuid, p_bucket text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_seconds int;
  v_limit int;
  v_message text;
  v_window timestamptz;
  v_hits int;
begin
  case p_bucket
    when 'assistant' then
      v_seconds := 60; v_limit := 30; v_message := 'Please wait a moment before asking another question.';
    when 'upload' then
      v_seconds := 600; v_limit := 40; v_message := 'Too many uploads in a short time. Please wait a few minutes.';
    else
      perform private.fail(400, 'invalid', 'Unknown limit.');
  end case;
  if p_profile is null then
    perform private.fail(401, 'not_signed_in', 'Sign in to continue.');
  end if;
  v_window := to_timestamp(floor(extract(epoch from now()) / v_seconds) * v_seconds);
  insert into private.rate_limits as r (profile_id, bucket, window_start, hits)
  values (p_profile, p_bucket, v_window, 1)
  on conflict (profile_id, bucket, window_start) do update set hits = r.hits + 1
  returning r.hits into v_hits;
  if v_hits > v_limit then
    perform private.fail(429, 'rate_limited', v_message);
  end if;
  -- Old windows are no longer needed.
  delete from private.rate_limits r where r.profile_id = p_profile and r.bucket = p_bucket and r.window_start < v_window - interval '1 day';
end;
$$;
revoke all on function private.hit_rate_limit(uuid, text) from public, anon, authenticated;

-- Called by the "reports" function, as the signed-in user, before each
-- assistant answer. A person can only use up their own allowance.
create function public.consume_rate_limit(p_bucket text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_bucket <> 'assistant' then
    perform private.fail(400, 'invalid', 'Unknown limit.');
  end if;
  perform private.hit_rate_limit((select auth.uid()), p_bucket);
end;
$$;
revoke all on function public.consume_rate_limit(text) from public, anon;
grant execute on function public.consume_rate_limit(text) to authenticated;

-- Uploads: counted when the server checks a new file (a re-check of the same
-- file, e.g. a retry, does not count again).
create or replace function public.record_upload_check(
  p_storage_key text, p_uploaded_by uuid, p_sha256 text, p_mime_type text, p_category text, p_size_bytes int)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.business_from_path(p_storage_key);
begin
  if v_business is null then
    perform private.fail(400, 'invalid_key', 'Not a document storage key.');
  end if;
  if not exists (select 1 from storage.objects o
                 where o.bucket_id = 'documents' and o.name = p_storage_key and o.owner_id = p_uploaded_by::text) then
    perform private.fail(404, 'not_uploaded', 'The file was not found in storage.');
  end if;
  if not exists (select 1 from private.upload_checks c where c.storage_key = p_storage_key) then
    perform private.hit_rate_limit(p_uploaded_by, 'upload');
  end if;
  insert into private.upload_checks (storage_key, business_id, uploaded_by, sha256, mime_type, category, size_bytes)
  values (p_storage_key, v_business, p_uploaded_by, lower(p_sha256), p_mime_type, p_category, p_size_bytes)
  on conflict (storage_key) do update set
    sha256 = excluded.sha256, mime_type = excluded.mime_type, category = excluded.category,
    size_bytes = excluded.size_bytes, checked_at = now();
  delete from private.upload_checks c
  where c.checked_at < now() - interval '30 days'
    and not exists (select 1 from storage.objects o where o.bucket_id = 'documents' and o.name = c.storage_key);
end;
$$;
revoke all on function public.record_upload_check(text, uuid, text, text, text, int) from public, anon, authenticated;
grant execute on function public.record_upload_check(text, uuid, text, text, text, int) to service_role;

-- ======================================================================= import review choices
-- Same rules as PATCH /imports/:id/rows on the API server:
--   * owner or editor; the import must still be open for review;
--   * every row must belong to this import;
--   * rows already in the records are left as they are;
--   * an empty category clears it.
-- Amounts and the bank's description stay as read from the statement; only
-- the person's choices change.
create function public.set_import_decisions(p_batch_id uuid, p_rows jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_batch public.import_batches;
  v_row jsonb;
  v_id uuid;
begin
  select * into v_batch from public.import_batches b where b.id = p_batch_id;
  if not found or not private.is_member(v_batch.business_id) then
    perform private.fail(404, 'not_found', 'Import not found');
  end if;
  perform private.require_role(v_batch.business_id, array['owner', 'editor']);
  if v_batch.status <> 'review' then
    perform private.fail(409, 'bad_state', 'This import is closed.');
  end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 5000 then
    perform private.fail(400, 'invalid', 'Up to 5,000 rows can be saved at once.');
  end if;

  for v_row in select value from jsonb_array_elements(p_rows) loop
    begin
      v_id := (v_row ->> 'id')::uuid;
    exception when others then
      perform private.fail(400, 'bad_request', 'A row does not belong to this import');
    end;
    if not exists (select 1 from public.import_rows r where r.id = v_id and r.batch_id = v_batch.id) then
      perform private.fail(400, 'bad_request', 'A row does not belong to this import');
    end if;
    if coalesce(v_row ->> 'decision', '') not in ('import', 'skip', 'pending') then
      perform private.fail(400, 'invalid', 'Each row needs a decision: import, skip or pending.');
    end if;
    if (v_row ? 'kind') and coalesce(v_row ->> 'kind', '') not in ('income', 'expense') then
      perform private.fail(400, 'invalid', 'A row type must be income or expense.');
    end if;
    if nullif(v_row ->> 'date', '') is not null and (v_row ->> 'date') !~ '^\d{4}-\d{2}-\d{2}$' then
      perform private.fail(400, 'invalid', 'A date must look like 2025-04-06.');
    end if;
    begin
      perform (nullif(v_row ->> 'date', ''))::date;
    exception when others then
      perform private.fail(400, 'invalid', 'A date must look like 2025-04-06.');
    end;
    if length(coalesce(v_row ->> 'category', '')) > 100 or length(coalesce(v_row ->> 'description', '')) > 240 then
      perform private.fail(400, 'invalid', 'A category or description is too long.');
    end if;
  end loop;

  perform private.set_via('import.review');
  update public.import_rows r set
    decision = c ->> 'decision',
    kind = case when nullif(c ->> 'kind', '') is not null then c ->> 'kind' else r.kind end,
    category = case when c ? 'category' then nullif(btrim(c ->> 'category'), '') else r.category end,
    allowable = case when jsonb_typeof(c -> 'allowable') = 'boolean' then (c ->> 'allowable')::boolean else r.allowable end,
    date = case when nullif(c ->> 'date', '') is not null then (c ->> 'date')::date else r.date end,
    description = case when nullif(c ->> 'description', '') is not null then c ->> 'description' else r.description end
  from jsonb_array_elements(p_rows) c
  where r.id = (c ->> 'id')::uuid and r.batch_id = v_batch.id and r.transaction_id is null;
  perform private.set_via(null);
end;
$$;
revoke all on function public.set_import_decisions(uuid, jsonb) from public, anon;
grant execute on function public.set_import_decisions(uuid, jsonb) to authenticated;

-- ======================================================================= export audit
-- Downloads (CSV, Excel, invoice PDFs) are logged as on the API server.
-- Called by the "exports" function as the signed-in user; members only, and
-- only these fixed actions, so it cannot be used to write arbitrary entries.
create function public.log_export(p_business_id uuid, p_entity text, p_entity_id text, p_details jsonb default '{}')
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_role(p_business_id, array['owner', 'editor', 'viewer']);
  if p_entity not in ('export', 'import_batch', 'invoice') then
    perform private.fail(400, 'invalid', 'Unknown export.');
  end if;
  if length(coalesce(p_entity_id, '')) > 64 or pg_column_size(p_details) > 2000 then
    perform private.fail(400, 'invalid', 'Export details are too long.');
  end if;
  insert into public.audit_log (business_id, profile_id, action, entity, entity_id, details)
  values (p_business_id, (select auth.uid()), 'export.download', p_entity, p_entity_id, coalesce(p_details, '{}'::jsonb));
end;
$$;
revoke all on function public.log_export(uuid, text, text, jsonb) from public, anon;
grant execute on function public.log_export(uuid, text, text, jsonb) to authenticated;
