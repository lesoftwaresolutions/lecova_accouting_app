-- LECOVA stage 7 tests (pgTAP): rate limits, saving import review choices, export audit.
-- Run with: supabase test db
begin;
create extension if not exists pgtap with schema extensions;
select plan(35);

-- ------------------------------------------------------------ set-up (as the database owner)
insert into public.beta_invites (email, note) values ('carol.viewer@lecova.test', 'dummy') on conflict do nothing;
insert into auth.users (instance_id, id, aud, role, email, raw_user_meta_data, created_at, updated_at, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000000000', '44444444-4444-4444-8444-444444444444', 'authenticated', 'authenticated', 'carol.viewer@lecova.test', '{}', now(), now(), now());
insert into public.business_members (business_id, profile_id, role) values
  ('aaaaaaaa-0000-4000-8000-000000000001', '44444444-4444-4444-8444-444444444444', 'viewer');

create function pg_temp.act_as(person uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', person, 'role', 'authenticated')::text, true);
$$;
grant execute on function pg_temp.act_as(uuid) to authenticated, service_role, anon;

-- ------------------------------------------------------------ rate limits
set local role authenticated;
select throws_ok($$ select * from private.rate_limits $$, '42501', null, 'nobody but the database reads the limit counters');
select pg_temp.act_as('11111111-1111-4111-8111-111111111111');
select lives_ok($$ select public.consume_rate_limit('assistant') from generate_series(1, 30) $$, 'thirty assistant questions in a minute are fine');
select throws_ok($$ select public.consume_rate_limit('assistant') $$, 'PT429',
  'Please wait a moment before asking another question.', 'the thirty-first in the same minute is refused');
select throws_ok($$ select public.consume_rate_limit('upload') $$, 'PT400', 'Unknown limit.',
  'users cannot spend (or probe) the upload limit directly');
select throws_ok($$ select public.consume_rate_limit('anything') $$, 'PT400', 'Unknown limit.', 'unknown limits are refused');

-- Bob has his own allowance.
select pg_temp.act_as('22222222-2222-4222-8222-222222222222');
select lives_ok($$ select public.consume_rate_limit('assistant') $$, 'one person''s limit does not affect another');
reset role;

set local role anon;
select throws_ok($$ select public.consume_rate_limit('assistant') $$, '42501', null, 'signed-out callers cannot use it');
reset role;

-- The counter for the upload limit moves only through record_upload_check (service role), once per stored file.
select is((select hits from private.rate_limits where profile_id = '11111111-1111-4111-8111-111111111111' and bucket = 'assistant'
            order by window_start desc limit 1),
  30, 'a refused call does not add to the count (the limit still holds)');
select is((select count(*)::int from private.rate_limits where bucket = 'upload'), 0, 'no upload hits yet');

-- An old window is cleared on that person's next hit.
insert into private.rate_limits (profile_id, bucket, window_start, hits)
  values ('22222222-2222-4222-8222-222222222222', 'assistant', now() - interval '3 days', 99);
select lives_ok($$ select private.hit_rate_limit('22222222-2222-4222-8222-222222222222', 'assistant') $$, 'a later hit runs');
select is((select count(*)::int from private.rate_limits where window_start < now() - interval '1 day'), 0, 'windows older than a day are removed');

-- Forty uploads per ten minutes, then the API server's message.
select lives_ok($$ select private.hit_rate_limit('22222222-2222-4222-8222-222222222222', 'upload') from generate_series(1, 40) $$, 'forty uploads are fine');
select throws_ok($$ select private.hit_rate_limit('22222222-2222-4222-8222-222222222222', 'upload') $$, 'PT429',
  'Too many uploads in a short time. Please wait a few minutes.', 'the forty-first is refused');

-- ------------------------------------------------------------ import review choices
set local role authenticated;
select pg_temp.act_as('11111111-1111-4111-8111-111111111111');
create temp table b as
  select (public.create_import_batch('aaaaaaaa-0000-4000-8000-000000000001', jsonb_build_object(
    'sourceType', 'csv', 'warnings', '[]'::jsonb,
    'rows', jsonb_build_array(
      jsonb_build_object('date', '2025-05-02', 'description', 'UBER EATS PAYOUT', 'moneyIn', 312.4, 'confidence', 0.95, 'raw', '[]'::jsonb, 'issues', '[]'::jsonb),
      jsonb_build_object('date', '2025-05-05', 'description', 'SHELL', 'moneyOut', 45.1, 'confidence', 0.9, 'raw', '[]'::jsonb, 'issues', '[]'::jsonb),
      jsonb_build_object('date', '2025-05-09', 'description', 'VODAFONE', 'moneyOut', 22, 'confidence', 0.9, 'raw', '[]'::jsonb, 'issues', '[]'::jsonb))
  ))).id;
create temp table r as select id, row_index from public.import_rows where batch_id = (select id from b);
grant select on b, r to authenticated;

select lives_ok(format($$ select public.set_import_decisions(%L, %L::jsonb) $$, (select id from b), jsonb_build_array(
  jsonb_build_object('id', (select id from r where row_index = 0), 'decision', 'skip'),
  jsonb_build_object('id', (select id from r where row_index = 1), 'decision', 'import', 'category', 'Vehicle fuel and charging',
                     'description', 'Shell fuel (edited)', 'date', '2025-05-06', 'kind', 'expense', 'allowable', false),
  jsonb_build_object('id', (select id from r where row_index = 2), 'decision', 'import', 'category', '')
)), 'the owner saves review choices in one call');
select is((select decision from public.import_rows where id = (select id from r where row_index = 0)), 'skip', 'decision saved');
select is((select row(description, category, date, allowable)::text from public.import_rows where id = (select id from r where row_index = 1)),
  row('Shell fuel (edited)', 'Vehicle fuel and charging', '2025-05-06'::date, false)::text, 'edits saved');
select is((select category from public.import_rows where id = (select id from r where row_index = 2)), null, 'an empty category clears it');
select is((select count(*)::int from public.accounting_transactions where description in ('Shell fuel (edited)', 'VODAFONE')), 0,
  'saving choices adds nothing to the books (as on the API server, only the commit does)');

select throws_ok(format($$ select public.set_import_decisions(%L, %L::jsonb) $$, (select id from b),
  jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'decision', 'skip'))),
  'PT400', 'A row does not belong to this import', 'rows from elsewhere are refused');
