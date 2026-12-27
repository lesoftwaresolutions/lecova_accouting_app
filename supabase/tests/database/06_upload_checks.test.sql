-- LECOVA stage 6 tests (pgTAP): server file checks and saving on-device extraction.
-- Run with: supabase test db
begin;
create extension if not exists pgtap with schema extensions;
select plan(42);

-- ------------------------------------------------------------ set-up (as the database owner)
insert into public.beta_invites (email, note) values ('carol.viewer@lecova.test', 'dummy') on conflict do nothing;
insert into auth.users (instance_id, id, aud, role, email, raw_user_meta_data, created_at, updated_at, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000000000', '44444444-4444-4444-8444-444444444444', 'authenticated', 'authenticated', 'carol.viewer@lecova.test', '{}', now(), now(), now());
insert into public.business_members (business_id, profile_id, role) values
  ('aaaaaaaa-0000-4000-8000-000000000001', '44444444-4444-4444-8444-444444444444', 'viewer');

create function pg_temp.act_as(person uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', person, 'role', 'authenticated')::text, true);
$$;
create function pg_temp.upload(path text, size bigint default 1234, mime text default 'image/jpeg') returns void language sql as $$
  insert into storage.objects (bucket_id, name, owner, owner_id, metadata)
  values ('documents', path, auth.uid(), auth.uid()::text, jsonb_build_object('size', size, 'mimetype', mime));
$$;
create function pg_temp.affected(statement text) returns int language plpgsql as $$
declare n int;
begin
  execute statement;
  get diagnostics n = row_count;
  return n;
end;
$$;
grant execute on function pg_temp.act_as(uuid), pg_temp.upload(text, bigint, text), pg_temp.affected(text) to authenticated, service_role;

-- Alice uploads four files (the app declares them all as JPEG photos).
set local role authenticated;
select pg_temp.act_as('11111111-1111-4111-8111-111111111111');
select pg_temp.upload('aaaaaaaa-0000-4000-8000-000000000001/1a000000-0000-4000-8000-000000000001', 5000, 'image/jpeg');
select pg_temp.upload('aaaaaaaa-0000-4000-8000-000000000001/1a000000-0000-4000-8000-000000000002', 800, 'image/jpeg');
select pg_temp.upload('aaaaaaaa-0000-4000-8000-000000000001/1a000000-0000-4000-8000-000000000003', 900, 'image/jpeg');
select pg_temp.upload('aaaaaaaa-0000-4000-8000-000000000001/1a000000-0000-4000-8000-000000000004', 900, 'image/jpeg');

-- ------------------------------------------------------------ who can see and record checks
select throws_ok($$ select * from private.upload_checks $$, '42501', null, 'signed-in users cannot read the check records');
select throws_ok($$ insert into private.upload_checks (storage_key, business_id, uploaded_by, sha256, mime_type, category, size_bytes)
  values ('aaaaaaaa-0000-4000-8000-000000000001/1a000000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000001',
          '11111111-1111-4111-8111-111111111111', repeat('c', 64), 'image/jpeg', 'image', 5000) $$,
  '42501', null, 'signed-in users cannot write a check themselves');
select throws_ok($$ select public.record_upload_check('aaaaaaaa-0000-4000-8000-000000000001/1a000000-0000-4000-8000-000000000001',
  '11111111-1111-4111-8111-111111111111', repeat('c', 64), 'image/jpeg', 'image', 5000) $$,
  '42501', null, 'signed-in users cannot call the check function');
select throws_ok($$ select public.upload_status('aaaaaaaa-0000-4000-8000-000000000001/1a000000-0000-4000-8000-000000000001') $$,
  '42501', null, 'signed-in users cannot call the upload status function');
reset role;
set local role anon;
select throws_ok($$ select public.record_upload_check('x', '11111111-1111-4111-8111-111111111111', repeat('c', 64), 'image/jpeg', 'image', 1) $$,
  '42501', null, 'signed-out users cannot call the check function');

-- ------------------------------------------------------------ no check, no document
reset role;
set local role authenticated;
select pg_temp.act_as('11111111-1111-4111-8111-111111111111');
select throws_ok($$ select public.register_document('aaaaaaaa-0000-4000-8000-000000000001', jsonb_build_object(
  'storageKey', 'aaaaaaaa-0000-4000-8000-000000000001/1a000000-0000-4000-8000-000000000001', 'kind', 'receipt', 'sha256', repeat('c', 64))) $$,
  'PT409', 'This file has not been checked yet. Please upload it again.', 'an unchecked file cannot become a document, whatever the app says');

-- ------------------------------------------------------------ the intake function (service role)
reset role;
set local role service_role;
select is(public.upload_status('aaaaaaaa-0000-4000-8000-000000000001/1a000000-0000-4000-8000-000000000001'),
  '{"exists": true, "ownerId": "11111111-1111-4111-8111-111111111111", "businessId": "aaaaaaaa-0000-4000-8000-000000000001", "registered": false}'::jsonb,
  'upload status: who uploaded it, which business, not yet a document');
select is(public.upload_status('aaaaaaaa-0000-4000-8000-000000000001/1a000000-0000-4000-8000-0000000000ff') ->> 'exists', 'false',
  'upload status of a missing file');
select throws_ok($$ select public.record_upload_check('not-a-key', '11111111-1111-4111-8111-111111111111', repeat('c', 64), 'image/jpeg', 'image', 1) $$,
  'PT400', null, 'a check needs a valid storage key');
select throws_ok($$ select public.record_upload_check('aaaaaaaa-0000-4000-8000-000000000001/1a000000-0000-4000-8000-0000000000ff',
  '11111111-1111-4111-8111-111111111111', repeat('c', 64), 'image/jpeg', 'image', 1) $$,
  'PT404', null, 'a check needs the file to exist');
select throws_ok($$ select public.record_upload_check('aaaaaaaa-0000-4000-8000-000000000001/1a000000-0000-4000-8000-000000000001',
  '22222222-2222-4222-8222-222222222222', repeat('c', 64), 'image/jpeg', 'image', 1) $$,
  'PT404', null, 'a check must name the person who uploaded the file');
select throws_ok($$ select public.record_upload_check('aaaaaaaa-0000-4000-8000-000000000001/1a000000-0000-4000-8000-000000000001',
  '11111111-1111-4111-8111-111111111111', repeat('c', 64), 'text/html', 'image', 1) $$,
  '23514', null, 'a check cannot record a type LECOVA does not accept');
-- File 1: really a PDF (the app said JPEG). File 2: a CSV. File 3: a PNG photo. File 4: a PDF.
select lives_ok($$ select public.record_upload_check('aaaaaaaa-0000-4000-8000-000000000001/1a000000-0000-4000-8000-000000000001',
  '11111111-1111-4111-8111-111111111111', repeat('c1', 32), 'application/pdf', 'pdf', 4321) $$, 'the intake function records a passed check');
select lives_ok($$ select public.record_upload_check('aaaaaaaa-0000-4000-8000-000000000001/1a000000-0000-4000-8000-000000000002',
  '11111111-1111-4111-8111-111111111111', repeat('c2', 32), 'text/csv', 'csv', 800) $$, 'a CSV is checked');
select lives_ok($$ select public.record_upload_check('aaaaaaaa-0000-4000-8000-000000000001/1a000000-0000-4000-8000-000000000003',
  '11111111-1111-4111-8111-111111111111', repeat('c3', 32), 'image/png', 'image', 900) $$, 'a photo is checked');
select lives_ok($$ select public.record_upload_check('aaaaaaaa-0000-4000-8000-000000000001/1a000000-0000-4000-8000-000000000003',
  '11111111-1111-4111-8111-111111111111', repeat('c3', 32), 'image/png', 'image', 900) $$, 'checking the same file again is harmless');
select lives_ok($$ select public.record_upload_check('aaaaaaaa-0000-4000-8000-000000000001/1a000000-0000-4000-8000-000000000004',
  '11111111-1111-4111-8111-111111111111', repeat('c4', 32), 'application/pdf', 'pdf', 900) $$, 'a second PDF is checked');

-- ------------------------------------------------------------ registering checked files
reset role;
set local role authenticated;
select pg_temp.act_as('11111111-1111-4111-8111-111111111111');
select is((public.register_document('aaaaaaaa-0000-4000-8000-000000000001', jsonb_build_object(
  'storageKey', 'aaaaaaaa-0000-4000-8000-000000000001/1a000000-0000-4000-8000-000000000001', 'kind', 'receipt', 'sha256', repeat('0', 64))) ->> 'duplicate'),
  'false', 'a checked file can be recorded');
select is((select sha256 || ':' || mime_type || ':' || size_bytes from public.documents
           where storage_key = 'aaaaaaaa-0000-4000-8000-000000000001/1a000000-0000-4000-8000-000000000001'),
  repeat('c1', 32) || ':application/pdf:4321', 'the fingerprint, type and size come from the server check, not the app or the declared type');
select throws_ok($$ select public.register_document('aaaaaaaa-0000-4000-8000-000000000001', jsonb_build_object(
  'storageKey', 'aaaaaaaa-0000-4000-8000-000000000001/1a000000-0000-4000-8000-000000000002', 'kind', 'receipt')) $$,
  'PT415', null, 'a CSV cannot be recorded as a receipt');
select is((public.register_document('aaaaaaaa-0000-4000-8000-000000000001', jsonb_build_object(
  'storageKey', 'aaaaaaaa-0000-4000-8000-000000000001/1a000000-0000-4000-8000-000000000002', 'kind', 'bank_statement')) -> 'document' ->> 'kind'),
  'bank_statement', 'a CSV can be recorded as a bank statement');
select is((public.register_document('aaaaaaaa-0000-4000-8000-000000000001', jsonb_build_object(
  'storageKey', 'aaaaaaaa-0000-4000-8000-000000000001/1a000000-0000-4000-8000-000000000003', 'kind', 'receipt')) -> 'document' ->> 'mime_type'),
  'image/png', 'a photo can be recorded as a receipt');
select pg_temp.act_as('44444444-4444-4444-8444-444444444444');
select throws_ok($$ select public.register_document('aaaaaaaa-0000-4000-8000-000000000001', jsonb_build_object(
  'storageKey', 'aaaaaaaa-0000-4000-8000-000000000001/1a000000-0000-4000-8000-000000000004', 'kind', 'receipt')) $$,
  'PT403', null, 'a viewer cannot record a file, even a checked one');

-- ------------------------------------------------------------ saving what the device read
select pg_temp.act_as('11111111-1111-4111-8111-111111111111');
select throws_ok($$ update public.documents set extraction = '{"method":"ocr"}' where storage_key like '%1a000000-0000-4000-8000-000000000001' $$,
  '42501', null, 'the extraction cannot be written directly');
select is(pg_temp.affected($$ update public.documents set filename = 'renamed.pdf' where storage_key like '%1a000000-0000-4000-8000-000000000001' $$), 1,
  'other document details can still be edited directly');
select throws_ok($$ select public.save_document_extraction((select id from public.documents where storage_key like '%1a000000-0000-4000-8000-000000000001'), null, null) $$,
  'PT400', null, 'either values or an error must be sent');
select throws_ok($$ select public.save_document_extraction((select id from public.documents where storage_key like '%1a000000-0000-4000-8000-000000000001'), '{"method":"ocr","warnings":[]}', 'and an error') $$,
  'PT400', null, 'not both values and an error');
select throws_ok($$ select public.save_document_extraction((select id from public.documents where storage_key like '%1a000000-0000-4000-8000-000000000001'), '{"method":"magic","warnings":[]}') $$,
  'PT400', null, 'the reading method must be one LECOVA uses');
select throws_ok($$ select public.save_document_extraction((select id from public.documents where storage_key like '%1a000000-0000-4000-8000-000000000001'), '{"method":"ocr","warnings":[],"gross":"12.50"}') $$,
  'PT400', null, 'amounts must be numbers');
select throws_ok($$ select public.save_document_extraction((select id from public.documents where storage_key like '%1a000000-0000-4000-8000-000000000001'), '{"method":"ocr","warnings":[],"date":"01/08/2025"}') $$,
  'PT400', null, 'dates must be YYYY-MM-DD');
select throws_ok($$ select public.save_document_extraction((select id from public.documents where storage_key like '%1a000000-0000-4000-8000-000000000001'),
  jsonb_build_object('method', 'ocr', 'warnings', '[]'::jsonb, 'text', repeat('x', 300000))) $$,
  'PT400', null, 'very large results are refused');
select is((public.save_document_extraction((select id from public.documents where storage_key like '%1a000000-0000-4000-8000-000000000001'),
  '{"method":"pdf_text","confidence":0.95,"supplier":"Dummy Fuel Ltd","date":"2025-08-01","gross":42.5,"vat":7.08,"net":35.42,"warnings":[],"lineItems":[]}')).status,
  'needs_review', 'a valid result is saved for the user to review');
select is((select extraction ->> 'supplier' from public.documents where storage_key like '%1a000000-0000-4000-8000-000000000001'), 'Dummy Fuel Ltd', 'the values are stored');
select is((public.save_document_extraction((select id from public.documents where storage_key like '%1a000000-0000-4000-8000-000000000003'),
  null, 'The image was too blurry to read.')).status, 'failed', 'a reading failure is recorded with its message');
select is((select count(*)::int from public.audit_log where entity_id = (select id::text from public.documents where storage_key like '%1a000000-0000-4000-8000-000000000001')
           and details ->> 'via' = 'document.extracted'), 1, 'saving the result is in the audit trail');
select pg_temp.act_as('44444444-4444-4444-8444-444444444444');
select throws_ok($$ select public.save_document_extraction((select id from public.documents where storage_key like '%1a000000-0000-4000-8000-000000000003'), '{"method":"ocr","warnings":[]}') $$,
  'PT403', null, 'a viewer cannot save a result');
select pg_temp.act_as('22222222-2222-4222-8222-222222222222');
select throws_ok($$ select public.save_document_extraction('00000000-0000-4000-8000-000000000000', '{"method":"ocr","warnings":[]}') $$,
  'PT404', null, 'an unknown document is not found');
reset role;
select is((select count(*)::int from public.documents d where d.business_id = 'aaaaaaaa-0000-4000-8000-000000000001' and d.storage_key like '%1a000000%'), 3,
  'set-up check: Alice has three new documents');
set local role authenticated;
select is((select count(*)::int from public.documents where storage_key like '%1a000000%'), 0, 'Bob cannot see them');
select throws_ok($$ select public.save_document_extraction((select id from public.documents where storage_key like '%1a000000-0000-4000-8000-000000000003' limit 1), '{"method":"ocr","warnings":[]}') $$,
  'PT404', null, 'Bob cannot save a result on Alice''s document');

-- A confirmed document keeps its values.
select pg_temp.act_as('11111111-1111-4111-8111-111111111111');
select lives_ok($$ select public.confirm_document((select id from public.documents where storage_key like '%1a000000-0000-4000-8000-000000000001'),
  '{"date":"2025-08-01","description":"Dummy fuel","category":"Vehicle fuel and charging","amount":42.5}') $$, 'Alice confirms the document');
select throws_ok($$ select public.save_document_extraction((select id from public.documents where storage_key like '%1a000000-0000-4000-8000-000000000001'), '{"method":"ocr","warnings":[]}') $$,
  'PT409', null, 'a confirmed document cannot be overwritten by a new reading');

select * from finish();
rollback;
