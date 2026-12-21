-- LECOVA on Supabase, stage 2: access rules (Row Level Security).
--
-- Rules, enforced by the database for every request through the Supabase API:
--   * Signed-out users (anon) have no access to any LECOVA table at all.
--   * A signed-in user sees a business's records only if they are a member.
--   * owner and editor may add and change records; viewer may only read.
--   * Nobody deletes financial records directly. Records are soft-deleted
--     (deleted_at), and anything else that deletes goes through reviewed
--     database functions in later stages.
--   * A record's business can never be changed after it is created.
--   * Invoices, businesses (creation), members, invites, import batches and
--     the audit log have no direct write rules here: stage 3 adds database
--     functions for them so numbering, payments and roles stay consistent.

-- ---------------------------------------------------------------- helper functions
-- Kept in a schema the Supabase API does not expose, so they cannot be called
-- as API endpoints. SECURITY DEFINER lets them read business_members without
-- being blocked by that table's own rules; they only ever look up the caller.

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create or replace function private.is_member(target_business uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.business_members m
    where m.business_id = target_business and m.profile_id = (select auth.uid())
  );
$$;

create or replace function private.has_role(target_business uuid, allowed text[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.business_members m
    where m.business_id = target_business
      and m.profile_id = (select auth.uid())
      and m.role = any (allowed)
  );
$$;

create or replace function private.shares_business_with(other_profile uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.business_members mine
    join public.business_members theirs on theirs.business_id = mine.business_id
    where mine.profile_id = (select auth.uid()) and theirs.profile_id = other_profile
  );
$$;

revoke all on function private.is_member(uuid) from public, anon;
revoke all on function private.has_role(uuid, text[]) from public, anon;
revoke all on function private.shares_business_with(uuid) from public, anon;
grant execute on function private.is_member(uuid) to authenticated;
grant execute on function private.has_role(uuid, text[]) to authenticated;
grant execute on function private.shares_business_with(uuid) to authenticated;

-- ---------------------------------------------------------------- table privileges
-- Start from nothing, then grant exactly what the rules below need.

revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke all on all functions in schema public from anon;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke all on functions from anon;
-- Functions are not callable by anyone unless a later migration grants it explicitly.
alter default privileges in schema public revoke execute on functions from public;
revoke all on function public.set_updated_at() from public, anon, authenticated;

grant select on all tables in schema public to authenticated;

-- Tables that owners and editors may write to directly. UPDATE is granted
-- column by column, leaving out id and business_id, so a record can never be
-- moved to another business. created_by / uploaded_by, retry references and a
-- stored file's identity stay fixed too.
do $$
declare
  t text;
  cols text;
begin
  foreach t in array array[
    'clients', 'vehicles', 'accounting_transactions', 'mileage_logs', 'documents',
    'import_rows', 'platform_earnings', 'recurring_rules', 'vat_returns',
    'payroll_employees', 'payroll_runs', 'payslips'
  ] loop
    execute format('grant insert on public.%I to authenticated', t);
    select string_agg(quote_ident(column_name), ', ')
      into cols
      from information_schema.columns
     where table_schema = 'public' and table_name = t
       and column_name not in (
         'id', 'business_id', 'created_by', 'uploaded_by', 'created_at',
         -- fixed once written: retry reference, import batch, and the stored file's identity
         'client_ref', 'batch_id', 'storage_key', 'sha256', 'size_bytes', 'mime_type', 'encrypted');
    execute format('grant update (%s) on public.%I to authenticated', cols, t);
  end loop;
end;
$$;

-- Profiles: a user may change their own details, but not their id or email
-- (email changes go through Supabase Auth and are copied by the stage 1 trigger).
grant update (full_name, business_type, utr_number, accounting_basis, tax_year_start) on public.profiles to authenticated;

-- Business settings: owners only (rule below). The invoice counter, owner and
-- demo flag are managed by database functions, never edited directly.
grant update (
  name, type, vat_registered, vat_number, activities, tax_region, accounting_basis,
  financial_year_start_month, financial_year_start_day, invoice_prefix,
  default_payment_terms_days, address, company_number
) on public.businesses to authenticated;

-- Self Assessment summaries belong to a person, not a business.
grant insert, update (tax_year, total_turnover, total_allowable_expenses, net_profit, expense_breakdown, generated_at)
  on public.self_assessment_summaries to authenticated;

-- Invites are visible to nobody through the API (admin functions come in stage 5).
revoke select on public.beta_invites from authenticated;

-- ---------------------------------------------------------------- rules

-- profiles: yourself, and people you share a business with.
create policy profiles_select on public.profiles for select to authenticated
  using (id = (select auth.uid()) or private.shares_business_with(id));
create policy profiles_update_own on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- businesses and their member lists: members read; owners change settings.
create policy businesses_select on public.businesses for select to authenticated
  using (private.is_member(id));
create policy businesses_update_owner on public.businesses for update to authenticated
  using (private.has_role(id, array['owner'])) with check (private.has_role(id, array['owner']));
create policy business_members_select on public.business_members for select to authenticated
  using (private.is_member(business_id));

-- Business records: members read; owners and editors add and change.
do $$
declare
  t text;
begin
  foreach t in array array[
    'clients', 'vehicles', 'accounting_transactions', 'mileage_logs', 'documents',
    'import_rows', 'platform_earnings', 'recurring_rules', 'vat_returns',
    'payroll_employees', 'payroll_runs', 'payslips'
  ] loop
    execute format(
      'create policy %I on public.%I for select to authenticated using (private.is_member(business_id))',
      t || '_select', t);
    execute format(
      'create policy %I on public.%I for update to authenticated
         using (private.has_role(business_id, array[''owner'', ''editor'']))
         with check (private.has_role(business_id, array[''owner'', ''editor'']))',
      t || '_update', t);
  end loop;
end;
$$;

-- Inserts: owners and editors, and a record must be attributed to the person
-- creating it (or to nobody), never to someone else.
create policy clients_insert on public.clients for insert to authenticated
  with check (private.has_role(business_id, array['owner', 'editor']));
create policy vehicles_insert on public.vehicles for insert to authenticated
  with check (private.has_role(business_id, array['owner', 'editor']));
create policy accounting_transactions_insert on public.accounting_transactions for insert to authenticated
  with check (private.has_role(business_id, array['owner', 'editor']) and coalesce(created_by, (select auth.uid())) = (select auth.uid()));
create policy mileage_logs_insert on public.mileage_logs for insert to authenticated
  with check (private.has_role(business_id, array['owner', 'editor']));
create policy documents_insert on public.documents for insert to authenticated
  with check (private.has_role(business_id, array['owner', 'editor']) and coalesce(uploaded_by, (select auth.uid())) = (select auth.uid()));
create policy import_rows_insert on public.import_rows for insert to authenticated
  with check (private.has_role(business_id, array['owner', 'editor']));
create policy platform_earnings_insert on public.platform_earnings for insert to authenticated
  with check (private.has_role(business_id, array['owner', 'editor']));
create policy recurring_rules_insert on public.recurring_rules for insert to authenticated
  with check (private.has_role(business_id, array['owner', 'editor']));
create policy vat_returns_insert on public.vat_returns for insert to authenticated
  with check (private.has_role(business_id, array['owner', 'editor']));
create policy payroll_employees_insert on public.payroll_employees for insert to authenticated
  with check (private.has_role(business_id, array['owner', 'editor']));
create policy payroll_runs_insert on public.payroll_runs for insert to authenticated
  with check (private.has_role(business_id, array['owner', 'editor']));
create policy payslips_insert on public.payslips for insert to authenticated
  with check (private.has_role(business_id, array['owner', 'editor']));

-- Read-only here; written by database functions in stage 3.
create policy invoices_select on public.invoices for select to authenticated
  using (private.is_member(business_id));
create policy import_batches_select on public.import_batches for select to authenticated
  using (private.is_member(business_id));
-- The audit trail is visible to the business's owners only, and nobody can change it.
create policy audit_log_select_owner on public.audit_log for select to authenticated
  using (business_id is not null and private.has_role(business_id, array['owner']));

-- Self Assessment summaries: only your own.
create policy self_assessment_select on public.self_assessment_summaries for select to authenticated
  using (profile_id = (select auth.uid()));
create policy self_assessment_insert on public.self_assessment_summaries for insert to authenticated
  with check (profile_id = (select auth.uid()));
create policy self_assessment_update on public.self_assessment_summaries for update to authenticated
  using (profile_id = (select auth.uid())) with check (profile_id = (select auth.uid()));

-- Shared reference data: readable by any signed-in user.
create policy categories_select on public.categories for select to authenticated using (true);

-- beta_invites: no rules, so no API access.
