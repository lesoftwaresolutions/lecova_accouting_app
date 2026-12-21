-- LECOVA stage 3: business rules inside the database.
--
-- These functions replace the Express API's write logic (artifacts/api-server
-- src/routes and src/services). The same rules now hold for every client (web,
-- mobile, or anything else that reaches the API), because the database itself
-- enforces them.
--
--  * Derived fields (tax year, net amount, income never "allowable") are set
--    by triggers and cannot be supplied by the app.
--  * Fields that only the system may change (invoice links, platform matching,
--    exclusion from totals, recurring schedule) are no longer writable directly.
--  * Multi-step actions (invoice numbering and payments, business set-up,
--    team members, statement import, platform matching, recurring items)
--    are functions that check the caller's role first.
--  * Every change to a financial record is written to the audit trail by a
--    trigger, so it cannot be skipped.
--
-- Errors use PostgREST's PTnnn codes so the HTTP status is meaningful
-- (PT400, PT403, PT404, PT409). The hint carries a stable machine code such
-- as 'possible_duplicate'; the detail carries JSON where useful.
--
-- Functions in the public schema can be called by signed-in users through
-- /rest/v1/rpc/<name>. Functions in the private schema cannot be called through the API.

alter default privileges in schema private revoke execute on functions from public;

-- ======================================================================= helpers

create function private.fail(p_status int, p_code text, p_message text, p_detail jsonb default null)
returns void
language plpgsql
set search_path = ''
as $$
begin
  raise exception using
    errcode = 'PT' || p_status::text,
    message = p_message,
    hint = p_code,
    detail = coalesce(p_detail::text, '');
end;
$$;

-- UK tax year containing a date: 6 April to 5 April, written like 2025-26.
create function private.tax_year_for(p_date date)
returns text
language sql
immutable
set search_path = ''
as $$
  select s::text || '-' || right((s + 1)::text, 2)
  from (select case when to_char(p_date, 'MM-DD') >= '04-06'
                    then extract(year from p_date)::int
                    else extract(year from p_date)::int - 1 end as s) y;
$$;

create function private.london_today()
returns date
language sql
stable
set search_path = ''
as $$ select (now() at time zone 'Europe/London')::date; $$;

