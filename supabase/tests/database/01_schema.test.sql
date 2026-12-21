-- LECOVA stage 1 schema tests (pgTAP). Run with: supabase test db
-- Everything runs in one transaction and is rolled back. Dummy data only.
begin;
create extension if not exists pgtap with schema extensions;
select plan(39);

-- ------------------------------------------------------------ tables exist
select tables_are('public', array[
  'profiles', 'businesses', 'business_members', 'beta_invites', 'clients', 'invoices',
  'vehicles', 'documents', 'accounting_transactions', 'mileage_logs', 'import_batches',
  'import_rows', 'platform_earnings', 'recurring_rules', 'audit_log', 'vat_returns',
  'payroll_employees', 'payroll_runs', 'payslips', 'self_assessment_summaries', 'categories'
], 'all 21 LECOVA tables exist and no others');

select hasnt_column('public', 'profiles', 'firebase_uid', 'no Firebase link column');
select col_is_pk('public', 'profiles', 'id', 'profile id is the primary key');
select fk_ok('public', 'profiles', 'id', 'auth', 'users', 'id', 'profile id references the Supabase Auth user');

-- ------------------------------------------------------------ RLS on everywhere, no policies yet
select is(
  (select count(*)::int from pg_tables where schemaname = 'public' and not rowsecurity),
  0, 'Row Level Security is enabled on every public table');
select is(
  (select count(*)::int from pg_policies where schemaname = 'public'),
  0, 'no access policies exist yet (stage 2 adds them), so access is denied by default');

-- ------------------------------------------------------------ dummy seed loaded
select is((select count(*)::int from public.profiles where email like '%@lecova.test'), 2, 'seed: two dummy profiles created by the auth trigger');
select is((select full_name from public.profiles where id = '11111111-1111-4111-8111-111111111111'), 'Alice Rider (dummy)', 'profile takes the display name from sign-up metadata');
select is((select count(*)::int from public.accounting_transactions), 4, 'seed: four dummy transactions');

