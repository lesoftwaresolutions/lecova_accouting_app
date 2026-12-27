-- LECOVA on Supabase, stage 1: core schema.
--
-- Port of lib/db/src/schema/accounting.ts (Replit PostgreSQL + migration 0001)
-- to a fresh Supabase database. Table and column names are kept so the
-- existing business logic can be moved across with minimal change.
--
-- Deliberate differences from the Replit schema (see docs/SUPABASE_STAGE_1.md):
--   * profiles.id IS the Supabase Auth user id (auth.users.id). The Firebase
--     link column (firebase_uid) is gone.
--   * Allowed values (statuses, kinds, roles, types) and basic ranges are
--     enforced by CHECK constraints, mirroring lib/contracts.
--   * Links between records (vehicle, contact, document, invoice ...) are real
--     foreign keys, and each one also includes business_id, so a record can
--     never point at another business's data.
--   * payslips gains business_id so it can be protected like every other table.
--   * Nothing cascades on delete. Financial records use soft deletes.
--   * Row Level Security is ON for every table, with no policies yet, so the
--     public Supabase API returns nothing until stage 2 adds explicit rules.
--
-- Money is numeric(12,2) pounds, as before.

-- ---------------------------------------------------------------- helpers

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------- identity

create table public.profiles (
  id uuid primary key references auth.users (id) on delete restrict,
  full_name text not null,
  email text,
  business_type text not null default 'sole_trader',
  utr_number text,
  accounting_basis text not null default 'cash',
  tax_year_start text not null default '6 April',
  last_seen_at timestamptz,
  created_at timestamptz not null default now(),
  constraint profiles_business_type_check check (business_type in ('sole_trader', 'limited_company', 'partnership', 'other')),
  constraint profiles_accounting_basis_check check (accounting_basis in ('cash', 'accruals')),
  constraint profiles_full_name_length check (char_length(full_name) between 1 and 200)
);

create table public.businesses (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid references public.profiles (id),
  name text not null,
  type text not null default 'sole_trader',
  vat_registered boolean not null default false,
  vat_number text,
  activities jsonb not null default '[]'::jsonb,
  currency text not null default 'GBP',
  tax_region text not null default 'england_wales_ni',
  accounting_basis text not null default 'cash',
  financial_year_start_month integer not null default 4,
  financial_year_start_day integer not null default 6,
  invoice_prefix text not null default 'INV',
  next_invoice_number integer not null default 1,
  default_payment_terms_days integer not null default 30,
  address text,
  company_number text,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  constraint businesses_name_length check (char_length(name) between 1 and 120),
  constraint businesses_type_check check (type in ('sole_trader', 'limited_company', 'partnership', 'other')),
  constraint businesses_activities_array check (jsonb_typeof(activities) = 'array'),
  constraint businesses_currency_check check (currency = 'GBP'),
  constraint businesses_tax_region_check check (tax_region in ('england_wales_ni', 'scotland')),
  constraint businesses_accounting_basis_check check (accounting_basis in ('cash', 'accruals')),
  constraint businesses_fy_month_check check (financial_year_start_month between 1 and 12),
  constraint businesses_fy_day_check check (financial_year_start_day between 1 and 31),
  constraint businesses_invoice_prefix_check check (invoice_prefix ~ '^[A-Za-z0-9-]{1,12}$'),
  constraint businesses_next_invoice_check check (next_invoice_number >= 1),
  constraint businesses_payment_terms_check check (default_payment_terms_days between 0 and 365)
);

create table public.business_members (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  profile_id uuid not null references public.profiles (id),
  role text not null default 'owner',
  created_at timestamptz not null default now(),
  constraint business_members_unique unique (business_id, profile_id),
  constraint business_members_role_check check (role in ('owner', 'editor', 'viewer'))
);
create index business_members_profile_idx on public.business_members (profile_id);

create table public.beta_invites (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  note text,
  revoked boolean not null default false,
  accepted_at timestamptz,
  created_at timestamptz not null default now(),
  constraint beta_invites_email_unique unique (email),
  -- Stored normalised so the invite check cannot be bypassed by letter case or spaces.
  constraint beta_invites_email_normalised check (email = lower(btrim(email)) and position('@' in email) > 1)
);

