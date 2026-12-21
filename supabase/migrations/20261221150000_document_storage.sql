-- LECOVA stage 4: private file storage for receipts, statements and other documents.
--
-- Replaces artifacts/api-server/src/lib/storage.ts and the upload part of
-- services/documents.ts. Upload flow for the apps:
--   1. Work out the file's SHA-256 on the device; call find_document_by_hash
--      to skip uploading a file the business already has.
--   2. Upload to the private bucket "documents" at <business id>/<random uuid>
--      (Supabase Storage, signed in).
--   3. Call register_document. It reads the file's size and type from Storage
--      itself (not from the app) and creates the document record.
--
-- Files are never public and are never served from a guessable address.
-- Members read them through the signed-in Storage API or short-lived signed
-- URLs. Nobody can overwrite or delete a stored file, because documents are
-- evidence for the accounts. Express also kept files when a document was
-- discarded.

-- ======================================================================= bucket

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'documents', 'documents', false,
  15 * 1024 * 1024, -- 15 MB, the same limit as MAX_UPLOAD_MB in the Express API
  array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'image/tiff',
        'application/pdf', 'text/csv',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- ======================================================================= helpers

-- The business a stored file belongs to, or null if the path is not exactly
-- <business uuid>/<file uuid> (lower case, no file name, no sub-folders).
create function private.business_from_path(p_name text)
returns uuid
language sql
immutable
set search_path = ''
as $$
  select case
    when p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then split_part(p_name, '/', 1)::uuid
  end;
$$;

-- Owners and editors may upload into their business's folder, within limits
-- that keep the free plan's 1 GB of storage safe:
--  * at most 40 uploads per person per 10 minutes (UPLOADS_PER_10_MIN in Express);
--  * at most 250 MB stored per business (beta limit; can be raised later).
create function private.can_upload_document(p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_business uuid := private.business_from_path(p_name);
begin
  if v_business is null or (select auth.uid()) is null then
    return false;
  end if;
  if not private.has_role(v_business, array['owner', 'editor']) then
    return false;
  end if;
  if (select count(*) from storage.objects o
       where o.bucket_id = 'documents' and o.owner_id = (select auth.uid())::text
         and o.created_at > now() - interval '10 minutes') >= 40 then
    return false;
  end if;
  if (select coalesce(sum((o.metadata ->> 'size')::bigint), 0) from storage.objects o
       where o.bucket_id = 'documents' and o.name like v_business::text || '/%') >= 250 * 1024 * 1024 then
    return false;
  end if;
  return true;
end;
$$;

revoke all on function private.business_from_path(text), private.can_upload_document(text) from public, anon;
grant execute on function private.business_from_path(text), private.can_upload_document(text) to authenticated;

-- ======================================================================= storage policies

create policy documents_files_read on storage.objects for select to authenticated
  using (bucket_id = 'documents' and private.is_member(private.business_from_path(name)));

create policy documents_files_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'documents' and private.can_upload_document(name));

-- No UPDATE or DELETE policies: stored files cannot be replaced or removed
-- through the API (an upload with "upsert" is refused).

-- ======================================================================= document records

-- Records are created only by register_document, so a record always points to
-- a real file in the same business's folder, uploaded by the same person.
revoke insert on public.documents from authenticated;

create function public.find_document_by_hash(p_business_id uuid, p_sha256 text)
returns setof public.documents
language sql
stable
set search_path = ''
as $$
  select d.* from public.documents d
  where d.business_id = p_business_id and d.sha256 = lower(p_sha256)
    and d.deleted_at is null and d.status <> 'discarded';
$$;

-- p_input: {"storageKey": "<business id>/<uuid>", "filename": "receipt.jpg",
--           "kind": "receipt", "sha256": "<64 hex characters>"}
-- Returns {"duplicate": true|false, "document": {...}}. If the business already
-- has the same file, the existing document is returned, as in Express.
create function public.register_document(p_business_id uuid, p_input jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key text := p_input ->> 'storageKey';
  v_sha text := lower(btrim(p_input ->> 'sha256'));
  v_kind text := coalesce(nullif(p_input ->> 'kind', ''), 'receipt');
  v_filename text := left(regexp_replace(coalesce(nullif(btrim(p_input ->> 'filename'), ''), 'upload'), '[^A-Za-z0-9_.\- ()]', '_', 'g'), 120);
  v_object storage.objects;
  v_doc public.documents;
  v_existing boolean;
begin
  perform private.require_role(p_business_id, array['owner', 'editor']);
  if private.business_from_path(v_key) is distinct from p_business_id then
    perform private.fail(400, 'invalid_key', 'The file must be uploaded to this business''s folder.');
  end if;
  if v_sha is null or v_sha !~ '^[0-9a-f]{64}$' then
    perform private.fail(400, 'invalid', 'The file''s SHA-256 fingerprint is missing or malformed.');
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

  select * into v_doc from public.documents d where d.business_id = p_business_id and d.sha256 = v_sha for update;
  v_existing := found; -- keep it: any later PERFORM resets FOUND
  if v_existing and v_doc.deleted_at is null and v_doc.status <> 'discarded' then
    return jsonb_build_object('duplicate', true, 'document', to_jsonb(v_doc));
  end if;

  perform private.set_via('document.upload');
  if v_existing then
    -- Previously discarded: bring it back for a fresh review.
    update public.documents d set
      storage_key = v_key, filename = v_filename, kind = v_kind,
      mime_type = v_object.metadata ->> 'mimetype', size_bytes = (v_object.metadata ->> 'size')::int,
      encrypted = false, status = 'uploaded', deleted_at = null,
      extraction = null, extraction_error = null, transaction_id = null
    where d.id = v_doc.id
    returning * into v_doc;
  else
    insert into public.documents (business_id, uploaded_by, kind, filename, mime_type, size_bytes, sha256, storage_key, encrypted, status)
    values (p_business_id, (select auth.uid()), v_kind, v_filename, v_object.metadata ->> 'mimetype',
            (v_object.metadata ->> 'size')::int, v_sha, v_key, false, 'uploaded')
    returning * into v_doc;
  end if;
  perform private.set_via(null);
  return jsonb_build_object('duplicate', false, 'document', to_jsonb(v_doc));
end;
$$;

-- A confirmed document is kept with its record (Express: "Confirmed documents
-- are kept with their record"), and a record always keeps its stored file.
create function private.documents_before_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon')
     and old.status = 'confirmed' and (new.status <> 'confirmed' or new.deleted_at is not null) then
    perform private.fail(409, 'bad_state', 'Confirmed documents are kept with their record.');
  end if;
  return new;
end;
$$;
create trigger documents_before_update before update on public.documents
  for each row execute function private.documents_before_update();

revoke all on function private.documents_before_update() from public, anon;
grant execute on function private.documents_before_update() to authenticated;
revoke all on function public.find_document_by_hash(uuid, text), public.register_document(uuid, jsonb) from public, anon;
grant execute on function public.find_document_by_hash(uuid, text), public.register_document(uuid, jsonb) to authenticated;
