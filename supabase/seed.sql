-- LECOVA local seed: DUMMY DATA ONLY. Loaded by `supabase db reset` on the
-- local development stack. Never run against a hosted project with real users.
--
-- Two dummy users, each with their own business, so later stages can test
-- that one business can never see the other's records. Passwords are local
-- test values and are not used anywhere else. The empty token columns must be
-- '' rather than NULL, or Supabase Auth cannot read the account.

-- Invites first, so the sign-up rules see them and mark them accepted.
insert into public.beta_invites (email, note) values
  ('alice.rider@lecova.test', 'dummy'), ('bob.trader@lecova.test', 'dummy');

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change, email_change_token_current, reauthentication_token)
values
  ('00000000-0000-0000-0000-000000000000', '11111111-1111-4111-8111-111111111111', 'authenticated', 'authenticated',
   'alice.rider@lecova.test', extensions.crypt('Dummy-Passw0rd!', extensions.gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}', '{"full_name":"Alice Rider (dummy)"}', now(), now(), '', '', '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', '22222222-2222-4222-8222-222222222222', 'authenticated', 'authenticated',
   'bob.trader@lecova.test', extensions.crypt('Dummy-Passw0rd!', extensions.gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}', '{"full_name":"Bob Trader (dummy)"}', now(), now(), '', '', '', '', '', '');

insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
select gen_random_uuid(), u.id, u.id::text, jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true), 'email', now(), now(), now()
from auth.users u where u.email like '%@lecova.test';

insert into public.businesses (id, owner_id, name, type, activities, is_demo) values
  ('aaaaaaaa-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'Alice Deliveries (dummy)', 'sole_trader', '["delivery_rider"]', true),
  ('bbbbbbbb-0000-4000-8000-000000000002', '22222222-2222-4222-8222-222222222222', 'Bob Trades Ltd (dummy)', 'limited_company', '["tradesperson"]', true);

insert into public.business_members (business_id, profile_id, role) values
  ('aaaaaaaa-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'owner'),
  ('bbbbbbbb-0000-4000-8000-000000000002', '22222222-2222-4222-8222-222222222222', 'owner');

insert into public.vehicles (id, business_id, name, type, claim_method) values
  ('aaaaaaaa-0000-4000-8000-0000000000e1', 'aaaaaaaa-0000-4000-8000-000000000001', 'Dummy e-bike', 'e_bicycle', 'actual_costs'),
  ('bbbbbbbb-0000-4000-8000-0000000000a1', 'bbbbbbbb-0000-4000-8000-000000000002', 'Dummy van', 'van', 'simplified_mileage');

insert into public.accounting_transactions (business_id, kind, date, description, amount, category, allowable, tax_year, client_ref) values
  ('aaaaaaaa-0000-4000-8000-000000000001', 'income', '2025-07-04', 'Dummy weekly payout', 412.50, 'Sales', false, '2025-26', 'seed-alice-0001'),
  ('aaaaaaaa-0000-4000-8000-000000000001', 'expense', '2025-07-05', 'Dummy phone mount', 19.99, 'Equipment', true, '2025-26', 'seed-alice-0002'),
  ('bbbbbbbb-0000-4000-8000-000000000002', 'income', '2025-08-01', 'Dummy kitchen fitting', 1250.00, 'Sales', false, '2025-26', 'seed-bob-00001'),
  ('bbbbbbbb-0000-4000-8000-000000000002', 'expense', '2025-08-02', 'Dummy fuel', 42.50, 'Travel', true, '2025-26', 'seed-bob-00002');

insert into public.mileage_logs (business_id, date, purpose, miles, amount_claimed, tax_year, vehicle_id) values
  ('bbbbbbbb-0000-4000-8000-000000000002', '2025-08-02', 'Dummy site visit', 100, 45.00, '2025-26', 'bbbbbbbb-0000-4000-8000-0000000000a1');