-- ---------------------------------------------------------------- contacts and invoices

create table public.clients (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  name text not null,
  email text,
  address text,
  kind text not null default 'customer',
  phone text,
  vat_number text,
  notes text,
  archived boolean not null default false,
  created_at timestamptz default now(),
  constraint clients_id_business_unique unique (id, business_id),
  constraint clients_kind_check check (kind in ('customer', 'supplier', 'both')),
  constraint clients_name_length check (char_length(name) between 1 and 200)
);
create index clients_business_idx on public.clients (business_id);

create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  client_id uuid,
  invoice_number text not null,
  issue_date date not null,
  due_date date not null,
  line_items jsonb not null default '[]'::jsonb,
  subtotal numeric(12, 2) not null default 0,
  vat_amount numeric(12, 2) not null default 0,
  total numeric(12, 2) not null default 0,
  status text not null default 'draft',
  discount numeric(12, 2) not null default 0,
  amount_paid numeric(12, 2) not null default 0,
  paid_at date,
  notes text,
  currency text not null default 'GBP',
  customer_name text,
  customer_email text,
  customer_address text,
  duplicated_from_id uuid,
  income_transaction_id uuid,
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  constraint invoices_business_number_unique unique (business_id, invoice_number),
  constraint invoices_id_business_unique unique (id, business_id),
  -- 'overdue' and 'part_paid' are worked out from dates and payments, never stored.
  constraint invoices_status_check check (status in ('draft', 'sent', 'paid', 'void')),
  constraint invoices_line_items_array check (jsonb_typeof(line_items) = 'array'),
  constraint invoices_amounts_non_negative check (subtotal >= 0 and vat_amount >= 0 and total >= 0 and discount >= 0 and amount_paid >= 0),
  constraint invoices_currency_check check (currency = 'GBP'),
  constraint invoices_client_fk foreign key (client_id, business_id) references public.clients (id, business_id),
  constraint invoices_duplicated_from_fk foreign key (duplicated_from_id, business_id) references public.invoices (id, business_id)
);
create index invoices_business_idx on public.invoices (business_id, issue_date);
create trigger invoices_set_updated_at before update on public.invoices
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------- vehicles and documents

create table public.vehicles (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  name text not null,
  type text not null,
  registration text,
  claim_method text not null default 'undecided',
  business_use_percent integer not null default 100,
  active boolean not null default true,
  notes text,
  created_at timestamptz not null default now(),
  constraint vehicles_id_business_unique unique (id, business_id),
  constraint vehicles_type_check check (type in ('bicycle', 'e_bicycle', 'motorcycle', 'scooter', 'car', 'electric_car', 'van', 'electric_van')),
  constraint vehicles_claim_method_check check (claim_method in ('simplified_mileage', 'actual_costs', 'undecided')),
  constraint vehicles_business_use_check check (business_use_percent between 0 and 100),
  constraint vehicles_name_length check (char_length(name) between 1 and 80)
);
create index vehicles_business_idx on public.vehicles (business_id);

create table public.documents (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  uploaded_by uuid references public.profiles (id),
  kind text not null default 'receipt',
  filename text not null,
  mime_type text not null,
  size_bytes integer not null,
  sha256 text not null,
  storage_key text not null,
  encrypted boolean not null default false,
  status text not null default 'uploaded',
  extraction jsonb,
  extraction_error text,
  transaction_id uuid,
  vehicle_id uuid,
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint documents_business_sha_unique unique (business_id, sha256),
  constraint documents_id_business_unique unique (id, business_id),
  constraint documents_storage_key_unique unique (storage_key),
  constraint documents_kind_check check (kind in ('receipt', 'purchase_invoice', 'bank_statement', 'platform_statement', 'vehicle', 'other')),
  constraint documents_status_check check (status in ('uploaded', 'needs_review', 'confirmed', 'failed', 'discarded')),
  constraint documents_size_check check (size_bytes >= 0),
  constraint documents_sha256_check check (sha256 ~ '^[0-9a-f]{64}$'),
  constraint documents_vehicle_fk foreign key (vehicle_id, business_id) references public.vehicles (id, business_id)
);