-- ------------------------------------------------------------ profile trigger
insert into auth.users (instance_id, id, aud, role, email, raw_user_meta_data, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000', '33333333-3333-4333-8333-333333333333', 'authenticated', 'authenticated', 'New.Person@Lecova.Test', '{}', now(), now());
select is((select email from public.profiles where id = '33333333-3333-4333-8333-333333333333'), 'new.person@lecova.test', 'new auth user gets a profile with a lower-case email');
select is((select full_name from public.profiles where id = '33333333-3333-4333-8333-333333333333'), 'New.Person', 'profile name falls back to the email name');
update auth.users set email = 'changed@lecova.test' where id = '33333333-3333-4333-8333-333333333333';
select is((select email from public.profiles where id = '33333333-3333-4333-8333-333333333333'), 'changed@lecova.test', 'email change is copied to the profile');
select ok(not has_function_privilege('anon', 'public.handle_auth_user_created()', 'execute'), 'signed-out users cannot call the profile function');
select ok(not has_function_privilege('authenticated', 'public.handle_auth_user_created()', 'execute'), 'signed-in users cannot call the profile function');

-- ------------------------------------------------------------ allowed values are enforced
select throws_ok($$ insert into public.accounting_transactions (business_id, kind, date, description, amount, category, tax_year)
  values ('aaaaaaaa-0000-4000-8000-000000000001', 'gift', '2025-07-01', 'x', 1, 'Other', '2025-26') $$, '23514', null, 'transaction kind must be income or expense');
select throws_ok($$ insert into public.accounting_transactions (business_id, kind, date, description, amount, category, tax_year)
  values ('aaaaaaaa-0000-4000-8000-000000000001', 'expense', '2025-07-01', 'x', 0, 'Other', '2025-26') $$, '23514', null, 'transaction amount must be above zero');
select throws_ok($$ insert into public.accounting_transactions (business_id, kind, date, description, amount, category, tax_year, vat_amount)
  values ('aaaaaaaa-0000-4000-8000-000000000001', 'expense', '2025-07-01', 'x', 10, 'Other', '2025-26', 11) $$, '23514', null, 'VAT cannot exceed the gross amount');
select throws_ok($$ insert into public.accounting_transactions (business_id, kind, date, description, amount, category, tax_year)
  values ('aaaaaaaa-0000-4000-8000-000000000001', 'expense', '2025-07-01', 'x', 10, 'Other', '2025/26') $$, '23514', null, 'tax year must look like 2025-26');
select throws_ok($$ insert into public.accounting_transactions (business_id, kind, date, description, amount, category, tax_year, payment_method)
  values ('aaaaaaaa-0000-4000-8000-000000000001', 'expense', '2025-07-01', 'x', 10, 'Other', '2025-26', 'bitcoin') $$, '23514', null, 'payment method must be a known one');
select throws_ok($$ insert into public.accounting_transactions (business_id, kind, date, description, amount, category, tax_year, client_ref)
  values ('aaaaaaaa-0000-4000-8000-000000000001', 'expense', '2025-07-01', 'Retry', 10, 'Other', '2025-26', 'seed-alice-0001') $$, '23505', null, 'the same client reference cannot be saved twice (retry-safe saves)');
select throws_ok($$ insert into public.invoices (business_id, invoice_number, issue_date, due_date, status)
  values ('aaaaaaaa-0000-4000-8000-000000000001', 'INV-9', '2025-07-01', '2025-07-31', 'overdue') $$, '23514', null, 'overdue is never stored as an invoice status');
select lives_ok($$ insert into public.invoices (business_id, invoice_number, issue_date, due_date)
  values ('aaaaaaaa-0000-4000-8000-000000000001', 'INV-0001', '2025-07-01', '2025-07-31') $$, 'a valid draft invoice can be stored');
select throws_ok($$ insert into public.invoices (business_id, invoice_number, issue_date, due_date)
  values ('aaaaaaaa-0000-4000-8000-000000000001', 'INV-0001', '2025-07-02', '2025-08-01') $$, '23505', null, 'invoice numbers are unique within a business');
select lives_ok($$ insert into public.invoices (business_id, invoice_number, issue_date, due_date)
  values ('bbbbbbbb-0000-4000-8000-000000000002', 'INV-0001', '2025-07-02', '2025-08-01') $$, 'another business may use the same invoice number');
select throws_ok($$ insert into public.vehicles (business_id, name, type) values ('aaaaaaaa-0000-4000-8000-000000000001', 'Tractor', 'tractor') $$, '23514', null, 'vehicle type must be one of the eight supported types');
select throws_ok($$ insert into public.business_members (business_id, profile_id, role) values ('aaaaaaaa-0000-4000-8000-000000000001', '33333333-3333-4333-8333-333333333333', 'admin') $$, '23514', null, 'member role must be owner, editor or viewer');
select throws_ok($$ insert into public.beta_invites (email) values ('Someone@Lecova.Test') $$, '23514', null, 'invite emails must be stored lower-case');
select throws_ok($$ insert into public.platform_earnings (business_id, platform, period_start, period_end, tax_year)
  values ('aaaaaaaa-0000-4000-8000-000000000001', 'uber_eats', '2025-07-07', '2025-07-01', '2025-26') $$, '23514', null, 'a platform statement cannot end before it starts');
select lives_ok($$ insert into public.platform_earnings (business_id, platform, period_start, period_end, tax_year, adjustments)
  values ('aaaaaaaa-0000-4000-8000-000000000001', 'deliveroo', '2025-07-01', '2025-07-07', '2025-26', -3.50) $$, 'platform adjustments may be negative');
select throws_ok($$ insert into public.mileage_logs (business_id, date, purpose, miles, amount_claimed, tax_year)
  values ('aaaaaaaa-0000-4000-8000-000000000001', '2025-07-01', 'x', 0, 0, '2025-26') $$, '23514', null, 'a journey must have miles above zero');
select throws_ok($$ insert into public.documents (business_id, filename, mime_type, size_bytes, sha256, storage_key, status)
  values ('aaaaaaaa-0000-4000-8000-000000000001', 'r.jpg', 'image/jpeg', 10, repeat('a', 64), 'k1', 'lost') $$, '23514', null, 'document status must be a known one');

-- ------------------------------------------------------------ records cannot point at another business
select throws_ok($$ insert into public.accounting_transactions (business_id, kind, date, description, amount, category, tax_year, vehicle_id)
  values ('aaaaaaaa-0000-4000-8000-000000000001', 'expense', '2025-07-01', 'x', 10, 'Travel', '2025-26', 'bbbbbbbb-0000-4000-8000-0000000000a1') $$,
  '23503', null, 'Alice''s transaction cannot use Bob''s vehicle');
select throws_ok($$ insert into public.mileage_logs (business_id, date, purpose, miles, amount_claimed, tax_year, vehicle_id)
  values ('aaaaaaaa-0000-4000-8000-000000000001', '2025-07-01', 'x', 5, 0, '2025-26', 'bbbbbbbb-0000-4000-8000-0000000000a1') $$,
  '23503', null, 'Alice''s journey cannot use Bob''s vehicle');
select lives_ok($$ insert into public.mileage_logs (business_id, date, purpose, miles, amount_claimed, tax_year, vehicle_id)
  values ('aaaaaaaa-0000-4000-8000-000000000001', '2025-07-01', 'Deliveries', 5, 0, '2025-26', 'aaaaaaaa-0000-4000-8000-0000000000e1') $$,
  'Alice''s journey can use her own vehicle');

-- ------------------------------------------------------------ nothing is deleted by accident
select throws_ok($$ delete from public.businesses where id = 'aaaaaaaa-0000-4000-8000-000000000001' $$, '23503', null, 'a business with records cannot be deleted (no cascading deletes)');
select throws_ok($$ delete from auth.users where id = '11111111-1111-4111-8111-111111111111' $$, '23503', null, 'deleting a sign-in account cannot silently delete its profile and records');

-- ------------------------------------------------------------ the public API sees nothing yet
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}', true);
select is((select count(*)::int from public.accounting_transactions), 0, 'signed-in user sees no transactions until stage 2 policies exist');
select is((select count(*)::int from public.businesses), 0, 'signed-in user sees no businesses until stage 2 policies exist');
reset role;
set local role anon;
select is((select count(*)::int from public.profiles), 0, 'signed-out user sees no profiles');
reset role;

select * from finish();
rollback;
