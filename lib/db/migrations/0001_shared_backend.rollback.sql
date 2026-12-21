-- LECOVA rollback for migration 0001.
-- WARNING: this removes the tables and columns added by 0001, INCLUDING any data
-- written to them after the migration (invoices fields, vehicles, documents
-- metadata, imports, platform earnings, audit log...). Take a pg_dump first.
-- Original baseline tables, columns and rows are not touched.
BEGIN;
DROP TABLE IF EXISTS audit_log, beta_invites, business_members, import_rows, import_batches,
  documents, platform_earnings, recurring_rules, vehicles;
DROP INDEX IF EXISTS invoices_business_number_unique, mileage_business_client_ref_unique,
  transactions_business_client_ref_unique, transactions_business_date_idx;
ALTER TABLE profiles DROP CONSTRAINT IF EXISTS profiles_firebase_uid_unique;
ALTER TABLE profiles DROP COLUMN IF EXISTS firebase_uid, DROP COLUMN IF EXISTS email, DROP COLUMN IF EXISTS last_seen_at;
ALTER TABLE businesses DROP COLUMN IF EXISTS activities, DROP COLUMN IF EXISTS currency, DROP COLUMN IF EXISTS tax_region,
  DROP COLUMN IF EXISTS accounting_basis, DROP COLUMN IF EXISTS financial_year_start_month,
  DROP COLUMN IF EXISTS financial_year_start_day, DROP COLUMN IF EXISTS invoice_prefix,
  DROP COLUMN IF EXISTS next_invoice_number, DROP COLUMN IF EXISTS default_payment_terms_days,
  DROP COLUMN IF EXISTS address, DROP COLUMN IF EXISTS company_number, DROP COLUMN IF EXISTS is_demo;
ALTER TABLE clients DROP COLUMN IF EXISTS kind, DROP COLUMN IF EXISTS phone, DROP COLUMN IF EXISTS vat_number,
  DROP COLUMN IF EXISTS notes, DROP COLUMN IF EXISTS archived, DROP COLUMN IF EXISTS created_at;
ALTER TABLE invoices DROP COLUMN IF EXISTS discount, DROP COLUMN IF EXISTS amount_paid, DROP COLUMN IF EXISTS paid_at,
  DROP COLUMN IF EXISTS notes, DROP COLUMN IF EXISTS currency, DROP COLUMN IF EXISTS customer_name,
  DROP COLUMN IF EXISTS customer_email, DROP COLUMN IF EXISTS customer_address, DROP COLUMN IF EXISTS duplicated_from_id,
  DROP COLUMN IF EXISTS income_transaction_id, DROP COLUMN IF EXISTS created_at, DROP COLUMN IF EXISTS updated_at;
ALTER TABLE mileage_logs DROP COLUMN IF EXISTS vehicle_id, DROP COLUMN IF EXISTS is_business, DROP COLUMN IF EXISTS start_location,
  DROP COLUMN IF EXISTS end_location, DROP COLUMN IF EXISTS odometer_start, DROP COLUMN IF EXISTS odometer_end,
  DROP COLUMN IF EXISTS notes, DROP COLUMN IF EXISTS client_ref, DROP COLUMN IF EXISTS created_at, DROP COLUMN IF EXISTS deleted_at;
ALTER TABLE accounting_transactions DROP COLUMN IF EXISTS net_amount, DROP COLUMN IF EXISTS vat_amount, DROP COLUMN IF EXISTS vat_rate,
  DROP COLUMN IF EXISTS payment_method, DROP COLUMN IF EXISTS contact_id, DROP COLUMN IF EXISTS document_id,
  DROP COLUMN IF EXISTS vehicle_id, DROP COLUMN IF EXISTS invoice_id, DROP COLUMN IF EXISTS recurring_rule_id,
  DROP COLUMN IF EXISTS import_row_id, DROP COLUMN IF EXISTS business_use_percent, DROP COLUMN IF EXISTS notes,
  DROP COLUMN IF EXISTS client_ref, DROP COLUMN IF EXISTS excluded_from_totals, DROP COLUMN IF EXISTS exclusion_reason,
  DROP COLUMN IF EXISTS platform_earning_id, DROP COLUMN IF EXISTS created_by, DROP COLUMN IF EXISTS updated_at,
  DROP COLUMN IF EXISTS deleted_at;
COMMIT;