-- ---------------------------------------------------------------- transactions and mileage

create table public.accounting_transactions (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  kind text not null,
  date date not null,
  source text,
  description text not null,
  amount numeric(12, 2) not null,
  category text not null,
  allowable boolean not null default true,
  tax_year text not null,
  receipt_url text,
  net_amount numeric(12, 2),
  vat_amount numeric(12, 2),
  vat_rate numeric(5, 2),
  payment_method text,
  contact_id uuid,
  document_id uuid,
  vehicle_id uuid,
  invoice_id uuid,
  recurring_rule_id uuid,
  import_row_id uuid,
  business_use_percent integer not null default 100,
  notes text,
  client_ref text,
  excluded_from_totals boolean not null default false,
  exclusion_reason text,
  platform_earning_id uuid,
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz default now(),
  deleted_at timestamptz,
  constraint transactions_business_client_ref_unique unique (business_id, client_ref),
  constraint transactions_id_business_unique unique (id, business_id),
  constraint transactions_kind_check check (kind in ('income', 'expense')),
  constraint transactions_amount_positive check (amount > 0),
  constraint transactions_vat_check check (vat_amount is null or (vat_amount >= 0 and vat_amount <= amount)),
  constraint transactions_vat_rate_check check (vat_rate is null or vat_rate between 0 and 100),
  constraint transactions_business_use_check check (business_use_percent between 0 and 100),
  constraint transactions_payment_method_check check (payment_method is null or payment_method in ('bank_transfer', 'card', 'cash', 'direct_debit', 'platform_payout', 'other')),
  constraint transactions_tax_year_format check (tax_year ~ '^[0-9]{4}-[0-9]{2}$'),
  constraint transactions_description_length check (char_length(description) between 1 and 240),
  constraint transactions_client_ref_length check (client_ref is null or char_length(client_ref) between 8 and 80),
  constraint transactions_contact_fk foreign key (contact_id, business_id) references public.clients (id, business_id),
  constraint transactions_document_fk foreign key (document_id, business_id) references public.documents (id, business_id),
  constraint transactions_vehicle_fk foreign key (vehicle_id, business_id) references public.vehicles (id, business_id),
  constraint transactions_invoice_fk foreign key (invoice_id, business_id) references public.invoices (id, business_id)
);
create index transactions_business_date_idx on public.accounting_transactions (business_id, date);
create trigger transactions_set_updated_at before update on public.accounting_transactions
  for each row execute function public.set_updated_at();

alter table public.documents
  add constraint documents_transaction_fk foreign key (transaction_id, business_id) references public.accounting_transactions (id, business_id);
alter table public.invoices
  add constraint invoices_income_transaction_fk foreign key (income_transaction_id, business_id) references public.accounting_transactions (id, business_id);

create table public.mileage_logs (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  date date not null,
  purpose text not null,
  miles numeric(12, 2) not null,
  -- Legacy snapshot columns; reports recalculate claims from the tax rules.
  rate_used numeric(6, 2) not null default 0.45,
  amount_claimed numeric(12, 2) not null,
  tax_year text not null,
  vehicle_id uuid,
  is_business boolean not null default true,
  start_location text,
  end_location text,
  odometer_start numeric(12, 1),
  odometer_end numeric(12, 1),
  notes text,
  client_ref text,
  created_at timestamptz default now(),
  deleted_at timestamptz,
  constraint mileage_business_client_ref_unique unique (business_id, client_ref),
  constraint mileage_miles_positive check (miles > 0 and miles <= 5000),
  constraint mileage_amount_non_negative check (amount_claimed >= 0 and rate_used >= 0),
  constraint mileage_odometer_check check (odometer_start is null or odometer_end is null or odometer_end >= odometer_start),
  constraint mileage_tax_year_format check (tax_year ~ '^[0-9]{4}-[0-9]{2}$'),
  constraint mileage_purpose_length check (char_length(purpose) between 1 and 240),
  constraint mileage_vehicle_fk foreign key (vehicle_id, business_id) references public.vehicles (id, business_id)
);
create index mileage_business_date_idx on public.mileage_logs (business_id, date);

