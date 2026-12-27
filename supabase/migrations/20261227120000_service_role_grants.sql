-- Server-side (service_role) access to LECOVA's public tables and functions.
--
-- Until recently every Supabase project granted service_role full access to
-- objects in the public schema by default, and the local stack still does.
-- New hosted projects no longer do (found in stage 10 by comparing the hosted
-- schema with the local one). Without this, server-side jobs such as the
-- cleanup-uploads function, which use the secret service_role key, are refused.
--
-- This restores exactly the local behaviour. It does not change what signed-in
-- users (authenticated) or visitors (anon) may do: row-level security and the
-- earlier revokes still apply to them. service_role is only ever used on the
-- server; its key is never in the web or phone app.
--
-- Rollback: revoke all on all tables in schema public from service_role;
--           revoke all on all sequences in schema public from service_role;
--           revoke execute on all functions in schema public from service_role;
--           and the matching "alter default privileges ... revoke" statements.

grant usage on schema public to service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;

alter default privileges for role postgres in schema public grant all on tables to service_role;
alter default privileges for role postgres in schema public grant all on sequences to service_role;
alter default privileges for role postgres in schema public grant execute on functions to service_role;