select throws_ok(format($$ select public.set_import_decisions(%L, %L::jsonb) $$, (select id from b),
  jsonb_build_array(jsonb_build_object('id', (select id from r where row_index = 0), 'decision', 'maybe'))),
  'PT400', 'Each row needs a decision: import, skip or pending.', 'decisions are checked');
select throws_ok(format($$ select public.set_import_decisions(%L, %L::jsonb) $$, (select id from b),
  jsonb_build_array(jsonb_build_object('id', (select id from r where row_index = 0), 'decision', 'import', 'date', '2025-02-30'))),
  'PT400', 'A date must look like 2025-04-06.', 'impossible dates are refused');
select throws_ok(format($$ select public.set_import_decisions(%L, %L::jsonb) $$, (select id from b),
  jsonb_build_array(jsonb_build_object('id', (select id from r where row_index = 0), 'decision', 'import', 'category', repeat('x', 101)))),
  'PT400', 'A category or description is too long.', 'long text is refused');
select is((select decision from public.import_rows where id = (select id from r where row_index = 0)), 'skip',
  'a refused call changes nothing');

-- Other people.
select pg_temp.act_as('22222222-2222-4222-8222-222222222222');
select throws_ok(format($$ select public.set_import_decisions(%L, '[]'::jsonb) $$, (select id from b)),
  'PT404', 'Import not found', 'another business cannot touch it (and learns nothing)');
select pg_temp.act_as('44444444-4444-4444-8444-444444444444');
select throws_ok(format($$ select public.set_import_decisions(%L, '[]'::jsonb) $$, (select id from b)),
  'PT403', null, 'a viewer cannot change choices');

-- After the import is committed it is closed.
select pg_temp.act_as('11111111-1111-4111-8111-111111111111');
select throws_ok(format($$ select public.commit_import(%L) $$, (select id from b)), 'PT400', 'Some approved rows are incomplete.',
  'a row marked for import without a category stops the commit');
select lives_ok(format($$ select public.set_import_decisions(%L, %L::jsonb) $$, (select id from b),
  jsonb_build_array(jsonb_build_object('id', (select id from r where row_index = 2), 'decision', 'skip'))), 'that row is skipped instead');
select lives_ok(format($$ select public.commit_import(%L) $$, (select id from b)), 'commit runs');
select is((select count(*)::int from public.accounting_transactions where description = 'Shell fuel (edited)' and date = '2025-05-06' and not allowable), 1,
  'the edited row is in the books as reviewed');
select throws_ok(format($$ select public.set_import_decisions(%L, '[]'::jsonb) $$, (select id from b)),
  'PT409', 'This import is closed.', 'a committed import cannot be changed');

-- ------------------------------------------------------------ export audit
select lives_ok($$ select public.log_export('aaaaaaaa-0000-4000-8000-000000000001', 'export', 'transactions', '{"format":"csv"}') $$,
  'a member logs a download');
select is((select row(action, entity, entity_id, profile_id)::text from public.audit_log where action = 'export.download' order by id desc limit 1),
  row('export.download', 'export', 'transactions', '11111111-1111-4111-8111-111111111111'::uuid)::text, 'logged as the API server does');
select pg_temp.act_as('44444444-4444-4444-8444-444444444444');
select lives_ok($$ select public.log_export('aaaaaaaa-0000-4000-8000-000000000001', 'invoice', gen_random_uuid()::text, '{"format":"pdf"}') $$,
  'a viewer can download (and it is logged)');
select throws_ok($$ select public.log_export('aaaaaaaa-0000-4000-8000-000000000001', 'business.delete', 'x', '{}') $$,
  'PT400', 'Unknown export.', 'only download entries can be written');
select pg_temp.act_as('22222222-2222-4222-8222-222222222222');
select throws_ok($$ select public.log_export('aaaaaaaa-0000-4000-8000-000000000001', 'export', 'transactions', '{}') $$,
  'PT404', null, 'nobody can write to another business''s log');
reset role;

select * from finish();
rollback;