-- ---------------------------------------------------------------- bank statement import

create table public.import_batches (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  document_id uuid,
  source_type text not null,
  status text not null default 'review',
  row_count integer not null default 0,
  opening_balance numeric(12, 2),
  closing_balance numeric(12, 2),
  balance_check jsonb,
  warnings jsonb not null default '[]'::jsonb,
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  imported_at timestamptz,
  constraint import_batches_id_business_unique unique (id, business_id),
  constraint import_batches_source_check check (source_type in ('csv', 'xlsx', 'pdf', 'image')),
  constraint import_batches_status_check check (status in ('review', 'imported', 'discarded')),
  constraint import_batches_warnings_array check (jsonb_typeof(warnings) = 'array'),
  constraint import_batches_document_fk foreign key (document_id, business_id) references public.documents (id, business_id)
);
create index import_batches_business_idx on public.import_batches (business_id);

create table public.import_rows (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null,
  business_id uuid not null references public.businesses (id),
  row_index integer not null,
  date date,
  description text not null default '',
  money_in numeric(12, 2),
  money_out numeric(12, 2),
  balance numeric(12, 2),
  confidence numeric(4, 2),
  suggested_category text,
  duplicate_of_transaction_id uuid,
  duplicate_reason text,
  decision text not null default 'pending',
  kind text,
  category text,
  allowable boolean,
  transaction_id uuid,
  raw jsonb,
  issues jsonb not null default '[]'::jsonb,
  constraint import_rows_id_business_unique unique (id, business_id),
  constraint import_rows_decision_check check (decision in ('pending', 'import', 'skip')),
  constraint import_rows_kind_check check (kind is null or kind in ('income', 'expense')),
  constraint import_rows_issues_array check (jsonb_typeof(issues) = 'array'),
  constraint import_rows_batch_fk foreign key (batch_id, business_id) references public.import_batches (id, business_id),
  constraint import_rows_duplicate_fk foreign key (duplicate_of_transaction_id, business_id) references public.accounting_transactions (id, business_id),
  constraint import_rows_transaction_fk foreign key (transaction_id, business_id) references public.accounting_transactions (id, business_id)
);
create index import_rows_batch_idx on public.import_rows (batch_id);
create index import_rows_business_idx on public.import_rows (business_id);

alter table public.accounting_transactions
  add constraint transactions_import_row_fk foreign key (import_row_id, business_id) references public.import_rows (id, business_id);

-- ---------------------------------------------------------------- platforms and recurring items

create table public.platform_earnings (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  platform text not null,
  platform_name text,
  period_start date not null,
  period_end date not null,
  gross_earnings numeric(12, 2) not null default 0,
  tips numeric(12, 2) not null default 0,
  bonuses numeric(12, 2) not null default 0,
  fees numeric(12, 2) not null default 0,
  adjustments numeric(12, 2) not null default 0,
  refunds_deductions numeric(12, 2) not null default 0,
  payout numeric(12, 2) not null default 0,
  payout_date date,
  tax_year text not null,
  document_id uuid,
  reconciled_transaction_id uuid,
  notes text,
  client_ref text,
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint platform_earnings_id_business_unique unique (id, business_id),
  constraint platform_earnings_client_ref_unique unique (business_id, client_ref),
  constraint platform_earnings_platform_check check (platform in ('uber_eats', 'deliveroo', 'just_eat', 'other')),
  constraint platform_earnings_period_check check (period_end >= period_start),
  -- Adjustments may be negative; the other components may not.
  constraint platform_earnings_non_negative check (gross_earnings >= 0 and tips >= 0 and bonuses >= 0 and fees >= 0 and refunds_deductions >= 0 and payout >= 0),
  constraint platform_earnings_tax_year_format check (tax_year ~ '^[0-9]{4}-[0-9]{2}$'),
  constraint platform_earnings_document_fk foreign key (document_id, business_id) references public.documents (id, business_id),
  constraint platform_earnings_transaction_fk foreign key (reconciled_transaction_id, business_id) references public.accounting_transactions (id, business_id)
);
create index platform_earnings_business_idx on public.platform_earnings (business_id, period_start);

