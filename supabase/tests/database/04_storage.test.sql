-- LECOVA stage 4 file storage tests (pgTAP). Run with: supabase test db
-- Inserting a row into storage.objects as a signed-in user is what the
-- Storage API does for an upload, so the same access rules apply. Real
-- uploads through the Storage API are checked separately (see the stage 4 report).
begin;
create extension if not exists pgtap with schema extensions;
select plan(37);

-- ------------------------------------------------------------ set-up (as the database owner)
insert into public.beta_invites (email, note) values
  ('carol.viewer@lecova.test', 'dummy'), ('dave.editor@lecova.test', 'dummy'), ('eve.nobody@lecova.test', 'dummy')
  on conflict do nothing;
insert into auth.users (instance_id, id, aud, role, email, raw_user_meta_data, created_at, updated_at, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000000000', '44444444-4444-4444-8444-444444444444', 'authenticated', 'authenticated', 'carol.viewer@lecova.test', '{}', now(), now(), now()),
  ('00000000-0000-0000-0000-000000000000', '55555555-5555-4555-8555-555555555555', 'authenticated', 'authenticated', 'dave.editor@lecova.test', '{}', now(), now(), now());
insert into public.business_members (business_id, profile_id, role) values
  ('aaaaaaaa-0000-4000-8000-000000000001', '44444444-4444-4444-8444-444444444444', 'viewer'),
  ('aaaaaaaa-0000-4000-8000-000000000001', '55555555-5555-4555-8555-555555555555', 'editor');

create function pg_temp.affected(statement text) returns int language plpgsql as $$
declare n int;
begin
  execute statement;
  get diagnostics n = row_count;
  return n;
end;
$$;
create function pg_temp.act_as(person uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', person, 'role', 'authenticated')::text, true);
$$;
-- What the Storage API writes for an upload by the signed-in user.
create function pg_temp.upload(path text, size bigint default 1234, mime text default 'image/jpeg') returns void language sql as $$
  insert into storage.objects (bucket_id, name, owner, owner_id, metadata)
  values ('documents', path, auth.uid(), auth.uid()::text, jsonb_build_object('size', size, 'mimetype', mime));
$$;
grant execute on function pg_temp.affected(text), pg_temp.act_as(uuid), pg_temp.upload(text, bigint, text) to authenticated, anon;

-- ------------------------------------------------------------ the bucket
select is((select public from storage.buckets where id = 'documents'), false, 'the documents bucket is private');
select is((select file_size_limit from storage.buckets where id = 'documents'), 15728640::bigint, 'files are limited to 15 MB');
select is((select allowed_mime_types && array['text/html', 'image/svg+xml', 'application/javascript', 'application/zip'] from storage.buckets where id = 'documents'), false,
  'web pages, SVG, scripts and archives cannot be stored');
select is((select allowed_mime_types @> array['image/jpeg', 'image/heic', 'application/pdf', 'text/csv'] from storage.buckets where id = 'documents'), true,
  'photos (including iPhone HEIC), PDFs and CSV files can be stored');
select is((select count(*)::int from pg_policy where polrelid = 'storage.objects'::regclass and polcmd in ('w', 'd', '*')), 0,
  'there are no rules that allow replacing or deleting stored files');

set local role authenticated;

-- ------------------------------------------------------------ uploading (Alice, owner of A)
select pg_temp.act_as('11111111-1111-4111-8111-111111111111');
select lives_ok($$ select pg_temp.upload('aaaaaaaa-0000-4000-8000-000000000001/0a000000-0000-4000-8000-000000000001') $$, 'Alice can upload into her business''s folder');
select throws_ok($$ select pg_temp.upload('bbbbbbbb-0000-4000-8000-000000000002/0a000000-0000-4000-8000-000000000002') $$, '42501', null, 'Alice cannot upload into Bob''s folder');
select throws_ok($$ select pg_temp.upload('aaaaaaaa-0000-4000-8000-000000000001/receipt.jpg') $$, '42501', null, 'files must have a random name, not the original file name');
select throws_ok($$ select pg_temp.upload('aaaaaaaa-0000-4000-8000-000000000001/x/0a000000-0000-4000-8000-000000000003') $$, '42501', null, 'sub-folders are not allowed');
select throws_ok($$ select pg_temp.upload('0a000000-0000-4000-8000-000000000004') $$, '42501', null, 'files must sit inside a business folder');
select throws_ok($$ insert into storage.objects (bucket_id, name, owner_id) values ('somewhere-else', 'aaaaaaaa-0000-4000-8000-000000000001/0a000000-0000-4000-8000-000000000005', auth.uid()::text) $$,
  '42501', null, 'nothing can be put in any other bucket');
select is(pg_temp.affected($$ update storage.objects set metadata = '{"size": 1}' where name like 'aaaaaaaa-0000-4000-8000-000000000001/%' $$), 0, 'a stored file cannot be replaced or changed');
select throws_ok($$ delete from storage.objects where name like 'aaaaaaaa-0000-4000-8000-000000000001/%' $$, null, null,
  'a stored file cannot be deleted (Supabase also blocks deletes in SQL; deletes through the Storage API are checked separately)');

-- ------------------------------------------------------------ other people
select pg_temp.act_as('44444444-4444-4444-8444-444444444444');
select is((select count(*)::int from storage.objects where bucket_id = 'documents'), 1, 'a viewer in the business can read its files');
select throws_ok($$ select pg_temp.upload('aaaaaaaa-0000-4000-8000-000000000001/0c000000-0000-4000-8000-000000000001') $$, '42501', null, 'a viewer cannot upload');
select pg_temp.act_as('55555555-5555-4555-8555-555555555555');
select lives_ok($$ select pg_temp.upload('aaaaaaaa-0000-4000-8000-000000000001/0d000000-0000-4000-8000-000000000001', 2048, 'application/pdf') $$, 'an editor can upload');
select pg_temp.act_as('22222222-2222-4222-8222-222222222222');
select is((select count(*)::int from storage.objects where name like 'aaaaaaaa-0000-4000-8000-000000000001/%'), 0, 'Bob cannot see Alice''s files');
reset role;
set local role anon;
select is((select count(*)::int from storage.objects where bucket_id = 'documents'), 0, 'signed-out users cannot see any files');
reset role;
set local role authenticated;

-- ------------------------------------------------------------ recording an upload (register_document)
-- Since stage 6 a file must pass the server check (documents-intake) first;
-- here the database owner records the checks that function would make.
reset role;
insert into private.upload_checks (storage_key, business_id, uploaded_by, sha256, mime_type, category, size_bytes) values
  ('aaaaaaaa-0000-4000-8000-000000000001/0a000000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', repeat('a1', 32), 'image/jpeg', 'image', 1234),
  ('aaaaaaaa-0000-4000-8000-000000000001/0a000000-0000-4000-8000-000000000006', 'aaaaaaaa-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', repeat('a1', 32), 'image/jpeg', 'image', 1234);
set local role authenticated;
select pg_temp.act_as('11111111-1111-4111-8111-111111111111');
select throws_ok($$ insert into public.documents (business_id, filename, mime_type, size_bytes, sha256, storage_key)
  values ('aaaaaaaa-0000-4000-8000-000000000001', 'fake.jpg', 'image/jpeg', 1, repeat('f', 64), 'aaaaaaaa-0000-4000-8000-000000000001/0a000000-0000-4000-8000-000000000001') $$,
  '42501', null, 'document records cannot be created directly');
select is((public.register_document('aaaaaaaa-0000-4000-8000-000000000001', jsonb_build_object(
  'storageKey', 'aaaaaaaa-0000-4000-8000-000000000001/0a000000-0000-4000-8000-000000000001', 'filename', 'Till receipt <b>.jpg', 'kind', 'receipt', 'sha256', repeat('a1', 32))) ->> 'duplicate'),
  'false', 'Alice can record her upload');
select is((select size_bytes || ':' || mime_type || ':' || status from public.documents where storage_key = 'aaaaaaaa-0000-4000-8000-000000000001/0a000000-0000-4000-8000-000000000001'),
  '1234:image/jpeg:uploaded', 'the size and type come from the server check, not from the app');
select is((select filename from public.documents where storage_key = 'aaaaaaaa-0000-4000-8000-000000000001/0a000000-0000-4000-8000-000000000001'), 'Till receipt _b_.jpg',
  'unsafe characters in the file name are replaced');
select is((select uploaded_by from public.documents where storage_key = 'aaaaaaaa-0000-4000-8000-000000000001/0a000000-0000-4000-8000-000000000001'),
  '11111111-1111-4111-8111-111111111111'::uuid, 'the record shows who uploaded it');
select throws_ok($$ select public.register_document('aaaaaaaa-0000-4000-8000-000000000001', jsonb_build_object('storageKey', 'aaaaaaaa-0000-4000-8000-000000000001/0a000000-0000-4000-8000-000000000001', 'sha256', repeat('a2', 32))) $$,
  'PT409', null, 'the same upload cannot be recorded twice');
select throws_ok($$ select public.register_document('aaaaaaaa-0000-4000-8000-000000000001', jsonb_build_object('storageKey', 'aaaaaaaa-0000-4000-8000-000000000001/0e000000-0000-4000-8000-000000000001', 'sha256', repeat('a3', 32))) $$,
  'PT404', null, 'a file that was never uploaded cannot be recorded');
select throws_ok($$ select public.register_document('aaaaaaaa-0000-4000-8000-000000000001', jsonb_build_object('storageKey', 'aaaaaaaa-0000-4000-8000-000000000001/0d000000-0000-4000-8000-000000000001', 'sha256', repeat('a4', 32))) $$,
  'PT403', null, 'only the person who uploaded a file can record it');
select lives_ok($$ select pg_temp.upload('aaaaaaaa-0000-4000-8000-000000000001/0a000000-0000-4000-8000-000000000006') $$, 'Alice uploads the same receipt again by mistake');
select is((select (r -> 'document' ->> 'storage_key') || ':' || (r ->> 'duplicate') from public.register_document('aaaaaaaa-0000-4000-8000-000000000001', jsonb_build_object(
  'storageKey', 'aaaaaaaa-0000-4000-8000-000000000001/0a000000-0000-4000-8000-000000000006', 'sha256', repeat('a1', 32))) r),
  'aaaaaaaa-0000-4000-8000-000000000001/0a000000-0000-4000-8000-000000000001:true', 'the same file twice returns the document already recorded');
select is((select count(*)::int from public.find_document_by_hash('aaaaaaaa-0000-4000-8000-000000000001', repeat('A1', 32))), 1,
  'the app can check for a duplicate before uploading');
select is(pg_temp.affected($$ update public.documents set status = 'discarded' where sha256 = repeat('a1', 32) $$), 1, 'an unconfirmed document can be discarded');
select is((select (r ->> 'duplicate') || ':' || (r -> 'document' ->> 'status') from public.register_document('aaaaaaaa-0000-4000-8000-000000000001', jsonb_build_object(
  'storageKey', 'aaaaaaaa-0000-4000-8000-000000000001/0a000000-0000-4000-8000-000000000006', 'sha256', repeat('a1', 32))) r),
  'false:uploaded', 'uploading a discarded file again brings it back for review');
select public.confirm_document((select id from public.documents where sha256 = repeat('a1', 32)),
  '{"date":"2025-08-01","description":"Dummy till receipt","category":"Travel","amount":4.2}');
select throws_ok($$ update public.documents set status = 'discarded' where sha256 = repeat('a1', 32) $$, 'PT409', null, 'a confirmed document stays with its record');
select pg_temp.act_as('22222222-2222-4222-8222-222222222222');
select throws_ok($$ select public.register_document('aaaaaaaa-0000-4000-8000-000000000001', jsonb_build_object('storageKey', 'aaaaaaaa-0000-4000-8000-000000000001/0a000000-0000-4000-8000-000000000001', 'sha256', repeat('a5', 32))) $$,
  'PT404', null, 'Bob cannot record files in Alice''s business');
select throws_ok($$ select public.register_document('bbbbbbbb-0000-4000-8000-000000000002', jsonb_build_object('storageKey', 'aaaaaaaa-0000-4000-8000-000000000001/0a000000-0000-4000-8000-000000000001', 'sha256', repeat('a5', 32))) $$,
  'PT400', null, 'Bob cannot claim Alice''s file for his own business');

-- ------------------------------------------------------------ limits that protect the free plan
reset role;
-- Bob's business already holds 250 MB.
insert into storage.objects (bucket_id, name, owner_id, metadata)
  values ('documents', 'bbbbbbbb-0000-4000-8000-000000000002/0b000000-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', '{"size": 262144000, "mimetype": "application/pdf"}');
-- Alice has uploaded 40 files in the last few minutes (2 earlier in this test + 38 here).
insert into storage.objects (bucket_id, name, owner_id, metadata)
  select 'documents', 'aaaaaaaa-0000-4000-8000-000000000001/' || gen_random_uuid(), '11111111-1111-4111-8111-111111111111', '{"size": 10, "mimetype": "image/jpeg"}'
  from generate_series(1, 38);
set local role authenticated;
select pg_temp.act_as('22222222-2222-4222-8222-222222222222');
select throws_ok($$ select pg_temp.upload('bbbbbbbb-0000-4000-8000-000000000002/0b000000-0000-4000-8000-000000000002') $$, '42501', null, 'a business at its 250 MB storage limit cannot upload more');
select pg_temp.act_as('11111111-1111-4111-8111-111111111111');
select throws_ok($$ select pg_temp.upload('aaaaaaaa-0000-4000-8000-000000000001/0a000000-0000-4000-8000-000000000099') $$, '42501', null, 'more than 40 uploads in 10 minutes are refused');
select pg_temp.act_as('55555555-5555-4555-8555-555555555555');
select lives_ok($$ select pg_temp.upload('aaaaaaaa-0000-4000-8000-000000000001/0d000000-0000-4000-8000-000000000002') $$, '... but the limit is per person, so a colleague can still upload');
reset role;

select * from finish();
rollback;
