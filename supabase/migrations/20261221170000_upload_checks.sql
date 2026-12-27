-- LECOVA stage 6: server-side file checks and saving on-device extraction.
--
-- Supabase Storage only checks the file type the app declares. Before a file
-- becomes a document, the "documents-intake" Edge Function now reads its bytes,
-- identifies the type by content (magic bytes, as the API server does), works
-- out its SHA-256 itself and records the result here. register_document only
-- accepts files with a check, and takes the fingerprint, type and size from
-- the check, never from the app. Files that fail are deleted by the function.
--
-- OCR runs on the device (web browser or the Expo Go app), because Edge
-- Functions on the free plan allow 2 seconds of CPU. The result is saved
-- through save_document_extraction, which checks its shape and size.
--
-- Nothing here deletes or rewrites existing records.

-- ======================================================================= checks
create table private.upload_checks (
  storage_key text primary key,
  business_id uuid not null references public.businesses (id),
  uploaded_by uuid not null,
  sha256 text not null,
  mime_type text not null,
  category text not null,
  size_bytes integer not null,
  checked_at timestamptz not null default now(),
  constraint upload_checks_sha256 check (sha256 ~ '^[0-9a-f]{64}$'),
  constraint upload_checks_category check (category in ('image', 'pdf', 'csv', 'xlsx')),
  constraint upload_checks_mime check (mime_type in ('image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'image/tiff',
    'application/pdf', 'text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')),
  constraint upload_checks_size check (size_bytes between 1 and 15728640)
);
revoke all on private.upload_checks from public, anon, authenticated;