alter table public.accounting_transactions
  add constraint transactions_platform_earning_fk foreign key (platform_earning_id, business_id) references public.platform_earnings (id, business_id);

create table public.recurring_rules (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  kind text not null,
  description text not null,
  category text not null,
  amount numeric(12, 2) not null,
  allowable boolean not null default true,
  frequency text not null,
  start_date date not null,
  end_date date,
  next_date date not null,
  contact_id uuid,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  constraint recurring_rules_id_business_unique unique (id, business_id),
  constraint recurring_rules_kind_check check (kind in ('income', 'expense')),
  constraint recurring_rules_frequency_check check (frequency in ('weekly', 'monthly', 'quarterly', 'yearly')),
  constraint recurring_rules_amount_positive check (amount > 0),
  constraint recurring_rules_dates_check check (end_date is null or end_date >= start_date),
  constraint recurring_rules_contact_fk foreign key (contact_id, business_id) references public.clients (id, business_id)
);
create index recurring_rules_business_idx on public.recurring_rules (business_id);

alter table public.accounting_transactions
  add constraint transactions_recurring_rule_fk foreign key (recurring_rule_id, business_id) references public.recurring_rules (id, business_id);

-- ---------------------------------------------------------------- audit log

create table public.audit_log (
  id uuid primary key default gen_random_uuid(),
  business_id uuid references public.businesses (id),
  profile_id uuid references public.profiles (id),
  action text not null,
  entity text not null,
  entity_id text,
  details jsonb,
  created_at timestamptz not null default now()
);
create index audit_log_business_idx on public.audit_log (business_id, created_at);

-- ---------------------------------------------------------------- existing VAT, payroll and summary tables (kept for parity)

create table public.vat_returns (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  period_start date not null,
  period_end date not null,
  output_vat numeric(12, 2) not null default 0,
  input_vat numeric(12, 2) not null default 0,
  net_vat_due numeric(12, 2) not null default 0,
  -- Records the user's own note that they submitted it. LECOVA does not submit to HMRC.
  submitted boolean not null default false,
  constraint vat_returns_period_check check (period_end >= period_start)
);
create index vat_returns_business_idx on public.vat_returns (business_id);

create table public.payroll_employees (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  full_name text not null,
  annual_salary numeric(12, 2) not null default 0,
  ni_number text,
  active boolean not null default true,
  constraint payroll_employees_id_business_unique unique (id, business_id),
  constraint payroll_employees_salary_check check (annual_salary >= 0)
);
create index payroll_employees_business_idx on public.payroll_employees (business_id);

create table public.payroll_runs (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  pay_date date not null,
  period_label text not null,
  status text not null default 'estimate',
  constraint payroll_runs_id_business_unique unique (id, business_id)
);
create index payroll_runs_business_idx on public.payroll_runs (business_id);

create table public.payslips (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id),
  payroll_run_id uuid not null,
  employee_id uuid not null,
  gross_pay numeric(12, 2) not null default 0,
  tax numeric(12, 2) not null default 0,
  ni numeric(12, 2) not null default 0,
  net_pay numeric(12, 2) not null default 0,
  constraint payslips_run_fk foreign key (payroll_run_id, business_id) references public.payroll_runs (id, business_id),
  constraint payslips_employee_fk foreign key (employee_id, business_id) references public.payroll_employees (id, business_id)
);
create index payslips_business_idx on public.payslips (business_id);

create table public.self_assessment_summaries (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles (id),
  tax_year text not null,
  total_turnover numeric(12, 2) not null default 0,
  total_allowable_expenses numeric(12, 2) not null default 0,
  net_profit numeric(12, 2) not null default 0,
  expense_breakdown jsonb not null default '[]'::jsonb,
  generated_at timestamptz not null default now(),
  constraint self_assessment_tax_year_format check (tax_year ~ '^[0-9]{4}-[0-9]{2}$')
);
create index self_assessment_profile_idx on public.self_assessment_summaries (profile_id);

-- Reference data (shared by everyone; not business data).
create table public.categories (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  hmrc_box text,
  is_disallowable boolean not null default false
);

-- ---------------------------------------------------------------- Row Level Security: on everywhere, nothing allowed yet

do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end;
$$;
