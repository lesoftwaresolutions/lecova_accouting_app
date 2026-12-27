-- Read-only fingerprint of LECOVA's database design, one row per object, so the
-- local stack and the hosted project can be compared line by line (stage 10).
-- Covers the public and private schemas plus LECOVA's storage policies and
-- bucket. Run it on both sides and diff the output; no data is read.
with
cols as (
  select 'column' kind, table_schema||'.'||table_name||'.'||column_name k,
         concat_ws('|', data_type, udt_name, is_nullable, column_default, character_maximum_length, numeric_precision, numeric_scale) v
  from information_schema.columns where table_schema in ('public','private')),
cons as (
  select 'constraint', n.nspname||'.'||t.relname||'.'||c.conname, pg_get_constraintdef(c.oid)
  from pg_constraint c join pg_class t on t.oid=c.conrelid join pg_namespace n on n.oid=t.relnamespace
  where n.nspname in ('public','private')),
idx as (
  select 'index', schemaname||'.'||indexname, indexdef from pg_indexes where schemaname in ('public','private')),
pol as (
  select 'policy', schemaname||'.'||tablename||'.'||policyname,
         concat_ws('|', permissive, array_to_string(roles, ','), cmd, qual, with_check)
  from pg_policies where schemaname in ('public','private') or (schemaname='storage' and tablename='objects')),
rls as (
  select 'rls', n.nspname||'.'||c.relname, c.relrowsecurity::text||'|'||c.relforcerowsecurity::text
  from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind='r' and n.nspname in ('public','private')),
fn as (
  select 'function', n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||')',
         concat_ws('|', md5(p.prosrc), p.prosecdef::text, array_to_string(p.proconfig, ','), pg_get_function_result(p.oid), p.provolatile::text,
                   (select string_agg(a.grantee::regrole::text||':'||a.privilege_type, ',' order by a.grantee::regrole::text, a.privilege_type) from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee <> 0)||
                   coalesce(',PUBLIC:'||(select string_agg(a.privilege_type, ',') from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0), ''))
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','private')),
trg as (
  select 'trigger', n.nspname||'.'||c.relname||'.'||t.tgname, pg_get_triggerdef(t.oid)||'|'||t.tgenabled::text
  from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace
  where not t.tgisinternal and (n.nspname in ('public','private') or (n.nspname='auth' and c.relname='users') or (n.nspname='storage' and t.tgname not like 'update_objects%' and t.tgname like '%lecova%'))),
grants as (
  select 'table_grant', table_schema||'.'||table_name||'.'||grantee, string_agg(privilege_type, ',' order by privilege_type)
  from information_schema.role_table_grants
  where table_schema in ('public','private') and grantee in ('anon','authenticated','service_role','PUBLIC')
  group by 1, 2),
bucket as (
  select 'bucket', id, concat_ws('|', public::text, file_size_limit::text, array_to_string(allowed_mime_types, ',')) from storage.buckets where id='documents'),
schema_usage as (
  select 'schema_usage', n.nspname||'.'||r.rolname, has_schema_privilege(r.rolname, n.nspname, 'USAGE')::text
  from pg_namespace n cross join pg_roles r where n.nspname in ('public','private') and r.rolname in ('anon','authenticated'))
select kind||' '||k||' = '||coalesce(v, '') line from (
  select * from cols union all select * from cons union all select * from idx union all select * from pol union all
  select * from rls union all select * from fn union all select * from trg union all select * from grants union all
  select * from bucket union all select * from schema_usage) x
order by 1;
