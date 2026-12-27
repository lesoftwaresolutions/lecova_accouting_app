-- LECOVA stage 2 access-rule tests (pgTAP). Run with: supabase test db
-- Dummy people (all rolled back at the end):
--   Alice  owner of business A   (seed)      Bob  owner of business B (seed)
--   Dave   editor of business A               Carol viewer of business A
--   Eve    signed in, member of nothing       plus signed-out (anon) access
begin;
create extension if not exists pgtap with schema extensions;
select plan(50);

-- ------------------------------------------------------------ set-up (as the database owner)
insert into public.beta_invites (email, note) values
  ('carol.viewer@lecova.test', 'dummy'), ('dave.editor@lecova.test', 'dummy'), ('eve.nobody@lecova.test', 'dummy')
  on conflict do nothing;
insert into auth.users (instance_id, id, aud, role, email, raw_user_meta_data, created_at, updated_at, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000000000', '44444444-4444-4444-8444-444444444444', 'authenticated', 'authenticated', 'carol.viewer@lecova.test', '{}', now(), now(), now()),
  ('00000000-0000-0000-0000-000000000000', '55555555-5555-4555-8555-555555555555', 'authenticated', 'authenticated', 'dave.editor@lecova.test', '{}', now(), now(), now()),
  ('00000000-0000-0000-0000-000000000000', '66666666-6666-4666-8666-666666666666', 'authenticated', 'authenticated', 'eve.nobody@lecova.test', '{}', now(), now(), now());
insert into public.business_members (business_id, profile_id, role) values
  ('aaaaaaaa-0000-4000-8000-000000000001', '44444444-4444-4444-8444-444444444444', 'viewer'),
  ('aaaaaaaa-0000-4000-8000-000000000001', '55555555-5555-4555-8555-555555555555', 'editor');
insert into public.audit_log (business_id, profile_id, action, entity) values
  ('aaaaaaaa-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'test.event', 'business');

-- A document already recorded for Alice's business (uploads are tested in 04_storage).
insert into public.documents (business_id, filename, mime_type, size_bytes, sha256, storage_key)
  values ('aaaaaaaa-0000-4000-8000-000000000001', 'receipt.jpg', 'image/jpeg', 1000, repeat('b', 64), 'aaaaaaaa-0000-4000-8000-000000000001/receipt-1');

-- Runs a statement as the current user and returns how many rows it changed.
create function pg_temp.affected(statement text) returns int language plpgsql as $$
declare n int;
begin
  execute statement;
  get diagnostics n = row_count;
  return n;
end;
$$;
-- Switches the signed-in user for the statements that follow.
create function pg_temp.act_as(person uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', person, 'role', 'authenticated')::text, true);
$$;
grant execute on function pg_temp.affected(text) to authenticated, anon;
grant execute on function pg_temp.act_as(uuid) to authenticated, anon;

select ok(not has_function_privilege('anon', 'private.is_member(uuid)', 'execute'), 'signed-out users cannot use the membership check');
select ok(not has_function_privilege('authenticated', 'public.set_updated_at()', 'execute'), 'internal trigger functions cannot be called through the API');

set local role authenticated;

-- ------------------------------------------------------------ Alice, owner of A
select pg_temp.act_as('11111111-1111-4111-8111-111111111111');
select is((select count(*)::int from public.accounting_transactions), 2, 'Alice sees only her business''s 2 transactions');
select is((select count(*)::int from public.businesses), 1, 'Alice sees only her own business');
select is((select count(*)::int from public.accounting_transactions where business_id = 'bbbbbbbb-0000-4000-8000-000000000002'), 0, 'Alice cannot see Bob''s transactions even by asking for them');
select is((select count(*)::int from public.vehicles), 1, 'Alice sees only her own vehicle');
select lives_ok($$ insert into public.accounting_transactions (business_id, kind, date, description, amount, category)
  values ('aaaaaaaa-0000-4000-8000-000000000001', 'expense', '2025-07-10', 'Dummy bike lock', 25, 'Equipment') $$, 'Alice can add a transaction to her business');
select throws_ok($$ insert into public.accounting_transactions (business_id, kind, date, description, amount, category)
  values ('bbbbbbbb-0000-4000-8000-000000000002', 'expense', '2025-07-10', 'Sneaky', 1, 'Other') $$, '42501', null, 'Alice cannot add a transaction to Bob''s business');
select is(pg_temp.affected($$ update public.accounting_transactions set description = 'changed' where business_id = 'bbbbbbbb-0000-4000-8000-000000000002' $$), 0, 'Alice cannot change Bob''s transactions');
select throws_ok($$ update public.accounting_transactions set business_id = 'bbbbbbbb-0000-4000-8000-000000000002' where client_ref = 'seed-alice-0001' $$, '42501', null, 'a transaction cannot be moved to another business');
select throws_ok($$ delete from public.accounting_transactions where client_ref = 'seed-alice-0002' $$, '42501', null, 'financial records cannot be deleted directly');
select is(pg_temp.affected($$ update public.accounting_transactions set deleted_at = now() where client_ref = 'seed-alice-0002' $$), 1, 'Alice can soft-delete her own transaction');
select throws_ok($$ insert into public.accounting_transactions (business_id, kind, date, description, amount, category, created_by)
  values ('aaaaaaaa-0000-4000-8000-000000000001', 'expense', '2025-07-10', 'Blame Bob', 5, 'Other', '22222222-2222-4222-8222-222222222222') $$, '42501', null, 'a record cannot be attributed to someone else');
select is(pg_temp.affected($$ update public.businesses set name = 'Alice Deliveries (renamed dummy)' where id = 'aaaaaaaa-0000-4000-8000-000000000001' $$), 1, 'the owner can change business settings');
select throws_ok($$ update public.businesses set next_invoice_number = 1 where id = 'aaaaaaaa-0000-4000-8000-000000000001' $$, '42501', null, 'the invoice counter cannot be edited directly');
select throws_ok($$ insert into public.invoices (business_id, invoice_number, issue_date, due_date)
  values ('aaaaaaaa-0000-4000-8000-000000000001', 'INV-X', '2025-07-01', '2025-07-31') $$, '42501', null, 'invoices cannot be created directly (stage 3 adds the numbering function)');
select throws_ok($$ insert into public.businesses (name) values ('Shadow business') $$, '42501', null, 'businesses cannot be created directly (stage 3 adds the set-up function)');
select throws_ok($$ insert into public.business_members (business_id, profile_id, role)
  values ('bbbbbbbb-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111', 'owner') $$, '42501', null, 'Alice cannot make herself a member of Bob''s business');
select throws_ok($$ select * from public.beta_invites $$, '42501', null, 'the invite list is not readable through the API');
select throws_ok($$ insert into public.audit_log (business_id, action, entity) values ('aaaaaaaa-0000-4000-8000-000000000001', 'fake', 'x') $$, '42501', null, 'nobody can write to the audit trail directly');
select ok((select count(*) from public.audit_log where action = 'transaction.create' and profile_id = '11111111-1111-4111-8111-111111111111') >= 1, 'the owner can read her business''s audit trail, including her own changes');
select is((select count(*)::int from public.profiles), 3, 'Alice sees her own profile and the 2 people in her business, not Bob');
select is(pg_temp.affected($$ update public.profiles set full_name = 'Alice R. (dummy)' where id = '11111111-1111-4111-8111-111111111111' $$), 1, 'Alice can change her own name');
select throws_ok($$ update public.profiles set email = 'stolen@example.com' where id = '11111111-1111-4111-8111-111111111111' $$, '42501', null, 'the profile email can only change through Supabase Auth');
select is(pg_temp.affected($$ update public.profiles set full_name = 'hacked' where id = '22222222-2222-4222-8222-222222222222' $$), 0, 'Alice cannot change Bob''s profile');
select lives_ok($$ select * from public.categories $$, 'signed-in users can read the shared categories');
select throws_ok($$ insert into public.categories (name) values ('Made up') $$, '42501', null, 'shared categories cannot be changed');
select lives_ok($$ insert into public.self_assessment_summaries (profile_id, tax_year) values ('11111111-1111-4111-8111-111111111111', '2025-26') $$, 'Alice can save her own Self Assessment summary');
select throws_ok($$ insert into public.self_assessment_summaries (profile_id, tax_year) values ('22222222-2222-4222-8222-222222222222', '2025-26') $$, '42501', null, 'Alice cannot save a summary for Bob');
select throws_ok($$ insert into public.documents (business_id, filename, mime_type, size_bytes, sha256, storage_key)
  values ('aaaaaaaa-0000-4000-8000-000000000001', 'made-up.jpg', 'image/jpeg', 1000, repeat('e', 64), 'aaaaaaaa-0000-4000-8000-000000000001/made-up') $$, '42501', null, 'document records can only be created by register_document (stage 4)');
select throws_ok($$ update public.documents set storage_key = 'bbbbbbbb-0000-4000-8000-000000000002/their-file' where filename = 'receipt.jpg' $$, '42501', null, 'a document cannot be re-pointed at another stored file');

-- ------------------------------------------------------------ Carol, viewer of A
select pg_temp.act_as('44444444-4444-4444-8444-444444444444');
select is((select count(*)::int from public.accounting_transactions), 3, 'the viewer sees her business''s transactions');
select throws_ok($$ insert into public.accounting_transactions (business_id, kind, date, description, amount, category)
  values ('aaaaaaaa-0000-4000-8000-000000000001', 'expense', '2025-07-11', 'Viewer write', 3, 'Other') $$, '42501', null, 'a viewer cannot add records');
select is(pg_temp.affected($$ update public.accounting_transactions set description = 'viewer edit' $$), 0, 'a viewer cannot change records');
select is(pg_temp.affected($$ update public.businesses set name = 'Viewer rename' $$), 0, 'a viewer cannot change business settings');
select is((select count(*)::int from public.audit_log), 0, 'a viewer cannot read the audit trail');

-- ------------------------------------------------------------ Dave, editor of A
select pg_temp.act_as('55555555-5555-4555-8555-555555555555');
select lives_ok($$ insert into public.vehicles (business_id, name, type) values ('aaaaaaaa-0000-4000-8000-000000000001', 'Dummy scooter', 'scooter') $$, 'an editor can add a vehicle');
select is(pg_temp.affected($$ update public.accounting_transactions set category = 'Sales' where client_ref = 'seed-alice-0001' $$), 1, 'an editor can change a record');
select is(pg_temp.affected($$ update public.businesses set name = 'Editor rename' $$), 0, 'an editor cannot change business settings');
select is((select count(*)::int from public.businesses where id = 'bbbbbbbb-0000-4000-8000-000000000002'), 0, 'an editor of A cannot see business B');

-- ------------------------------------------------------------ Bob, owner of B
select pg_temp.act_as('22222222-2222-4222-8222-222222222222');
select is((select count(*)::int from public.accounting_transactions), 2, 'Bob sees only his 2 transactions, none of Alice''s');
select is((select count(*)::int from public.vehicles), 1, 'Bob sees only his own vehicle');
select is((select count(*)::int from public.profiles), 1, 'Bob sees only his own profile');
select is((select count(*)::int from public.documents), 0, 'Bob cannot see Alice''s documents');

-- ------------------------------------------------------------ Eve, signed in but in no business
select pg_temp.act_as('66666666-6666-4666-8666-666666666666');
select is((select count(*)::int from public.businesses), 0, 'a user with no business sees no businesses');
select is((select count(*)::int from public.accounting_transactions), 0, 'a user with no business sees no transactions');

-- ------------------------------------------------------------ signed out
reset role;
set local role anon;
select throws_ok($$ select * from public.accounting_transactions $$, '42501', null, 'signed-out users cannot read transactions');
select throws_ok($$ select * from public.businesses $$, '42501', null, 'signed-out users cannot read businesses');
select throws_ok($$ select * from public.categories $$, '42501', null, 'signed-out users cannot read anything at all');
reset role;

-- ------------------------------------------------------------ every table is covered
select is((select count(*)::int from pg_tables where schemaname = 'public' and not rowsecurity), 0, 'Row Level Security is still on for every table');

select * from finish();
rollback;
