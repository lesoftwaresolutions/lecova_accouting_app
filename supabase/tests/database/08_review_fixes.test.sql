-- PR #1 review fixes (pgTAP). Run with: supabase test db
-- Dummy people from the seed: Alice (owner of Alice Deliveries) and Bob.
-- Everything is rolled back at the end.
begin;
create extension if not exists pgtap with schema extensions;
select plan(16);

-- ------------------------------------------------------------ set-up (as the database owner)
insert into public.documents (id, business_id, uploaded_by, kind, filename, mime_type, size_bytes, sha256, storage_key, status) values
  ('0d000000-0000-4000-8000-0000000000a1', 'aaaaaaaa-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'bank_statement',
   'statement.csv', 'text/csv', 10, repeat('a', 64), 'aaaaaaaa-0000-4000-8000-000000000001/0d000000-0000-4000-8000-0000000000a1', 'needs_review'),
  ('0d000000-0000-4000-8000-0000000000a2', 'aaaaaaaa-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'receipt',
   'receipt.jpg', 'image/jpeg', 10, repeat('b', 64), 'aaaaaaaa-0000-4000-8000-000000000001/0d000000-0000-4000-8000-0000000000a2', 'needs_review'),
  ('0d000000-0000-4000-8000-0000000000a3', 'aaaaaaaa-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'receipt',
   'other.jpg', 'image/jpeg', 10, repeat('c', 64), 'aaaaaaaa-0000-4000-8000-000000000001/0d000000-0000-4000-8000-0000000000a3', 'needs_review');
insert into public.self_assessment_summaries (profile_id, tax_year, total_turnover, total_allowable_expenses, net_profit)
  values ('11111111-1111-4111-8111-111111111111', '2025-26', 100, 10, 90);

create function pg_temp.act_as(person uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', person, 'role', 'authenticated')::text, true);
$$;
grant execute on function pg_temp.act_as(uuid) to authenticated;

set local role authenticated;
select pg_temp.act_as('11111111-1111-4111-8111-111111111111');

-- ------------------------------------------------------------ document status and kind
select throws_ok($$ update public.documents set kind = 'receipt' where id = '0d000000-0000-4000-8000-0000000000a1' $$,
  '42501', null, 'a checked bank statement cannot be relabelled as a receipt');
select throws_ok($$ update public.documents set status = 'confirmed' where id = '0d000000-0000-4000-8000-0000000000a2' $$,
  'PT409', null, 'a document cannot be marked confirmed without a record that uses it');
select throws_ok($$ update public.documents set status = 'confirmed', transaction_id = (select id from public.accounting_transactions limit 1)
  where id = '0d000000-0000-4000-8000-0000000000a2' $$,
  'PT409', null, '... nor by pointing it at a record that does not use it');
select throws_ok($$ update public.documents set status = 'uploaded' where id = '0d000000-0000-4000-8000-0000000000a2' $$,
  'PT409', null, 'other status changes are refused through the API');
select lives_ok($$ update public.documents set filename = 'renamed.jpg' where id = '0d000000-0000-4000-8000-0000000000a2' $$,
  'other details of a document can still be changed');
select lives_ok($$ update public.documents set status = 'discarded' where id = '0d000000-0000-4000-8000-0000000000a3' $$,
  'a document that is not confirmed can still be discarded (the apps'' Discard)');

select lives_ok($$ select public.confirm_document('0d000000-0000-4000-8000-0000000000a2',
  '{"date":"2025-09-02","description":"Fuel","amount":12.5,"category":"Fuel"}') $$,
  'confirming a document through confirm_document still works');
select is((select status from public.documents where id = '0d000000-0000-4000-8000-0000000000a2'), 'confirmed', '... and the document is confirmed');
select throws_ok($$ update public.documents set status = 'discarded' where id = '0d000000-0000-4000-8000-0000000000a2' $$,
  'PT409', null, 'a confirmed document still cannot be discarded');

select lives_ok($$ update public.documents set status = 'needs_review' where id = '0d000000-0000-4000-8000-0000000000a1' $$,
  'setting the status a document already has is harmless');
select lives_ok($$ select public.attach_document('0d000000-0000-4000-8000-0000000000a1',
  (select id from public.accounting_transactions where document_id is null and deleted_at is null limit 1)) $$,
  'attaching a document to an existing record still works');

-- ------------------------------------------------------------ revoked invite: own profile and Self Assessment
select is((select count(*)::int from public.self_assessment_summaries), 1, 'Alice sees her Self Assessment summary while invited');
reset role;
update public.beta_invites set revoked = true where email = 'alice.rider@lecova.test';
set local role authenticated;
select is((select count(*)::int from public.self_assessment_summaries), 0, 'once her invite is revoked she cannot read it');
select throws_ok($$ insert into public.self_assessment_summaries (profile_id, tax_year, total_turnover, total_allowable_expenses, net_profit)
  values ('11111111-1111-4111-8111-111111111111', '2024-25', 1, 0, 1) $$, '42501', null, '... or add one');
update public.profiles set full_name = 'Changed' where id = '11111111-1111-4111-8111-111111111111';
reset role;
select isnt((select full_name from public.profiles where id = '11111111-1111-4111-8111-111111111111'), 'Changed', '... or change her profile');
set local role authenticated;
select is((select count(*)::int from public.profiles where id = '11111111-1111-4111-8111-111111111111'), 1,
  '... but she can still read her own profile, so the app can explain what happened');

select * from finish();
rollback;