-- Mirrors EXPENSE_CATEGORIES in lib/contracts: these categories are not
-- allowable by default; everything else (including unknown names) is.
create function private.default_allowable(p_category text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(p_category not in ('Business entertainment', 'Depreciation', 'Personal / not business'), true);
$$;

-- Mirrors PLATFORM_INCOME in artifacts/api-server/src/lib/categories.ts.
create function private.looks_like_platform_income(p_text text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(p_text ~* '\y(uber ?(eats|bv|portier|payments)?|deliveroo|roofoods|just ?eat|takeaway\.com|stuart|gophr|amazon flex|evri|dpd|yodel|beelivery|gorillas|getir|snappy)\y', false);
$$;

create function private.pounds(p_pence bigint)
returns numeric
language sql
immutable
set search_path = ''
as $$ select round(p_pence::numeric / 100, 2); $$;

-- Raises 401 when signed out, 404 when the caller is not in the business
-- (so other businesses' ids reveal nothing), 403 when the role is too low.
create function private.require_role(p_business uuid, p_roles text[])
returns void
language plpgsql
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    perform private.fail(401, 'not_signed_in', 'Sign in to continue.');
  end if;
  if p_business is null or not private.is_member(p_business) then
    perform private.fail(404, 'not_found', 'That business was not found.');
  end if;
  if not private.has_role(p_business, p_roles) then
    perform private.fail(403, 'forbidden', 'Your role in this business does not allow this.');
  end if;
end;
$$;

-- Labels the audit entries written during this transaction, e.g. 'invoice.payment'.
create function private.set_via(p_via text)
returns void
language sql
set search_path = ''
as $$ select set_config('lecova.via', coalesce(p_via, ''), true); $$;

-- ======================================================================= audit trail

-- Records which fields changed. Values are kept only for the money, date and
-- status fields below; descriptions, notes and file contents are never copied.
create function private.audit_row()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity text := tg_argv[0];
  v_old jsonb;
  v_new jsonb;
  v_row jsonb;
  v_changed text[];
  v_before jsonb := '{}'::jsonb;
  v_after jsonb := '{}'::jsonb;
  v_action text;
  v_details jsonb;
  v_key text;
  v_watched text[] := array['kind', 'date', 'amount', 'vat_amount', 'category', 'allowable', 'status', 'total',
                            'amount_paid', 'payout', 'gross_earnings', 'miles', 'role', 'deleted_at',
                            'excluded_from_totals', 'invoice_number', 'reconciled_transaction_id',
                            'platform_earning_id', 'active', 'next_date'];
begin
  if tg_op = 'INSERT' then
    v_new := to_jsonb(new);
    v_action := 'create';
    select jsonb_object_agg(key, value) into v_after from jsonb_each(v_new) where key = any (v_watched);
    v_details := jsonb_build_object('values', v_after);
  elsif tg_op = 'DELETE' then
    v_old := to_jsonb(old);
    v_action := 'remove';
    select jsonb_object_agg(key, value) into v_before from jsonb_each(v_old) where key = any (v_watched);
    v_details := jsonb_build_object('values', v_before);
  else
    v_old := to_jsonb(old);
    v_new := to_jsonb(new);
    select coalesce(array_agg(n.key order by n.key), '{}') into v_changed
    from jsonb_each(v_new) n
    where n.value is distinct from v_old -> n.key
      and n.key not in ('updated_at', 'next_invoice_number');
    if cardinality(v_changed) = 0 then
      return new;
    end if;
    v_action := case
      when v_old ->> 'deleted_at' is null and v_new ->> 'deleted_at' is not null then 'delete'
      when v_old ->> 'deleted_at' is not null and v_new ->> 'deleted_at' is null then 'restore'
      else 'update' end;
    foreach v_key in array v_changed loop
      if v_key = any (v_watched) then
        v_before := v_before || jsonb_build_object(v_key, v_old -> v_key);
        v_after := v_after || jsonb_build_object(v_key, v_new -> v_key);
      end if;
    end loop;
    v_details := jsonb_build_object('changed', to_jsonb(v_changed), 'before', v_before, 'after', v_after);
  end if;

  v_row := coalesce(v_new, v_old);
  v_details := v_details || jsonb_strip_nulls(jsonb_build_object('via', nullif(current_setting('lecova.via', true), '')));
  insert into public.audit_log (business_id, profile_id, action, entity, entity_id, details)
  values (
    case when v_entity = 'business' then (v_row ->> 'id')::uuid else (v_row ->> 'business_id')::uuid end,
    (select auth.uid()),
    v_entity || '.' || v_action,
    v_entity,
    v_row ->> 'id',
    v_details
  );
  return coalesce(new, old);
end;
$$;

do $$
declare
  pair text[];
begin
  foreach pair slice 1 in array array[
    ['accounting_transactions', 'transaction'],
    ['invoices', 'invoice'],
    ['platform_earnings', 'platform_earning'],
    ['mileage_logs', 'journey'],
    ['clients', 'contact'],
    ['vehicles', 'vehicle'],
    ['documents', 'document'],
    ['recurring_rules', 'recurring_rule'],
    ['businesses', 'business'],
    ['business_members', 'member'],
    ['import_batches', 'import_batch'],
    ['vat_returns', 'vat_return'],
    ['payroll_employees', 'payroll_employee'],
    ['payroll_runs', 'payroll_run'],
    ['payslips', 'payslip']
  ] loop
    execute format(
      'create trigger audit_%1$s after insert or update or delete on public.%1$I for each row execute function private.audit_row(%2$L)',
      pair[1], pair[2]);
  end loop;
end;
$$;

-- ======================================================================= derived fields and integrity

create function private.transactions_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.tax_year := private.tax_year_for(new.date);
  new.net_amount := case when new.vat_amount is null then null else new.amount - new.vat_amount end;
  if new.kind = 'income' then
    new.allowable := false;
  end if;
  if tg_op = 'UPDATE' and old.platform_earning_id is not null then
    if old.deleted_at is null and new.deleted_at is not null then
      perform private.fail(409, 'matched_to_platform', 'This deposit is matched to a platform statement. Unmatch it first.');
    end if;
    if new.amount <> old.amount or new.kind <> old.kind then
      perform private.fail(409, 'matched_to_platform', 'This deposit is matched to a platform statement. Unmatch it before changing the amount.');
    end if;
  end if;
  return new;
end;
$$;
create trigger transactions_before_write before insert or update on public.accounting_transactions
  for each row execute function private.transactions_before_write();

create function private.mileage_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.tax_year := private.tax_year_for(new.date);
  if tg_op = 'INSERT' then
    -- Legacy snapshot columns: claims are recalculated from the tax rules at report time.
    new.amount_claimed := coalesce(new.amount_claimed, 0);
  end if;
  return new;
end;
$$;
create trigger mileage_before_write before insert or update on public.mileage_logs
  for each row execute function private.mileage_before_write();

create function private.platform_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.tax_year := private.tax_year_for(new.period_end);
  if tg_op = 'UPDATE' and old.reconciled_transaction_id is not null and new.reconciled_transaction_id is not null then
    if old.deleted_at is null and new.deleted_at is not null then
      perform private.fail(409, 'matched_to_deposit', 'Unmatch the bank deposit before deleting this statement.');
    end if;
    if new.payout <> old.payout then
      perform private.fail(409, 'matched_to_deposit', 'Unmatch the bank deposit before changing the payout.');
    end if;
  end if;
  return new;
end;
$$;
create trigger platform_before_write before insert or update on public.platform_earnings
  for each row execute function private.platform_before_write();

create function private.recurring_before_insert()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.next_date := new.start_date;
  return new;
end;
$$;
create trigger recurring_before_insert before insert on public.recurring_rules
  for each row execute function private.recurring_before_insert();

-- Review choices can change only while the import is open and the row is not yet a record.
create function private.import_rows_before_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon') then
    if old.transaction_id is not null then
      perform private.fail(409, 'already_imported', 'This row is already in your records.');
    end if;
    if (select b.status from public.import_batches b where b.id = old.batch_id) <> 'review' then
      perform private.fail(409, 'bad_state', 'This import is closed.');
    end if;
  end if;
  return new;
end;
$$;
create trigger import_rows_before_update before update on public.import_rows
  for each row execute function private.import_rows_before_update();

-- ======================================================================= column privileges (tightened from stage 2)

revoke insert, update on public.accounting_transactions, public.mileage_logs, public.platform_earnings,
  public.recurring_rules, public.import_rows from authenticated;

grant insert (business_id, kind, date, source, description, amount, category, allowable, receipt_url, vat_amount,
              vat_rate, payment_method, contact_id, document_id, vehicle_id, business_use_percent, notes, client_ref,
              created_by)
  on public.accounting_transactions to authenticated;
grant update (kind, date, source, description, amount, category, allowable, receipt_url, vat_amount, vat_rate,
              payment_method, contact_id, document_id, vehicle_id, business_use_percent, notes, deleted_at)
  on public.accounting_transactions to authenticated;

grant insert (business_id, date, purpose, miles, vehicle_id, is_business, start_location, end_location,
              odometer_start, odometer_end, notes, client_ref)
  on public.mileage_logs to authenticated;
grant update (date, purpose, miles, vehicle_id, is_business, start_location, end_location, odometer_start,
              odometer_end, notes, deleted_at)
  on public.mileage_logs to authenticated;

grant insert (business_id, platform, platform_name, period_start, period_end, gross_earnings, tips, bonuses, fees,
              adjustments, refunds_deductions, payout, payout_date, document_id, notes, client_ref)
  on public.platform_earnings to authenticated;
grant update (platform, platform_name, period_start, period_end, gross_earnings, tips, bonuses, fees, adjustments,
              refunds_deductions, payout, payout_date, document_id, notes, deleted_at)
  on public.platform_earnings to authenticated;

grant insert (business_id, kind, description, category, amount, allowable, frequency, start_date, end_date,
              contact_id, active)
  on public.recurring_rules to authenticated;
grant update (description, category, amount, allowable, end_date, contact_id, active)
  on public.recurring_rules to authenticated;

-- Statement rows are created by create_import_batch; people only record their review choices.
grant update (decision, kind, category, allowable, date, description) on public.import_rows to authenticated;

-- ======================================================================= transactions

create function public.find_duplicate_transactions(
  p_business_id uuid, p_kind text, p_date date, p_amount numeric, p_exclude_id uuid default null)
returns setof public.accounting_transactions
language sql
stable
set search_path = ''
as $$
  select t.*
  from public.accounting_transactions t
  where t.business_id = p_business_id
    and t.kind = p_kind
    and t.amount = round(p_amount, 2)
    and t.date between p_date - 3 and p_date + 3
    and t.deleted_at is null
    and (p_exclude_id is null or t.id <> p_exclude_id)
  order by t.date, t.created_at
  limit 5;
$$;

-- Shared by create_transaction and the system functions below. Runs with the
-- caller's rights: signed-in users can only supply the columns granted to
-- them, while system functions may also pass the links in p_options.
create function private.write_transaction(p_business uuid, p_input jsonb, p_options jsonb default '{}')
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_ref text := nullif(btrim(p_input ->> 'clientRef'), '');
  v_kind text := p_input ->> 'kind';
  v_date date := (p_input ->> 'date')::date;
  v_amount numeric := round((p_input ->> 'amount')::numeric, 2);
  v_vat numeric := round((p_input ->> 'vatAmount')::numeric, 2);
  v_category text := btrim(p_input ->> 'category');
  v_description text := btrim(p_input ->> 'description');
  v_allowable boolean;
  v_matches jsonb;
  v_row public.accounting_transactions;
  v_invoice uuid := (p_options ->> 'invoice_id')::uuid;
  v_import_row uuid := (p_options ->> 'import_row_id')::uuid;
  v_rule uuid := (p_options ->> 'recurring_rule_id')::uuid;
begin
  if v_ref is not null then
    select * into v_row from public.accounting_transactions t where t.business_id = p_business and t.client_ref = v_ref;
    if found then
      return jsonb_build_object('created', false, 'transaction', to_jsonb(v_row));
    end if;
  end if;

  if v_kind is null or v_kind not in ('income', 'expense') then
    perform private.fail(400, 'invalid', 'Choose money in (income) or money out (expense).');
  end if;
  if v_date is null then
    perform private.fail(400, 'invalid', 'Enter a date.');
  end if;
  if v_amount is null or v_amount <= 0 then
    perform private.fail(400, 'invalid', 'The amount must be more than zero.');
  end if;
  if v_vat is not null and (v_vat < 0 or v_vat > v_amount) then
    perform private.fail(400, 'invalid', 'VAT cannot exceed the gross amount.');
  end if;
  if v_description is null or char_length(v_description) not between 1 and 240 then
    perform private.fail(400, 'invalid', 'Enter a description of up to 240 characters.');
  end if;
  if v_category is null or char_length(v_category) not between 1 and 100 then
    perform private.fail(400, 'invalid', 'Choose a category.');
  end if;
  if p_input ->> 'contactId' is not null and not exists (
       select 1 from public.clients c where c.id = (p_input ->> 'contactId')::uuid and c.business_id = p_business) then
    perform private.fail(400, 'invalid_link', 'That customer or supplier was not found.');
  end if;
  if p_input ->> 'vehicleId' is not null and not exists (
       select 1 from public.vehicles v where v.id = (p_input ->> 'vehicleId')::uuid and v.business_id = p_business) then
    perform private.fail(400, 'invalid_link', 'That vehicle was not found.');
  end if;
  if p_input ->> 'documentId' is not null and not exists (
       select 1 from public.documents d where d.id = (p_input ->> 'documentId')::uuid and d.business_id = p_business) then
    perform private.fail(400, 'invalid_link', 'That document was not found.');
  end if;

  if not coalesce((p_options ->> 'skip_duplicate_check')::boolean, false)
     and not coalesce((p_input ->> 'confirmDuplicate')::boolean, false) then
    select jsonb_agg(jsonb_build_object('id', d.id, 'date', d.date, 'description', d.description,
                                        'amount', d.amount, 'kind', d.kind))
      into v_matches
      from public.find_duplicate_transactions(p_business, v_kind, v_date, v_amount) d;
    if v_matches is not null then
      perform private.fail(409, 'possible_duplicate',
        'A record with the same amount and a similar date already exists. Save anyway if this is a separate transaction.',
        jsonb_build_object('matches', v_matches));
    end if;
  end if;

  v_allowable := case when v_kind = 'income' then false
                      else coalesce((p_input ->> 'allowable')::boolean, private.default_allowable(v_category)) end;

  if v_invoice is null and v_import_row is null and v_rule is null then
    insert into public.accounting_transactions (
      business_id, kind, date, description, category, amount, vat_amount, vat_rate, allowable,
      business_use_percent, payment_method, source, notes, contact_id, vehicle_id, document_id,
      client_ref, created_by)
    values (
      p_business, v_kind, v_date, v_description, v_category, v_amount, v_vat, (p_input ->> 'vatRate')::numeric,
      v_allowable, coalesce((p_input ->> 'businessUsePercent')::int, 100), p_input ->> 'paymentMethod',
      nullif(btrim(p_input ->> 'source'), ''), nullif(btrim(p_input ->> 'notes'), ''),
      (p_input ->> 'contactId')::uuid, (p_input ->> 'vehicleId')::uuid, (p_input ->> 'documentId')::uuid,
      v_ref, (select auth.uid()))
    on conflict on constraint transactions_business_client_ref_unique do nothing
    returning * into v_row;
  else
    insert into public.accounting_transactions (
      business_id, kind, date, description, category, amount, vat_amount, vat_rate, allowable,
      business_use_percent, payment_method, source, notes, contact_id, vehicle_id, document_id,
      client_ref, created_by, invoice_id, import_row_id, recurring_rule_id)
    values (
      p_business, v_kind, v_date, v_description, v_category, v_amount, v_vat, (p_input ->> 'vatRate')::numeric,
      v_allowable, coalesce((p_input ->> 'businessUsePercent')::int, 100), p_input ->> 'paymentMethod',
      nullif(btrim(p_input ->> 'source'), ''), nullif(btrim(p_input ->> 'notes'), ''),
      (p_input ->> 'contactId')::uuid, (p_input ->> 'vehicleId')::uuid, (p_input ->> 'documentId')::uuid,
      v_ref, (select auth.uid()), v_invoice, v_import_row, v_rule)
    on conflict on constraint transactions_business_client_ref_unique do nothing
    returning * into v_row;
  end if;

  if v_row.id is null then
    -- Lost a race with an identical retry: return the record that won.
    select * into v_row from public.accounting_transactions t where t.business_id = p_business and t.client_ref = v_ref;
    return jsonb_build_object('created', false, 'transaction', to_jsonb(v_row));
  end if;
  return jsonb_build_object('created', true, 'transaction', to_jsonb(v_row));
end;
$$;

-- Returns {"created": true|false, "transaction": {...}}. A repeated clientRef
-- returns the original record instead of saving a second one.
create function public.create_transaction(p_business_id uuid, p_input jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
begin
  perform private.require_role(p_business_id, array['owner', 'editor']);
  return private.write_transaction(p_business_id, p_input);
end;
$$;

-- ======================================================================= documents

-- The person checked the values read from a receipt: save the record and link the document.
create function public.confirm_document(p_document_id uuid, p_input jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_doc public.documents;
  v_result jsonb;
begin
  select * into v_doc from public.documents d where d.id = p_document_id for update;
  if not found then
    perform private.fail(404, 'not_found', 'That document was not found.');
  end if;
  perform private.require_role(v_doc.business_id, array['owner', 'editor']);
  if v_doc.status = 'confirmed' and v_doc.transaction_id is not null then
    perform private.fail(409, 'already_confirmed', 'This document has already been saved as a record.',
      jsonb_build_object('transactionId', v_doc.transaction_id));
  end if;
  v_result := private.write_transaction(
    v_doc.business_id,
    jsonb_strip_nulls(p_input || jsonb_build_object(
      'kind', coalesce(p_input ->> 'kind', 'expense'),
      'source', p_input ->> 'supplier',
      'documentId', v_doc.id,
      'clientRef', 'document:' || v_doc.id::text)));
  update public.documents d
     set status = 'confirmed',
         transaction_id = (v_result -> 'transaction' ->> 'id')::uuid,
         vehicle_id = coalesce((p_input ->> 'vehicleId')::uuid, d.vehicle_id)
   where d.id = v_doc.id
  returning * into v_doc;
  return jsonb_build_object('document', to_jsonb(v_doc), 'transaction', v_result -> 'transaction');
end;
$$;

-- Attach a document to a record that already exists (no new record).
create function public.attach_document(p_document_id uuid, p_transaction_id uuid)
returns public.documents
language plpgsql
set search_path = ''
as $$
declare
  v_doc public.documents;
begin
  select * into v_doc from public.documents d where d.id = p_document_id for update;
  if not found then
    perform private.fail(404, 'not_found', 'That document was not found.');
  end if;
  perform private.require_role(v_doc.business_id, array['owner', 'editor']);
  update public.accounting_transactions t set document_id = v_doc.id
   where t.id = p_transaction_id and t.business_id = v_doc.business_id and t.deleted_at is null;
  if not found then
    perform private.fail(404, 'not_found', 'That record was not found.');
  end if;
  update public.documents d set status = 'confirmed', transaction_id = p_transaction_id
   where d.id = v_doc.id returning * into v_doc;
  return v_doc;
end;
$$;

-- ======================================================================= businesses and team members

create function public.create_business(p_input jsonb)
returns public.businesses
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_type text := coalesce(p_input ->> 'type', 'sole_trader');
  v_activities jsonb := coalesce(p_input -> 'activities', '[]'::jsonb);
  v_business public.businesses;
begin
  if v_uid is null then
    perform private.fail(401, 'not_signed_in', 'Sign in to continue.');
  end if;
  if (select count(*) from public.business_members m where m.profile_id = v_uid) >= 5 then
    perform private.fail(400, 'limit', 'The beta supports up to five businesses per account.');
  end if;
  if jsonb_typeof(v_activities) <> 'array' or jsonb_array_length(v_activities) > 10
     or exists (select 1 from jsonb_array_elements(v_activities) a
                where jsonb_typeof(a) <> 'string' or char_length(a #>> '{}') > 40) then
    perform private.fail(400, 'invalid', 'Activities must be a list of up to 10 short names.');
  end if;
  if char_length(p_input ->> 'vatNumber') > 20 or char_length(p_input ->> 'companyNumber') > 20
     or char_length(p_input ->> 'address') > 500 then
    perform private.fail(400, 'invalid', 'One of the business details is too long.');
  end if;

  perform private.set_via('business.create');
  insert into public.businesses (
    owner_id, name, type, activities, vat_registered, vat_number, tax_region, financial_year_start_month,
    financial_year_start_day, invoice_prefix, default_payment_terms_days, address, company_number)
  values (
    v_uid, btrim(p_input ->> 'name'), v_type, v_activities,
    coalesce((p_input ->> 'vatRegistered')::boolean, false), nullif(btrim(p_input ->> 'vatNumber'), ''),
    coalesce(p_input ->> 'taxRegion', 'england_wales_ni'),
    coalesce((p_input ->> 'financialYearStartMonth')::int, 4),
    coalesce((p_input ->> 'financialYearStartDay')::int, case when v_type = 'limited_company' then 1 else 6 end),
    coalesce(nullif(btrim(p_input ->> 'invoicePrefix'), ''), 'INV'),
    coalesce((p_input ->> 'defaultPaymentTermsDays')::int, 30),
    nullif(btrim(p_input ->> 'address'), ''), nullif(btrim(p_input ->> 'companyNumber'), ''))
  returning * into v_business;
  insert into public.business_members (business_id, profile_id, role) values (v_business.id, v_uid, 'owner');
  perform private.set_via(null);
  return v_business;
end;
$$;

-- The owner adds someone who already has a LECOVA account (invite-only beta).
create function public.add_business_member(p_business_id uuid, p_email text, p_role text)
returns public.business_members
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_profile uuid;
  v_member public.business_members;
begin
  perform private.require_role(p_business_id, array['owner']);
  if p_role is null or p_role not in ('editor', 'viewer') then
    perform private.fail(400, 'invalid_role', 'Choose editor or viewer.');
  end if;
  select p.id into v_profile from public.profiles p where p.email = lower(btrim(p_email));
  if v_profile is null then
    perform private.fail(404, 'no_account', 'No LECOVA account uses that email. They need a beta invite and an account first.');
  end if;
  if exists (select 1 from public.business_members m where m.business_id = p_business_id and m.profile_id = v_profile) then
    perform private.fail(409, 'already_member', 'That person is already in this business.');
  end if;
  insert into public.business_members (business_id, profile_id, role)
  values (p_business_id, v_profile, p_role)
  returning * into v_member;
  return v_member;
end;
$$;

create function public.set_member_role(p_business_id uuid, p_profile_id uuid, p_role text)
returns public.business_members
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member public.business_members;
begin
  perform private.require_role(p_business_id, array['owner']);
  if p_role is null or p_role not in ('editor', 'viewer') then
    perform private.fail(400, 'invalid_role', 'Choose editor or viewer.');
  end if;
  select * into v_member from public.business_members m
   where m.business_id = p_business_id and m.profile_id = p_profile_id for update;
  if not found then
    perform private.fail(404, 'not_found', 'That person is not in this business.');
  end if;
  if v_member.role = 'owner' then
    perform private.fail(409, 'owner_fixed', 'The owner''s role cannot be changed.');
  end if;
  update public.business_members m set role = p_role where m.id = v_member.id returning * into v_member;
  return v_member;
end;
$$;

-- The owner removes someone, or a member leaves. The owner cannot be removed.
-- This removes access only: no financial records are deleted.
create function public.remove_business_member(p_business_id uuid, p_profile_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member public.business_members;
begin
  if p_profile_id is distinct from (select auth.uid()) then
    perform private.require_role(p_business_id, array['owner']);
  else
    perform private.require_role(p_business_id, array['owner', 'editor', 'viewer']);
  end if;
  select * into v_member from public.business_members m
   where m.business_id = p_business_id and m.profile_id = p_profile_id for update;
  if not found then
    perform private.fail(404, 'not_found', 'That person is not in this business.');
  end if;
  if v_member.role = 'owner' then
    perform private.fail(409, 'owner_fixed', 'The owner cannot be removed from the business.');
  end if;
  delete from public.business_members m where m.id = v_member.id;
end;
$$;

-- ======================================================================= invoices

-- Line net = quantity x unit price; VAT per line; a discount reduces the net
-- and the VAT pro rata. Same rounding as services/invoices.ts (whole pence).
create function private.invoice_totals(p_lines jsonb, p_discount numeric)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_line jsonb;
  v_out jsonb := '[]'::jsonb;
  v_subtotal bigint := 0;
  v_vat bigint := 0;
  v_net bigint;
  v_line_vat bigint;
  v_qty numeric;
  v_unit numeric;
  v_rate numeric;
  v_description text;
  v_discount bigint;
  v_vat_after bigint;
begin
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) < 1 then
    perform private.fail(400, 'invalid', 'Add at least one line.');
  end if;
  if jsonb_array_length(p_lines) > 100 then
    perform private.fail(400, 'invalid', 'An invoice can have up to 100 lines.');
  end if;
  for v_line in select value from jsonb_array_elements(p_lines) loop
    v_description := btrim(v_line ->> 'description');
    v_qty := (v_line ->> 'quantity')::numeric;
    v_unit := (v_line ->> 'unitPrice')::numeric;
    v_rate := coalesce((v_line ->> 'vatRate')::numeric, 0);
    if v_description is null or char_length(v_description) not between 1 and 300 then
      perform private.fail(400, 'invalid', 'Each line needs a description of up to 300 characters.');
    end if;
    if v_qty is null or v_qty <= 0 or v_qty > 1000000 then
      perform private.fail(400, 'invalid', 'Each line needs a quantity above zero.');
    end if;
    if v_unit is null or v_unit < 0 then
      perform private.fail(400, 'invalid', 'Unit prices cannot be negative.');
    end if;
    if v_rate < 0 or v_rate > 100 then
      perform private.fail(400, 'invalid', 'VAT rates must be between 0 and 100%.');
    end if;
    v_net := round(v_qty * v_unit * 100);
    v_line_vat := round(v_net * v_rate / 100);
    v_subtotal := v_subtotal + v_net;
    v_vat := v_vat + v_line_vat;
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'description', v_description, 'quantity', v_qty, 'unitPrice', v_unit, 'vatRate', v_rate,
      'net', private.pounds(v_net), 'vat', private.pounds(v_line_vat), 'gross', private.pounds(v_net + v_line_vat)));
  end loop;
  v_discount := round(coalesce(p_discount, 0) * 100);
  if v_discount < 0 or v_discount > v_subtotal then
    perform private.fail(400, 'bad_discount', 'The discount cannot be more than the subtotal.');
  end if;
  v_vat_after := case when v_subtotal = 0 then 0 else round(v_vat::numeric * (v_subtotal - v_discount) / v_subtotal) end;
  return jsonb_build_object(
    'lines', v_out,
    'subtotal', private.pounds(v_subtotal),
    'discount', private.pounds(v_discount),
    'vat', private.pounds(v_vat_after),
    'total', private.pounds(v_subtotal - v_discount + v_vat_after));
end;
$$;

-- Next unique number, e.g. INV-0007. The counter row is locked, so two
-- people saving at once never get the same number; numbers already used
-- (for example by an imported invoice) are skipped.
create function private.next_invoice_number(p_business uuid)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_n int;
  v_prefix text;
  v_number text;
begin
  for attempt in 1..50 loop
    update public.businesses b set next_invoice_number = b.next_invoice_number + 1
     where b.id = p_business
    returning b.next_invoice_number - 1, b.invoice_prefix into v_n, v_prefix;
    v_number := v_prefix || '-' || case when char_length(v_n::text) >= 4 then v_n::text else lpad(v_n::text, 4, '0') end;
    if not exists (select 1 from public.invoices i where i.business_id = p_business and i.invoice_number = v_number) then
      return v_number;
    end if;
  end loop;
  perform private.fail(500, 'numbering_failed', 'Could not allocate an invoice number.');
  return null;
end;
$$;

create function private.check_invoice_fields(p_business uuid, p_client uuid, p_name text, p_email text,
                                              p_address text, p_notes text, p_issue date, p_due date)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if p_name is null or char_length(p_name) not between 1 and 160 then
    perform private.fail(400, 'invalid', 'Enter the customer name (up to 160 characters).');
  end if;
  if p_email is not null and (char_length(p_email) > 254 or p_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
    perform private.fail(400, 'invalid', 'Enter a valid customer email address or leave it blank.');
  end if;
  if char_length(p_address) > 500 or char_length(p_notes) > 2000 then
    perform private.fail(400, 'invalid', 'The address or notes are too long.');
  end if;
  if p_issue is null or p_due is null then
    perform private.fail(400, 'invalid', 'Enter the issue date and due date.');
  end if;
  if p_due < p_issue then
    perform private.fail(400, 'invalid', 'The due date cannot be before the issue date.');
  end if;
  if p_client is not null and not exists (
       select 1 from public.clients c where c.id = p_client and c.business_id = p_business) then
    perform private.fail(400, 'invalid_link', 'That customer was not found.');
  end if;
end;
$$;

create function private.load_invoice(p_invoice uuid)
returns public.invoices
language plpgsql
set search_path = ''
as $$
declare
  v_invoice public.invoices;
begin
  select * into v_invoice from public.invoices i where i.id = p_invoice for update;
  if not found or not private.is_member(v_invoice.business_id) then
    perform private.fail(404, 'not_found', 'That invoice was not found.');
  end if;
  perform private.require_role(v_invoice.business_id, array['owner', 'editor']);
  return v_invoice;
end;
$$;

create function public.create_invoice(p_business_id uuid, p_input jsonb)
returns public.invoices
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_totals jsonb;
  v_invoice public.invoices;
  v_email text := nullif(btrim(p_input ->> 'customerEmail'), '');
begin
  perform private.require_role(p_business_id, array['owner', 'editor']);
  perform private.check_invoice_fields(p_business_id, (p_input ->> 'clientId')::uuid, btrim(p_input ->> 'customerName'),
    v_email, p_input ->> 'customerAddress', p_input ->> 'notes',
    (p_input ->> 'issueDate')::date, (p_input ->> 'dueDate')::date);
  v_totals := private.invoice_totals(p_input -> 'lineItems', coalesce((p_input ->> 'discount')::numeric, 0));
  insert into public.invoices (
    business_id, client_id, invoice_number, issue_date, due_date, line_items, subtotal, discount, vat_amount,
    total, status, notes, customer_name, customer_email, customer_address)
  values (
    p_business_id, (p_input ->> 'clientId')::uuid, private.next_invoice_number(p_business_id),
    (p_input ->> 'issueDate')::date, (p_input ->> 'dueDate')::date, v_totals -> 'lines',
    (v_totals ->> 'subtotal')::numeric, (v_totals ->> 'discount')::numeric, (v_totals ->> 'vat')::numeric,
    (v_totals ->> 'total')::numeric, 'draft', nullif(btrim(p_input ->> 'notes'), ''),
    btrim(p_input ->> 'customerName'), v_email, nullif(btrim(p_input ->> 'customerAddress'), ''))
  returning * into v_invoice;
  return v_invoice;
end;
$$;

-- Only drafts and unpaid sent invoices can be edited; omitted fields keep their value.
create function public.update_invoice(p_invoice_id uuid, p_input jsonb)
returns public.invoices
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invoice public.invoices := private.load_invoice(p_invoice_id);
  v_totals jsonb;
  v_client uuid;
  v_name text;
  v_email text;
  v_address text;
  v_notes text;
  v_issue date;
  v_due date;
begin
  if v_invoice.status in ('paid', 'void') or v_invoice.amount_paid > 0 then
    perform private.fail(409, 'locked', 'Paid, part-paid or void invoices cannot be edited. Duplicate it to make a new draft.');
  end if;
  v_client := case when p_input ? 'clientId' then (p_input ->> 'clientId')::uuid else v_invoice.client_id end;
  v_name := case when p_input ? 'customerName' then btrim(p_input ->> 'customerName') else v_invoice.customer_name end;
  v_email := case when p_input ? 'customerEmail' then nullif(btrim(p_input ->> 'customerEmail'), '') else v_invoice.customer_email end;
  v_address := case when p_input ? 'customerAddress' then nullif(btrim(p_input ->> 'customerAddress'), '') else v_invoice.customer_address end;
  v_notes := case when p_input ? 'notes' then nullif(btrim(p_input ->> 'notes'), '') else v_invoice.notes end;
  v_issue := coalesce((p_input ->> 'issueDate')::date, v_invoice.issue_date);
  v_due := coalesce((p_input ->> 'dueDate')::date, v_invoice.due_date);
  perform private.check_invoice_fields(v_invoice.business_id, v_client, v_name, v_email, v_address, v_notes, v_issue, v_due);
  v_totals := private.invoice_totals(
    coalesce(p_input -> 'lineItems', v_invoice.line_items),
    coalesce((p_input ->> 'discount')::numeric, v_invoice.discount));
  update public.invoices i set
    client_id = v_client, customer_name = v_name, customer_email = v_email, customer_address = v_address,
    notes = v_notes, issue_date = v_issue, due_date = v_due, line_items = v_totals -> 'lines',
    subtotal = (v_totals ->> 'subtotal')::numeric, discount = (v_totals ->> 'discount')::numeric,
    vat_amount = (v_totals ->> 'vat')::numeric, total = (v_totals ->> 'total')::numeric
  where i.id = v_invoice.id
  returning * into v_invoice;
  return v_invoice;
end;
$$;

-- Always a NEW draft with a NEW number; the original is not changed.
create function public.duplicate_invoice(p_invoice_id uuid)
returns public.invoices
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_source public.invoices := private.load_invoice(p_invoice_id);
  v_issue date := private.london_today();
  v_invoice public.invoices;
begin
  perform private.set_via('invoice.duplicate');
  insert into public.invoices (
    business_id, client_id, invoice_number, issue_date, due_date, line_items, subtotal, discount, vat_amount,
    total, status, amount_paid, paid_at, notes, currency, customer_name, customer_email, customer_address,
    duplicated_from_id)
  values (
    v_source.business_id, v_source.client_id, private.next_invoice_number(v_source.business_id), v_issue,
    v_issue + greatest(0, v_source.due_date - v_source.issue_date), v_source.line_items, v_source.subtotal,
    v_source.discount, v_source.vat_amount, v_source.total, 'draft', 0, null, v_source.notes, v_source.currency,
    v_source.customer_name, v_source.customer_email, v_source.customer_address, v_source.id)
  returning * into v_invoice;
  perform private.set_via(null);
  return v_invoice;
end;
$$;

-- Records that the invoice was issued. LECOVA does not email it.
create function public.mark_invoice_sent(p_invoice_id uuid)
returns public.invoices
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invoice public.invoices := private.load_invoice(p_invoice_id);
begin
  if v_invoice.status <> 'draft' then
    perform private.fail(409, 'bad_state', 'Only draft invoices can be marked as sent.');
  end if;
  perform private.set_via('invoice.mark_sent');
  update public.invoices i set status = 'sent' where i.id = v_invoice.id returning * into v_invoice;
  perform private.set_via(null);
  return v_invoice;
end;
$$;

-- p_input: {"paidAt": "2025-07-31", "amount": 50 (optional; default is the
-- full balance), "recordIncome": true (default), "paymentMethod": "card"}
create function public.record_invoice_payment(p_invoice_id uuid, p_input jsonb)
returns public.invoices
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invoice public.invoices := private.load_invoice(p_invoice_id);
  v_paid_at date := (p_input ->> 'paidAt')::date;
  v_total bigint := round(v_invoice.total * 100);
  v_outstanding bigint := round(v_invoice.total * 100) - round(v_invoice.amount_paid * 100);
  v_pay bigint;
  v_vat_share bigint;
  v_paid bigint;
  v_result jsonb;
  v_income uuid := v_invoice.income_transaction_id;
begin
  if v_invoice.status in ('void', 'paid') then
    perform private.fail(409, 'bad_state', 'This invoice is already closed.');
  end if;
  if v_paid_at is null then
    perform private.fail(400, 'invalid', 'Enter the date the payment was received.');
  end if;
  v_pay := case when p_input ->> 'amount' is null then v_outstanding else round((p_input ->> 'amount')::numeric * 100) end;
  if v_pay <= 0 then
    perform private.fail(400, 'invalid', 'Nothing is outstanding on this invoice.');
  end if;
  if v_pay > v_outstanding then
    perform private.fail(400, 'invalid', 'The payment is more than the amount outstanding.');
  end if;

  perform private.set_via('invoice.payment');
  if coalesce((p_input ->> 'recordIncome')::boolean, true) then
    v_vat_share := case when v_total = 0 then 0 else round(round(v_invoice.vat_amount * 100) * v_pay::numeric / v_total) end;
    v_result := private.write_transaction(
      v_invoice.business_id,
      jsonb_build_object(
        'kind', 'income',
        'date', v_paid_at,
        'description', 'Payment for invoice ' || v_invoice.invoice_number
                       || coalesce(' (' || v_invoice.customer_name || ')', ''),
        'category', 'Sales',
        'amount', private.pounds(v_pay),
        'vatAmount', case when v_vat_share > 0 then private.pounds(v_vat_share) end,
        'paymentMethod', coalesce(p_input ->> 'paymentMethod', 'bank_transfer'),
        'contactId', v_invoice.client_id,
        'source', 'Invoice payment'),
      jsonb_build_object('invoice_id', v_invoice.id, 'skip_duplicate_check', true));
    v_income := (v_result -> 'transaction' ->> 'id')::uuid;
  end if;

  v_paid := round(v_invoice.amount_paid * 100) + v_pay;
  update public.invoices i set
    amount_paid = private.pounds(v_paid),
    status = case when v_paid >= v_total then 'paid' when i.status = 'draft' then 'sent' else i.status end,
    paid_at = case when v_paid >= v_total then v_paid_at else i.paid_at end,
    income_transaction_id = v_income
  where i.id = v_invoice.id
  returning * into v_invoice;
  perform private.set_via(null);
  return v_invoice;
end;
$$;

create function public.void_invoice(p_invoice_id uuid)
returns public.invoices
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invoice public.invoices := private.load_invoice(p_invoice_id);
begin
  if v_invoice.amount_paid > 0 then
    perform private.fail(409, 'bad_state', 'Invoices with payments recorded cannot be voided.');
  end if;
  perform private.set_via('invoice.void');
  update public.invoices i set status = 'void' where i.id = v_invoice.id returning * into v_invoice;
  perform private.set_via(null);
  return v_invoice;
end;
$$;

-- ======================================================================= bank statement import

-- p_input: {"documentId", "sourceType" (csv|xlsx|pdf|image), "openingBalance",
-- "closingBalance", "balanceCheck", "warnings": [], "rows": [{"date",
-- "description", "moneyIn", "moneyOut", "balance", "confidence",
-- "suggestedCategory", "issues": [], "raw"}]}. The file is read on the
-- device or by an Edge Function; this only stores the rows for review and
-- flags likely duplicates. No records are created until commit_import.
create function public.create_import_batch(p_business_id uuid, p_input jsonb)
returns public.import_batches
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rows jsonb := coalesce(p_input -> 'rows', '[]'::jsonb);
  v_document uuid := (p_input ->> 'documentId')::uuid;
  v_batch public.import_batches;
  v_existing uuid;
  v_row jsonb;
  v_index int := 0;
  v_in numeric;
  v_out numeric;
  v_kind text;
  v_amount numeric;
  v_date date;
  v_description text;
  v_dup uuid;
  v_dup_date date;
  v_used uuid[] := '{}'::uuid[];
  v_issues jsonb;
  v_key text;
  v_seen jsonb := '{}'::jsonb;
  v_suggested text;
begin
  perform private.require_role(p_business_id, array['owner', 'editor']);
  if jsonb_typeof(v_rows) <> 'array' or jsonb_array_length(v_rows) > 20000 then
    perform private.fail(400, 'invalid', 'A statement can have up to 20,000 rows.');
  end if;
  if v_document is not null then
    if not exists (select 1 from public.documents d where d.id = v_document and d.business_id = p_business_id) then
      perform private.fail(400, 'invalid_link', 'That document was not found.');
    end if;
    select b.id into v_existing from public.import_batches b where b.document_id = v_document order by b.created_at desc limit 1;
    if v_existing is not null then
      perform private.fail(409, 'duplicate_file', 'This statement file has already been uploaded.',
        jsonb_build_object('batchId', v_existing));
    end if;
  end if;

  perform private.set_via('import.create');
  insert into public.import_batches (
    business_id, document_id, source_type, row_count, opening_balance, closing_balance, balance_check, warnings, created_by)
  values (
    p_business_id, v_document, p_input ->> 'sourceType', jsonb_array_length(v_rows),
    (p_input ->> 'openingBalance')::numeric, (p_input ->> 'closingBalance')::numeric, p_input -> 'balanceCheck',
    coalesce(p_input -> 'warnings', '[]'::jsonb), (select auth.uid()))
  returning * into v_batch;

  for v_row in select value from jsonb_array_elements(v_rows) loop
    v_in := round((v_row ->> 'moneyIn')::numeric, 2);
    v_out := round((v_row ->> 'moneyOut')::numeric, 2);
    v_kind := case when v_in is not null then 'income' when v_out is not null then 'expense' end;
    v_amount := coalesce(v_in, v_out, 0);
    v_date := (v_row ->> 'date')::date;
    v_description := coalesce(v_row ->> 'description', '');
    v_dup := null;
    v_dup_date := null;
    if v_kind is not null and v_date is not null then
      select t.id, t.date into v_dup, v_dup_date
        from public.accounting_transactions t
       where t.business_id = p_business_id and t.kind = v_kind and t.amount = v_amount
         and t.date between v_date - 3 and v_date + 3 and t.deleted_at is null
         and not (t.id = any (v_used))
       order by abs(t.date - v_date), t.created_at
       limit 1;
      if v_dup is not null then
        v_used := v_used || v_dup;
      end if;
    end if;
    v_issues := coalesce(v_row -> 'issues', '[]'::jsonb);
    v_key := concat_ws('|', v_date, v_amount, v_kind, v_description);
    if v_seen ? v_key then
      v_issues := v_issues || '["Identical to another row in this statement (may be genuine)"]'::jsonb;
    end if;
    v_seen := v_seen || jsonb_build_object(v_key, true);
    v_suggested := nullif(btrim(v_row ->> 'suggestedCategory'), '');
    insert into public.import_rows (
      batch_id, business_id, row_index, date, description, money_in, money_out, balance, confidence,
      suggested_category, duplicate_of_transaction_id, duplicate_reason, decision, kind, category, allowable, raw, issues)
    values (
      v_batch.id, p_business_id, v_index, v_date, left(v_description, 240), v_in, v_out,
      round((v_row ->> 'balance')::numeric, 2), round((v_row ->> 'confidence')::numeric, 2), v_suggested, v_dup,
      case when v_dup is null then null
           when v_dup_date = v_date then 'Same amount and date as an existing record'
           else 'Same amount within 3 days of an existing record' end,
      case when v_dup is null then 'pending' else 'skip' end,
      v_kind, v_suggested,
      case when v_kind = 'expense' and v_suggested is not null then private.default_allowable(v_suggested) end,
      v_row -> 'raw', v_issues);
    v_index := v_index + 1;
  end loop;
  perform private.set_via(null);
  return v_batch;
end;
$$;

-- Creates a record for every row marked "import". Each row has its own
-- clientRef (import:<row id>), so running this twice never doubles up.
create function public.commit_import(p_batch_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_batch public.import_batches;
  v_row public.import_rows;
  v_problems jsonb;
  v_result jsonb;
  v_created int := 0;
begin
  select * into v_batch from public.import_batches b where b.id = p_batch_id for update;
  if not found or not private.is_member(v_batch.business_id) then
    perform private.fail(404, 'not_found', 'That import was not found.');
  end if;
  perform private.require_role(v_batch.business_id, array['owner', 'editor']);
  if v_batch.status = 'discarded' then
    perform private.fail(409, 'bad_state', 'This import was discarded.');
  end if;
  select jsonb_agg(jsonb_build_object('rowId', r.id,
           'message', 'Needs a date, money in/out, amount and category before it can be imported'))
    into v_problems
    from public.import_rows r
   where r.batch_id = v_batch.id and r.decision = 'import' and r.transaction_id is null
     and (r.date is null or r.kind is null or r.category is null or coalesce(r.money_in, r.money_out, 0) <= 0);
  if v_problems is not null then
    perform private.fail(400, 'rows_incomplete', 'Some approved rows are incomplete.', jsonb_build_object('problems', v_problems));
  end if;

  perform private.set_via('import.commit');
  for v_row in
    select * from public.import_rows r
     where r.batch_id = v_batch.id and r.decision = 'import' and r.transaction_id is null
     order by r.row_index
  loop
    v_result := private.write_transaction(
      v_batch.business_id,
      jsonb_build_object(
        'kind', v_row.kind,
        'date', v_row.date,
        'description', coalesce(nullif(btrim(v_row.description), ''), 'Bank statement item'),
        'category', v_row.category,
        'amount', coalesce(v_row.money_in, v_row.money_out),
        'allowable', case when v_row.kind = 'expense' then coalesce(v_row.allowable, private.default_allowable(v_row.category)) else false end,
        'paymentMethod', case when v_row.kind = 'income' and private.looks_like_platform_income(v_row.description)
                              then 'platform_payout' else 'bank_transfer' end,
        'source', 'Bank statement import',
        'documentId', v_batch.document_id,
        'clientRef', 'import:' || v_row.id::text),
      jsonb_build_object('import_row_id', v_row.id, 'skip_duplicate_check', true));
    if (v_result ->> 'created')::boolean then
      v_created := v_created + 1;
    end if;
    update public.import_rows r set transaction_id = (v_result -> 'transaction' ->> 'id')::uuid where r.id = v_row.id;
  end loop;
  if not exists (select 1 from public.import_rows r where r.batch_id = v_batch.id and r.decision = 'pending') then
    update public.import_batches b set status = 'imported', imported_at = now() where b.id = v_batch.id
    returning * into v_batch;
  end if;
  perform private.set_via(null);
  return jsonb_build_object('created', v_created, 'batch', to_jsonb(v_batch));
end;
$$;

create function public.discard_import(p_batch_id uuid)
returns public.import_batches
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_batch public.import_batches;
begin
  select * into v_batch from public.import_batches b where b.id = p_batch_id for update;
  if not found or not private.is_member(v_batch.business_id) then
    perform private.fail(404, 'not_found', 'That import was not found.');
  end if;
  perform private.require_role(v_batch.business_id, array['owner', 'editor']);
  if v_batch.status <> 'review'
     and exists (select 1 from public.import_rows r where r.batch_id = v_batch.id and r.decision = 'import') then
    perform private.fail(409, 'bad_state', 'Rows from this import are already in your records.');
  end if;
  perform private.set_via('import.discard');
  update public.import_rows r set decision = 'skip' where r.batch_id = v_batch.id and r.transaction_id is null;
  update public.import_batches b set status = 'discarded' where b.id = v_batch.id returning * into v_batch;
  perform private.set_via(null);
  return v_batch;
end;
$$;

-- ======================================================================= delivery platform earnings

-- Returns {"created": true|false, "earning": {...}}. The same platform and
-- period twice is treated as a likely duplicate unless "confirmDuplicate" is true.
create function public.create_platform_earning(p_business_id uuid, p_input jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_ref text := nullif(btrim(p_input ->> 'clientRef'), '');
  v_row public.platform_earnings;
  v_dupe uuid;
begin
  perform private.require_role(p_business_id, array['owner', 'editor']);
  if v_ref is not null then
    select * into v_row from public.platform_earnings e where e.business_id = p_business_id and e.client_ref = v_ref;
    if found then
      return jsonb_build_object('created', false, 'earning', to_jsonb(v_row));
    end if;
  end if;
  if p_input ->> 'documentId' is not null and not exists (
       select 1 from public.documents d where d.id = (p_input ->> 'documentId')::uuid and d.business_id = p_business_id) then
    perform private.fail(400, 'invalid_link', 'That document was not found.');
  end if;
  select e.id into v_dupe from public.platform_earnings e
   where e.business_id = p_business_id and e.platform = p_input ->> 'platform'
     and e.period_start = (p_input ->> 'periodStart')::date and e.period_end = (p_input ->> 'periodEnd')::date
     and e.deleted_at is null
   limit 1;
  if v_dupe is not null and not coalesce((p_input ->> 'confirmDuplicate')::boolean, false) then
    perform private.fail(409, 'possible_duplicate', 'A statement for this platform and period already exists.',
      jsonb_build_object('matches', jsonb_build_array(jsonb_build_object('id', v_dupe))));
  end if;
  insert into public.platform_earnings (
    business_id, platform, platform_name, period_start, period_end, gross_earnings, tips, bonuses, fees,
    adjustments, refunds_deductions, payout, payout_date, document_id, notes, client_ref)
  values (
    p_business_id, p_input ->> 'platform', nullif(btrim(p_input ->> 'platformName'), ''),
    (p_input ->> 'periodStart')::date, (p_input ->> 'periodEnd')::date,
    round(coalesce((p_input ->> 'grossEarnings')::numeric, 0), 2), round(coalesce((p_input ->> 'tips')::numeric, 0), 2),
    round(coalesce((p_input ->> 'bonuses')::numeric, 0), 2), round(coalesce((p_input ->> 'fees')::numeric, 0), 2),
    round(coalesce((p_input ->> 'adjustments')::numeric, 0), 2),
    round(coalesce((p_input ->> 'refundsDeductions')::numeric, 0), 2),
    round(coalesce((p_input ->> 'payout')::numeric, 0), 2), (p_input ->> 'payoutDate')::date,
    (p_input ->> 'documentId')::uuid, nullif(btrim(p_input ->> 'notes'), ''), v_ref)
  on conflict on constraint platform_earnings_client_ref_unique do nothing
  returning * into v_row;
  if v_row.id is null then
    select * into v_row from public.platform_earnings e where e.business_id = p_business_id and e.client_ref = v_ref;
    return jsonb_build_object('created', false, 'earning', to_jsonb(v_row));
  end if;
  if v_row.document_id is not null then
    -- The uploaded statement has now been reviewed and turned into a record.
    update public.documents d set status = 'confirmed' where d.id = v_row.document_id;
  end if;
  return jsonb_build_object('created', true, 'earning', to_jsonb(v_row));
end;
$$;

-- Bank deposits that could be this payout: same amount, within 10 days, not already matched.
create function public.platform_payout_matches(p_earning_id uuid)
returns setof public.accounting_transactions
language sql
stable
set search_path = ''
as $$
  select t.*
  from public.platform_earnings e
  join public.accounting_transactions t on t.business_id = e.business_id
  where e.id = p_earning_id and e.deleted_at is null
    and t.kind = 'income' and t.amount = e.payout
    and t.date between coalesce(e.payout_date, e.period_end) - 10 and coalesce(e.payout_date, e.period_end) + 10
    and t.deleted_at is null and t.platform_earning_id is null
  order by abs(t.date - coalesce(e.payout_date, e.period_end));
$$;

create function private.load_earning(p_earning uuid)
returns public.platform_earnings
language plpgsql
set search_path = ''
as $$
declare
  v_earning public.platform_earnings;
begin
  select * into v_earning from public.platform_earnings e where e.id = p_earning and e.deleted_at is null for update;
  if not found or not private.is_member(v_earning.business_id) then
    perform private.fail(404, 'not_found', 'That platform statement was not found.');
  end if;
  perform private.require_role(v_earning.business_id, array['owner', 'editor']);
  return v_earning;
end;
$$;

-- Match a bank deposit to a platform payout. The deposit is then left out of
-- income totals, because the statement already records the gross earnings.
create function public.reconcile_platform_payout(p_earning_id uuid, p_transaction_id uuid, p_force boolean default false)
returns public.platform_earnings
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_earning public.platform_earnings := private.load_earning(p_earning_id);
  v_txn public.accounting_transactions;
begin
  if v_earning.reconciled_transaction_id is not null then
    perform private.fail(409, 'already_matched', 'This statement is already matched to a deposit.');
  end if;
  select * into v_txn from public.accounting_transactions t
   where t.id = p_transaction_id and t.business_id = v_earning.business_id and t.deleted_at is null for update;
  if not found then
    perform private.fail(404, 'not_found', 'That record was not found.');
  end if;
  if v_txn.kind <> 'income' then
    perform private.fail(400, 'invalid', 'Only incoming payments can be matched to a payout.');
  end if;
  if v_txn.platform_earning_id is not null then
    perform private.fail(409, 'already_matched', 'That deposit is already matched to another statement.');
  end if;
  if v_txn.amount <> v_earning.payout and not coalesce(p_force, false) then
    perform private.fail(409, 'amount_mismatch', 'The deposit amount does not equal the payout on the statement.',
      jsonb_build_object('deposit', v_txn.amount, 'payout', v_earning.payout));
  end if;
  perform private.set_via(case when coalesce(p_force, false) then 'platform_earning.reconcile_forced' else 'platform_earning.reconcile' end);
  update public.accounting_transactions t
     set excluded_from_totals = true, exclusion_reason = 'platform_payout', platform_earning_id = v_earning.id
   where t.id = v_txn.id;
  update public.platform_earnings e set reconciled_transaction_id = v_txn.id where e.id = v_earning.id
  returning * into v_earning;
  perform private.set_via(null);
  return v_earning;
end;
$$;

create function public.unreconcile_platform_payout(p_earning_id uuid)
returns public.platform_earnings
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_earning public.platform_earnings := private.load_earning(p_earning_id);
begin
  if v_earning.reconciled_transaction_id is null then
    perform private.fail(400, 'not_matched', 'This statement is not matched.');
  end if;
  perform private.set_via('platform_earning.unreconcile');
  update public.platform_earnings e set reconciled_transaction_id = null where e.id = v_earning.id
  returning * into v_earning;
  update public.accounting_transactions t
     set excluded_from_totals = false, exclusion_reason = null, platform_earning_id = null
   where t.platform_earning_id = v_earning.id and t.business_id = v_earning.business_id;
  perform private.set_via(null);
  return v_earning;
end;
$$;

-- ======================================================================= recurring income and expenses

create function private.next_occurrence(p_date date, p_frequency text)
returns date
language sql
immutable
set search_path = ''
as $$
  select case p_frequency
    when 'weekly' then p_date + 7
    when 'monthly' then (p_date + interval '1 month')::date
    when 'quarterly' then (p_date + interval '3 months')::date
    else (p_date + interval '1 year')::date
  end;
$$;

-- Creates the records that are due up to today (UK date). Runs only when the
-- person asks. Each occurrence has its own clientRef, so running it twice is harmless.
create function public.run_recurring(p_business_id uuid)
returns setof public.accounting_transactions
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := private.london_today();
  v_rule public.recurring_rules;
  v_next date;
  v_guard int;
  v_result jsonb;
begin
  perform private.require_role(p_business_id, array['owner', 'editor']);
  perform private.set_via('recurring.run');
  for v_rule in
    select * from public.recurring_rules r
     where r.business_id = p_business_id and r.active and r.next_date <= v_today
     order by r.created_at
     for update
  loop
    v_next := v_rule.next_date;
    v_guard := 0;
    while v_next <= v_today and (v_rule.end_date is null or v_next <= v_rule.end_date) and v_guard < 120 loop
      v_guard := v_guard + 1;
      v_result := private.write_transaction(
        p_business_id,
        jsonb_build_object(
          'kind', v_rule.kind, 'date', v_next, 'description', v_rule.description, 'category', v_rule.category,
          'amount', v_rule.amount, 'allowable', v_rule.allowable, 'contactId', v_rule.contact_id,
          'clientRef', 'recurring:' || v_rule.id::text || ':' || v_next::text),
        jsonb_build_object('recurring_rule_id', v_rule.id, 'skip_duplicate_check', true));
      if (v_result ->> 'created')::boolean then
        return next jsonb_populate_record(null::public.accounting_transactions, v_result -> 'transaction');
      end if;
      v_next := private.next_occurrence(v_next, v_rule.frequency);
    end loop;
    update public.recurring_rules r
       set next_date = v_next, active = (v_rule.end_date is null or v_next <= v_rule.end_date)
     where r.id = v_rule.id;
  end loop;
  perform private.set_via(null);
  return;
end;
$$;

-- ======================================================================= who may call what

revoke all on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated;

do $$
declare
  f regprocedure;
begin
  for f in
    select p.oid::regprocedure from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in ('find_duplicate_transactions', 'create_transaction', 'confirm_document', 'attach_document',
                        'create_business', 'add_business_member', 'set_member_role', 'remove_business_member',
                        'create_invoice', 'update_invoice', 'duplicate_invoice', 'mark_invoice_sent',
                        'record_invoice_payment', 'void_invoice', 'create_import_batch', 'commit_import',
                        'discard_import', 'create_platform_earning', 'platform_payout_matches',
                        'reconcile_platform_payout', 'unreconcile_platform_payout', 'run_recurring')
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$$;
