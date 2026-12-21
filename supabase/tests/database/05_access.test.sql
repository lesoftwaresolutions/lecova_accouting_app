-- LECOVA stage 5 invite-only beta and administrator tests (pgTAP). Run with: supabase test db
-- Dummy people: Alice and Bob (seed, invited), Ada (administrator email, no
-- invite), Una (admin email not confirmed), Frank (invited, email not
-- confirmed). Everything is rolled back at the end.
begin;
create extension if not exists pgtap with schema extensions;
select plan(32);

-- ------------------------------------------------------------ set-up (as the database owner)
insert into private.admin_emails (email, note) values ('ada.admin@lecova.test', 'dummy'), ('una.unconfirmed@lecova.test', 'dummy');
insert into public.beta_invites (email, note) values ('frank.unconfirmed@lecova.test', 'dummy'), ('gone@lecova.test', 'dummy');
update public.beta_invites set revoked = true where email = 'gone@lecova.test';
insert into auth.users (instance_id, id, aud, role, email, raw_user_meta_data, created_at, updated_at, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000000000', '77777777-7777-4777-8777-777777777777', 'authenticated', 'authenticated', 'ada.admin@lecova.test', '{}', now(), now(), now()),
  ('00000000-0000-0000-0000-000000000000', '78787878-7878-4878-8878-787878787878', 'authenticated', 'authenticated', 'una.unconfirmed@lecova.test', '{}', now(), now(), null),
  ('00000000-0000-0000-0000-000000000000', '88888888-8888-4888-8888-888888888888', 'authenticated', 'authenticated', 'frank.unconfirmed@lecova.test', '{}', now(), now(), null);
-- Frank was added to Alice's business before confirming his email.
insert into public.business_members (business_id, profile_id, role) values
  ('aaaaaaaa-0000-4000-8000-000000000001', '88888888-8888-4888-8888-888888888888', 'viewer');
-- One stored file for Alice's business, recorded as a document.
insert into storage.objects (bucket_id, name, owner_id, metadata) values
  ('documents', 'aaaaaaaa-0000-4000-8000-000000000001/0a000000-0000-4000-8000-0000000000f1', '11111111-1111-4111-8111-111111111111', '{"size": 10, "mimetype": "image/jpeg"}');

create function pg_temp.act_as(person uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', person, 'role', 'authenticated')::text, true);
$$;
grant execute on function pg_temp.act_as(uuid) to authenticated, anon;

-- ------------------------------------------------------------ the sign-up hook (called by Supabase Auth)
select is(public.hook_before_user_created('{"user": {"email": " Alice.Rider@LECOVA.test "}}'), '{}'::jsonb, 'sign-up is allowed for an invited email, whatever its letter case');
select is(public.hook_before_user_created('{"user": {"email": "stranger@example.test"}}') -> 'error' ->> 'http_code', '403', 'sign-up is refused for an email without an invite');
select is(public.hook_before_user_created('{"user": {"email": "gone@lecova.test"}}') -> 'error' ->> 'http_code', '403', 'sign-up is refused when the invite was revoked');
select is(public.hook_before_user_created('{"user": {"phone": "+447700900000"}}') -> 'error' ->> 'http_code', '403', 'sign-up without an email is refused');
select is(public.hook_before_user_created('{"user": {"email": "ada.admin@lecova.test"}}'), '{}'::jsonb, 'an administrator email can sign up without an invite');
select is((select accepted_at is not null from public.beta_invites where email = 'alice.rider@lecova.test'), true, 'an invite is marked accepted when the account is created');
select ok(has_function_privilege('supabase_auth_admin', 'public.hook_before_user_created(jsonb)', 'execute'), 'Supabase Auth can run the sign-up check');

set local role authenticated;
select throws_ok($$ select public.hook_before_user_created('{"user": {"email": "x@example.test"}}') $$, '42501', null, 'signed-in users cannot call the sign-up check');
select throws_ok($$ select * from private.admin_emails $$, '42501', null, 'the administrator list cannot be read through the API');

-- ------------------------------------------------------------ access is re-checked on every request
select pg_temp.act_as('11111111-1111-4111-8111-111111111111');
select is(public.my_access(), '{"signedIn": true, "emailConfirmed": true, "hasAccess": true, "isAdmin": false}'::jsonb, 'Alice has access and is not an administrator');
reset role;
update public.beta_invites set revoked = true where email = 'alice.rider@lecova.test';
set local role authenticated;
select is((select count(*)::int from public.businesses), 0, 'once Alice''s invite is revoked she sees no businesses');
select is((select count(*)::int from public.accounting_transactions), 0, '... no records');
select is((select count(*)::int from storage.objects where bucket_id = 'documents'), 0, '... and no stored files');
select throws_ok($$ select public.create_transaction('aaaaaaaa-0000-4000-8000-000000000001', '{"kind":"expense","date":"2025-09-01","description":"x","amount":1,"category":"Travel"}') $$,
  'PT403', null, '... and cannot save anything');
select throws_ok($$ select public.create_business('{"name":"Workaround Ltd"}') $$, 'PT403', null, '... or create a new business');
select is(public.my_access() ->> 'hasAccess', 'false', 'the app can tell her why');
reset role;
update public.beta_invites set revoked = false where email = 'alice.rider@lecova.test';
set local role authenticated;
select is((select count(*)::int from public.accounting_transactions), 2, 'restoring the invite restores access; nothing was deleted');

select pg_temp.act_as('88888888-8888-4888-8888-888888888888');
select is((select count(*)::int from public.businesses), 0, 'an invited member who has not confirmed their email sees nothing yet');

-- ------------------------------------------------------------ administrators
select pg_temp.act_as('11111111-1111-4111-8111-111111111111');
select throws_ok($$ select * from public.admin_list_invites() $$, 'PT403', null, 'an ordinary user cannot see the invite list');
select throws_ok($$ select public.admin_invite('friend@example.test') $$, 'PT403', null, 'an ordinary user cannot invite people');
select pg_temp.act_as('78787878-7878-4878-8878-787878787878');
select throws_ok($$ select * from public.admin_list_invites() $$, 'PT403', null, 'an administrator email that is not confirmed has no administrator rights');
select pg_temp.act_as('77777777-7777-4777-8777-777777777777');
select is(public.my_access(), '{"signedIn": true, "emailConfirmed": true, "hasAccess": true, "isAdmin": true}'::jsonb, 'Ada is an administrator');
select is((select count(*)::int from public.admin_list_invites()), 4, 'an administrator sees every invite (Alice, Bob, Frank and the revoked one)');
select is((select email || ':' || revoked from public.admin_invite('  New.Person@Example.TEST ', 'dummy')), 'new.person@example.test:false', 'an administrator can invite an email (stored in lower case)');
select is((select revoked from public.admin_invite('gone@lecova.test')), false, 'inviting a revoked email again restores the invite');
select is((select revoked from public.admin_revoke_invite((select id from public.admin_list_invites() where email = 'new.person@example.test'))), true, 'an administrator can revoke an invite');
select throws_ok($$ select public.admin_invite('not-an-email') $$, 'PT400', null, 'invalid email addresses are refused');
select throws_ok($$ select public.admin_revoke_invite('00000000-0000-4000-8000-000000000000') $$, 'PT404', null, 'revoking an unknown invite says so');
select is((select count(*)::int from public.businesses), 0, 'being an administrator does not give access to anyone''s business data');

-- ------------------------------------------------------------ storage clean-up helper
reset role;
insert into storage.objects (bucket_id, name, owner_id, metadata, created_at) values
  ('documents', 'aaaaaaaa-0000-4000-8000-000000000001/0a000000-0000-4000-8000-0000000000f2', '11111111-1111-4111-8111-111111111111', '{"size": 10}', now() - interval '8 days'),
  ('documents', 'aaaaaaaa-0000-4000-8000-000000000001/0a000000-0000-4000-8000-0000000000f3', '11111111-1111-4111-8111-111111111111', '{"size": 10}', now() - interval '1 hour'),
  ('documents', 'aaaaaaaa-0000-4000-8000-000000000001/0a000000-0000-4000-8000-0000000000f4', '11111111-1111-4111-8111-111111111111', '{"size": 10}', now() - interval '30 days');
insert into public.documents (business_id, filename, mime_type, size_bytes, sha256, storage_key)
  values ('aaaaaaaa-0000-4000-8000-000000000001', 'kept.jpg', 'image/jpeg', 10, repeat('9', 64), 'aaaaaaaa-0000-4000-8000-000000000001/0a000000-0000-4000-8000-0000000000f4');
set local role service_role;
select is((select array_agg(n) from public.orphaned_document_uploads() n), array['aaaaaaaa-0000-4000-8000-000000000001/0a000000-0000-4000-8000-0000000000f2'],
  'only week-old uploads that no document points to are offered for clean-up');
reset role;
set local role authenticated;
select pg_temp.act_as('77777777-7777-4777-8777-777777777777');
select throws_ok($$ select * from public.orphaned_document_uploads() $$, '42501', null, 'signed-in users, even administrators, cannot run the clean-up helper');
reset role;

select is((select count(*)::int from public.audit_log where action like 'beta_invite.%' and profile_id = '77777777-7777-4777-8777-777777777777'), 3, 'invite changes by an administrator are in the audit trail');

select * from finish();
rollback;