-- Which document kinds accept which file types (as the API server's upload routes).
create function private.kind_accepts(p_kind text, p_category text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case p_kind
    when 'bank_statement' then p_category in ('csv', 'xlsx', 'pdf')
    else p_category in ('image', 'pdf')
  end;
$$;

-- What the intake function needs to know about an upload before reading it.
-- Service role only.
create function public.upload_status(p_storage_key text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'exists', o.id is not null,
    'ownerId', o.owner_id,
    'businessId', private.business_from_path(p_storage_key),
    'registered', exists (select 1 from public.documents d where d.storage_key = p_storage_key))
  from (select 1) one
  left join storage.objects o on o.bucket_id = 'documents' and o.name = p_storage_key;
$$;

-- Records a passed check. Service role only: called by the intake function
-- after it has read the file's bytes.
create function public.record_upload_check(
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
  insert into private.upload_checks (storage_key, business_id, uploaded_by, sha256, mime_type, category, size_bytes)
  values (p_storage_key, v_business, p_uploaded_by, lower(p_sha256), p_mime_type, p_category, p_size_bytes)
  on conflict (storage_key) do update set
    sha256 = excluded.sha256, mime_type = excluded.mime_type, category = excluded.category,
    size_bytes = excluded.size_bytes, checked_at = now();
  -- Tidy checks for files that no longer exist.
  delete from private.upload_checks c
  where c.checked_at < now() - interval '30 days'
    and not exists (select 1 from storage.objects o where o.bucket_id = 'documents' and o.name = c.storage_key);
end;
$$;

revoke all on function public.upload_status(text), public.record_upload_check(text, uuid, text, text, text, int) from public, anon, authenticated;
grant execute on function public.upload_status(text), public.record_upload_check(text, uuid, text, text, text, int) to service_role;
revoke all on function private.kind_accepts(text, text) from public, anon;
grant execute on function private.kind_accepts(text, text) to authenticated;

-- ======================================================================= register_document
-- Same contract as stage 4, but the file must have passed the server check.
-- The fingerprint, type and size come from the check; an "sha256" sent by the
-- app is ignored.
create or replace function public.register_document(p_business_id uuid, p_input jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key text := p_input ->> 'storageKey';
  v_kind text := coalesce(nullif(p_input ->> 'kind', ''), 'receipt');
  v_filename text := left(regexp_replace(coalesce(nullif(btrim(p_input ->> 'filename'), ''), 'upload'), '[^A-Za-z0-9_.\- ()]', '_', 'g'), 120);
  v_object storage.objects;
  v_check private.upload_checks;
  v_doc public.documents;
  v_existing boolean;
begin
  perform private.require_role(p_business_id, array['owner', 'editor']);
  if private.business_from_path(v_key) is distinct from p_business_id then
    perform private.fail(400, 'invalid_key', 'The file must be uploaded to this business''s folder.');
  end if;
  if v_kind not in ('receipt', 'purchase_invoice', 'bank_statement', 'platform_statement', 'vehicle', 'other') then
    perform private.fail(400, 'invalid', 'Unknown document type.');
  end if;
  select * into v_object from storage.objects o where o.bucket_id = 'documents' and o.name = v_key;
  if not found then
    perform private.fail(404, 'not_uploaded', 'The file was not found in storage. Upload it first.');
  end if;
  if v_object.owner_id is distinct from (select auth.uid())::text then
    perform private.fail(403, 'not_uploader', 'Only the person who uploaded a file can register it.');
  end if;
  if exists (select 1 from public.documents d where d.storage_key = v_key) then
    perform private.fail(409, 'already_registered', 'This upload is already recorded.');
  end if;
  select * into v_check from private.upload_checks c where c.storage_key = v_key;
  if not found or v_check.uploaded_by is distinct from (select auth.uid()) then
    perform private.fail(409, 'not_checked', 'This file has not been checked yet. Please upload it again.');
  end if;
  if not private.kind_accepts(v_kind, v_check.category) then
    perform private.fail(415, 'unsupported_file', 'This file type is not supported for this kind of document.',
      jsonb_build_object('category', v_check.category, 'kind', v_kind));
  end if;

  select * into v_doc from public.documents d where d.business_id = p_business_id and d.sha256 = v_check.sha256 for update;
  v_existing := found; -- keep it: any later PERFORM resets FOUND
  if v_existing and v_doc.deleted_at is null and v_doc.status <> 'discarded' then
    return jsonb_build_object('duplicate', true, 'document', to_jsonb(v_doc));
  end if;

  perform private.set_via('document.upload');
  if v_existing then
    -- Previously discarded: bring it back for a fresh review.
    update public.documents d set
      storage_key = v_key, filename = v_filename, kind = v_kind,
      mime_type = v_check.mime_type, size_bytes = v_check.size_bytes,
      encrypted = false, status = 'uploaded', deleted_at = null,
      extraction = null, extraction_error = null, transaction_id = null
    where d.id = v_doc.id
    returning * into v_doc;
  else
    insert into public.documents (business_id, uploaded_by, kind, filename, mime_type, size_bytes, sha256, storage_key, encrypted, status)
    values (p_business_id, (select auth.uid()), v_kind, v_filename, v_check.mime_type,
            v_check.size_bytes, v_check.sha256, v_key, false, 'uploaded')
    returning * into v_doc;
  end if;
  perform private.set_via(null);
  return jsonb_build_object('duplicate', false, 'document', to_jsonb(v_doc));
end;
$$;

-- ======================================================================= extraction
-- The device reads the document and sends back the suggested values (the
-- same shape the API server stores). Either an extraction or an error message.
revoke update (extraction, extraction_error) on public.documents from authenticated;

create function public.save_document_extraction(p_document_id uuid, p_extraction jsonb, p_error text default null)
returns public.documents
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc public.documents;
  v_error text := nullif(btrim(p_error), '');
begin
  select * into v_doc from public.documents d where d.id = p_document_id and d.deleted_at is null for update;
  if not found then
    perform private.fail(404, 'not_found', 'Document not found');
  end if;
  perform private.require_role(v_doc.business_id, array['owner', 'editor']);
  if v_doc.status not in ('uploaded', 'needs_review', 'failed') then
    perform private.fail(409, 'bad_state', 'This document has already been confirmed or discarded.');
  end if;
  if (p_extraction is null) = (v_error is null) then
    perform private.fail(400, 'invalid', 'Send either the extracted values or an error message.');
  end if;
  if v_error is not null and char_length(v_error) > 300 then
    perform private.fail(400, 'invalid', 'The error message is too long.');
  end if;
  if p_extraction is not null then
    if jsonb_typeof(p_extraction) <> 'object'
       or coalesce(p_extraction ->> 'method', '') not in ('ocr', 'pdf_text', 'pdf_ocr')
       or octet_length(p_extraction::text) > 262144 then
      perform private.fail(400, 'invalid', 'The extracted values are not in the expected format.');
    end if;
    if jsonb_typeof(p_extraction -> 'warnings') is distinct from 'array'
       or (p_extraction ? 'gross' and jsonb_typeof(p_extraction -> 'gross') not in ('number', 'null'))
       or (p_extraction ? 'vat' and jsonb_typeof(p_extraction -> 'vat') not in ('number', 'null'))
       or (p_extraction ? 'net' and jsonb_typeof(p_extraction -> 'net') not in ('number', 'null'))
       or (p_extraction ? 'date' and jsonb_typeof(p_extraction -> 'date') = 'string'
           and (p_extraction ->> 'date') !~ '^\d{4}-\d{2}-\d{2}$') then
      perform private.fail(400, 'invalid', 'The extracted values are not in the expected format.');
    end if;
  end if;

  perform private.set_via(case when v_error is null then 'document.extracted' else 'document.extract_failed' end);
  update public.documents d set
    extraction = p_extraction,
    extraction_error = v_error,
    status = case when v_error is null then 'needs_review' else 'failed' end
  where d.id = p_document_id
  returning * into v_doc;
  perform private.set_via(null);
  return v_doc;
end;
$$;

revoke all on function public.save_document_extraction(uuid, jsonb, text) from public, anon;
grant execute on function public.save_document_extraction(uuid, jsonb, text) to authenticated;
