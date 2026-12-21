-- LECOVA stage 3 business-rule tests (pgTAP). Run with: supabase test db
-- Same dummy people as 02_rls: Alice (owner A), Bob (owner B), Carol (viewer A),
-- Dave (editor A), Eve (no business). Everything is rolled back at the end.
begin;
create extension if not exists pgtap with schema extensions;
select plan(101);

-- ------------------------------------------------------------ set-up (as the database owner)
insert into public.beta_invites (email, note) values
  ('carol.viewer@lecova.test', 'dummy'), ('dave.editor@lecova.test', 'dummy'), ('eve.nobody@lecova.test', 'dummy')
  on conflict do nothing;
insert into auth.users (instance_id, id, aud, role, email, raw_user_meta_data, created_at, updated_at, email_confirmed_at) values
  ('00000000-0000-0000-0000-000000000000', '44444444-4444-4444-8444-444444444444', 'authenticated', 'authenticated', 'carol.viewer@lecova.test', '{}', now(), now(), now()),
  ('00000000-0000-0000-0000-000000000000', '55555555-5555-4555-8555-555555555555', 'authenticated', 'authenticated', 'dave.editor@lecova.test', '{}', now(), now(), now()),
  ('00000000-0000-0000-0000-000000000000', '66666666-6666-4666-8666-666666666666', 'authenticated', 'authenticated', 'eve.nobody@lecova.test', '{}', now(), now(), now());
insert into public.business_members (business_id, profile_id, role) values
  ('aaaaaaaa-0000-4000-8000-000000000001', '44444444-4444-4444-8444-444444444444', 'viewer'),
  ('aaaaaaaa-0000-4000-8000-000000000001', '55555555-5555-4555-8555-555555555555', 'editor');
-- An invoice brought in from elsewhere already uses INV-0002.
insert into public.invoices (business_id, invoice_number, issue_date, due_date)
  values ('aaaaaaaa-0000-4000-8000-000000000001', 'INV-0002', '2025-06-01', '2025-06-30');

create temp table t_ids (k text primary key, v uuid);
grant all on t_ids to authenticated, anon;
create function pg_temp.ref(key text) returns uuid language sql as $$ select v from pg_temp.t_ids where k = key $$;
create function pg_temp.affected(statement text) returns int language plpgsql as $$
declare n int;
begin
  execute statement;
  get diagnostics n = row_count;
  return n;
end;
$$;
create function pg_temp.act_as(person uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', person, 'role', 'authenticated')::text, true);
$$;
grant execute on function pg_temp.ref(text), pg_temp.affected(text), pg_temp.act_as(uuid) to authenticated, anon;

set local role authenticated;

-- ============================================================ transactions (Alice)
select pg_temp.act_as('11111111-1111-4111-8111-111111111111');
select is(public.create_transaction('aaaaaaaa-0000-4000-8000-000000000001', '{"kind":"expense","date":"2026-04-05","description":"Dummy tyre","amount":60,"vatAmount":10,"category":"Vehicle repairs and servicing","clientRef":"rule-test-0001"}') ->> 'created',
  'true', 'create_transaction saves a new record');
select is((select tax_year from public.accounting_transactions where client_ref = 'rule-test-0001'), '2025-26', '5 April belongs to the tax year that is ending');
select is((select net_amount from public.accounting_transactions where client_ref = 'rule-test-0001'), 50.00::numeric, 'the net amount is the gross minus VAT');
select is(public.create_transaction('aaaaaaaa-0000-4000-8000-000000000001', '{"kind":"expense","date":"2026-04-05","description":"Dummy tyre","amount":60,"vatAmount":10,"category":"Vehicle repairs and servicing","clientRef":"rule-test-0001"}') ->> 'created',
  'false', 'repeating the same clientRef returns the original record');
select is((select count(*)::int from public.accounting_transactions where client_ref = 'rule-test-0001'), 1, '... and does not save a second copy');
select public.create_transaction('aaaaaaaa-0000-4000-8000-000000000001', '{"kind":"income","date":"2026-04-06","description":"Dummy job","amount":99,"category":"Sales","allowable":true,"clientRef":"rule-test-0002"}');
select is((select tax_year from public.accounting_transactions where client_ref = 'rule-test-0002'), '2026-27', '6 April starts a new tax year');
select is((select allowable from public.accounting_transactions where client_ref = 'rule-test-0002'), false, 'income is never marked as an allowable expense');
select is(public.create_transaction('aaaaaaaa-0000-4000-8000-000000000001', '{"kind":"expense","date":"2025-09-01","description":"Dummy client lunch","amount":45.67,"category":"Business entertainment","clientRef":"rule-test-0003"}') -> 'transaction' ->> 'allowable',
  'false', 'business entertainment is not allowable unless the person says so');
select throws_ok($$ select public.create_transaction('aaaaaaaa-0000-4000-8000-000000000001', '{"kind":"expense","date":"2026-04-07","description":"Tyre again?","amount":60,"category":"Vehicle repairs and servicing"}') $$,
  'PT409', null, 'a likely duplicate (same amount within 3 days) is flagged before saving');
select is(public.create_transaction('aaaaaaaa-0000-4000-8000-000000000001', '{"kind":"expense","date":"2026-04-07","description":"Second tyre","amount":60,"category":"Vehicle repairs and servicing","confirmDuplicate":true}') ->> 'created',
  'true', 'it can still be saved once the person confirms it is separate');
select throws_ok($$ select public.create_transaction('aaaaaaaa-0000-4000-8000-000000000001', '{"kind":"expense","date":"2025-09-02","description":"Bad VAT","amount":10,"vatAmount":11,"category":"Travel"}') $$,
  'PT400', null, 'VAT cannot be more than the gross amount');
select throws_ok($$ select public.create_transaction('aaaaaaaa-0000-4000-8000-000000000001', '{"kind":"expense","date":"2025-09-03","description":"Borrowed van","amount":12,"category":"Travel","vehicleId":"bbbbbbbb-0000-4000-8000-0000000000a1"}') $$,
  'PT400', null, 'a record cannot be linked to another business''s vehicle');
select throws_ok($$ insert into public.accounting_transactions (business_id, kind, date, description, amount, category, excluded_from_totals)
  values ('aaaaaaaa-0000-4000-8000-000000000001', 'income', '2025-09-04', 'Hidden', 500, 'Sales', true) $$, '42501', null, 'records cannot be hidden from the totals directly');
select throws_ok($$ update public.accounting_transactions set invoice_id = null where client_ref = 'rule-test-0001' $$, '42501', null, 'invoice links cannot be set directly');

select pg_temp.act_as('44444444-4444-4444-8444-444444444444');
select throws_ok($$ select public.create_transaction('aaaaaaaa-0000-4000-8000-000000000001', '{"kind":"expense","date":"2025-09-05","description":"Viewer","amount":1,"category":"Travel"}') $$,
  'PT403', null, 'a viewer cannot save records through the function either');
select pg_temp.act_as('22222222-2222-4222-8222-222222222222');
select throws_ok($$ select public.create_transaction('aaaaaaaa-0000-4000-8000-000000000001', '{"kind":"expense","date":"2025-09-05","description":"Bob","amount":1,"category":"Travel"}') $$,
  'PT404', null, 'to Bob, Alice''s business does not exist');

-- ============================================================ invoices (Alice)
select pg_temp.act_as('11111111-1111-4111-8111-111111111111');
insert into pg_temp.t_ids select 'inv1', id from public.create_invoice('aaaaaaaa-0000-4000-8000-000000000001',
  '{"customerName":"Dummy Customer Ltd","issueDate":"2025-07-01","dueDate":"2025-07-31","discount":10,
    "lineItems":[{"description":"Delivery work","quantity":2,"unitPrice":50,"vatRate":20},{"description":"Parking","quantity":1,"unitPrice":30}]}');
select is((select invoice_number from public.invoices where id = pg_temp.ref('inv1')), 'INV-0001', 'the first invoice is numbered INV-0001');
select is((select subtotal from public.invoices where id = pg_temp.ref('inv1')), 130.00::numeric, 'subtotal = 2 x £50 + £30');
select is((select vat_amount from public.invoices where id = pg_temp.ref('inv1')), 18.46::numeric, 'VAT is reduced pro rata by the £10 discount (£20 x 120/130)');
select is((select total from public.invoices where id = pg_temp.ref('inv1')), 138.46::numeric, 'total = £130 - £10 + £18.46');
select is((select line_items -> 0 ->> 'gross' from public.invoices where id = pg_temp.ref('inv1')), '120.00', 'each line keeps its net, VAT and gross');
insert into pg_temp.t_ids select 'inv2', id from public.create_invoice('aaaaaaaa-0000-4000-8000-000000000001',
  '{"customerName":"Dummy Two","issueDate":"2025-07-02","dueDate":"2025-07-30","lineItems":[{"description":"Job","quantity":1,"unitPrice":10}]}');
select is((select invoice_number from public.invoices where id = pg_temp.ref('inv2')), 'INV-0003', 'numbers already used (for example by imported invoices) are skipped');
select throws_ok($$ select public.create_invoice('aaaaaaaa-0000-4000-8000-000000000001', '{"customerName":"X","issueDate":"2025-07-10","dueDate":"2025-07-01","lineItems":[{"description":"Job","quantity":1,"unitPrice":10}]}') $$,
  'PT400', null, 'the due date cannot be before the issue date');
select throws_ok($$ select public.create_invoice('aaaaaaaa-0000-4000-8000-000000000001', '{"customerName":"X","issueDate":"2025-07-01","dueDate":"2025-07-31","discount":500,"lineItems":[{"description":"Job","quantity":1,"unitPrice":10}]}') $$,
  'PT400', null, 'the discount cannot be more than the subtotal');
select throws_ok($$ select public.create_invoice('aaaaaaaa-0000-4000-8000-000000000001', '{"customerName":"X","issueDate":"2025-07-01","dueDate":"2025-07-31","lineItems":[]}') $$,
  'PT400', null, 'an invoice needs at least one line');
select is((select total from public.update_invoice(pg_temp.ref('inv1'), '{"notes":"Thanks (dummy)"}')), 138.46::numeric, 'editing a draft keeps the totals');
select is((select status from public.mark_invoice_sent(pg_temp.ref('inv1'))), 'sent', 'a draft can be marked as sent');
select throws_ok($$ select public.mark_invoice_sent(pg_temp.ref('inv1')) $$, 'PT409', null, 'only drafts can be marked as sent');
select is((select status || ':' || amount_paid from public.record_invoice_payment(pg_temp.ref('inv1'), '{"paidAt":"2025-07-20","amount":50}')),
  'sent:50.00', 'a part payment is recorded and the invoice stays open');
select is((select count(*)::int from public.accounting_transactions where invoice_id = pg_temp.ref('inv1') and kind = 'income' and category = 'Sales'), 1,
  'the payment is saved as income linked to the invoice');
select is((select vat_amount from public.accounting_transactions where invoice_id = pg_temp.ref('inv1')), 6.67::numeric,
  'the income carries its share of the VAT (£18.46 x 50/138.46)');
select throws_ok($$ select public.record_invoice_payment(pg_temp.ref('inv1'), '{"paidAt":"2025-07-21","amount":100}') $$, 'PT400', null, 'a payment cannot be more than the balance');
select throws_ok($$ select public.update_invoice(pg_temp.ref('inv1'), '{"notes":"changed"}') $$, 'PT409', null, 'a part-paid invoice cannot be edited');
select throws_ok($$ select public.void_invoice(pg_temp.ref('inv1')) $$, 'PT409', null, 'a part-paid invoice cannot be voided');
select is((select status || ':' || paid_at from public.record_invoice_payment(pg_temp.ref('inv1'), '{"paidAt":"2025-07-25"}')),
  'paid:2025-07-25', 'paying the balance closes the invoice');
select throws_ok($$ select public.record_invoice_payment(pg_temp.ref('inv1'), '{"paidAt":"2025-07-26","amount":1}') $$, 'PT409', null, 'a paid invoice takes no more payments');
insert into pg_temp.t_ids select 'dup', id from public.duplicate_invoice(pg_temp.ref('inv1'));
select is((select status || ':' || amount_paid || ':' || (duplicated_from_id = pg_temp.ref('inv1')) from public.invoices where id = pg_temp.ref('dup')),
  'draft:0.00:true', 'duplicating makes a new unpaid draft that points to the original');
select is((select invoice_number from public.invoices where id = pg_temp.ref('dup')), 'INV-0004', 'the copy gets the next free number');
select is((select status from public.void_invoice(pg_temp.ref('dup'))), 'void', 'an unpaid invoice can be voided');
select pg_temp.act_as('44444444-4444-4444-8444-444444444444');
select throws_ok($$ select public.create_invoice('aaaaaaaa-0000-4000-8000-000000000001', '{"customerName":"X","issueDate":"2025-07-01","dueDate":"2025-07-31","lineItems":[{"description":"Job","quantity":1,"unitPrice":10}]}') $$,
  'PT403', null, 'a viewer cannot create invoices');
select pg_temp.act_as('22222222-2222-4222-8222-222222222222');
select throws_ok($$ select public.mark_invoice_sent(pg_temp.ref('inv2')) $$, 'PT404', null, 'Bob cannot touch Alice''s invoices');

-- ============================================================ business set-up (Eve)
select pg_temp.act_as('66666666-6666-4666-8666-666666666666');
select is((select type || ':' || financial_year_start_day from public.create_business('{"name":"Eve Dummy Ltd","type":"limited_company"}')),
  'limited_company:1', 'a new company''s financial year starts on the 1st by default');
select is((select count(*)::int from public.business_members where profile_id = '66666666-6666-4666-8666-666666666666' and role = 'owner'), 1, 'the person who creates a business becomes its owner');
select count(*) from (select public.create_business(jsonb_build_object('name', 'Eve dummy ' || g)) from generate_series(1, 4) g) made;
select throws_ok($$ select public.create_business('{"name":"Sixth"}') $$, 'PT400', null, 'the beta allows up to five businesses per account');

-- ============================================================ team members
select pg_temp.act_as('11111111-1111-4111-8111-111111111111');
select is((select role from public.add_business_member('aaaaaaaa-0000-4000-8000-000000000001', 'Eve.Nobody@lecova.test', 'viewer')), 'viewer',
  'the owner can add an existing account as a viewer');
select pg_temp.act_as('66666666-6666-4666-8666-666666666666');
select is((select count(*)::int from public.businesses where id = 'aaaaaaaa-0000-4000-8000-000000000001'), 1, 'the new member can now see the business');
select pg_temp.act_as('55555555-5555-4555-8555-555555555555');
select throws_ok($$ select public.add_business_member('aaaaaaaa-0000-4000-8000-000000000001', 'bob.trader@lecova.test', 'editor') $$, 'PT403', null, 'an editor cannot add people');
select pg_temp.act_as('11111111-1111-4111-8111-111111111111');
select throws_ok($$ select public.add_business_member('aaaaaaaa-0000-4000-8000-000000000001', 'nobody@example.test', 'viewer') $$, 'PT404', null, 'only existing accounts can be added');
select throws_ok($$ select public.add_business_member('aaaaaaaa-0000-4000-8000-000000000001', 'eve.nobody@lecova.test', 'viewer') $$, 'PT409', null, 'the same person cannot be added twice');
select throws_ok($$ select public.add_business_member('aaaaaaaa-0000-4000-8000-000000000001', 'bob.trader@lecova.test', 'owner') $$, 'PT400', null, 'nobody can be added as a second owner');
select is((select role from public.set_member_role('aaaaaaaa-0000-4000-8000-000000000001', '66666666-6666-4666-8666-666666666666', 'editor')), 'editor', 'the owner can change a member''s role');
select throws_ok($$ select public.set_member_role('aaaaaaaa-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'viewer') $$, 'PT409', null, 'the owner''s own role cannot be changed');
select lives_ok($$ select public.remove_business_member('aaaaaaaa-0000-4000-8000-000000000001', '66666666-6666-4666-8666-666666666666') $$, 'the owner can remove a member');
select throws_ok($$ select public.remove_business_member('aaaaaaaa-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111') $$, 'PT409', null, 'the owner cannot be removed');
select pg_temp.act_as('66666666-6666-4666-8666-666666666666');
select is((select count(*)::int from public.businesses where id = 'aaaaaaaa-0000-4000-8000-000000000001'), 0, 'once removed, the person can no longer see the business');

-- ============================================================ receipts (Alice)
select pg_temp.act_as('11111111-1111-4111-8111-111111111111');
reset role; -- recording the file directly stands in for register_document, which 04_storage tests
with d as (insert into public.documents (business_id, filename, mime_type, size_bytes, sha256, storage_key)
           values ('aaaaaaaa-0000-4000-8000-000000000001', 'helmet.jpg', 'image/jpeg', 2000, repeat('c', 64), 'aaaaaaaa-0000-4000-8000-000000000001/helmet') returning id)
insert into pg_temp.t_ids select 'doc1', id from d;
set local role authenticated;
select is(public.confirm_document(pg_temp.ref('doc1'), '{"date":"2025-08-01","description":"Dummy helmet","supplier":"Dummy Shop","category":"Equipment and delivery gear","amount":35.5}') -> 'document' ->> 'status',
  'confirmed', 'confirming a receipt saves the record and marks the document confirmed');
select is((select document_id = pg_temp.ref('doc1') and source = 'Dummy Shop' from public.accounting_transactions where client_ref = 'document:' || pg_temp.ref('doc1')), true,
  'the record links back to the receipt and its supplier');
select throws_ok($$ select public.confirm_document(pg_temp.ref('doc1'), '{"date":"2025-08-01","description":"Again","category":"Travel","amount":1}') $$, 'PT409', null, 'a receipt cannot be saved as a record twice');

-- ============================================================ bank statement import (Alice)
reset role; -- recording the file directly stands in for register_document, which 04_storage tests
with d as (insert into public.documents (business_id, filename, mime_type, size_bytes, sha256, storage_key, kind)
           values ('aaaaaaaa-0000-4000-8000-000000000001', 'statement.csv', 'text/csv', 900, repeat('d', 64), 'aaaaaaaa-0000-4000-8000-000000000001/statement', 'bank_statement') returning id)
insert into pg_temp.t_ids select 'doc2', id from d;
set local role authenticated;
insert into pg_temp.t_ids select 'batch', id from public.create_import_batch('aaaaaaaa-0000-4000-8000-000000000001', jsonb_build_object(
  'documentId', pg_temp.ref('doc2'), 'sourceType', 'csv', 'rows', '[
    {"date":"2025-07-05","description":"PHONE MOUNT","moneyOut":19.99},
    {"date":"2025-08-10","description":"UBER EATS PAYOUT","moneyIn":250.00,"suggestedCategory":"Platform earnings"},
    {"date":"2025-08-11","description":"FUEL STATION","moneyOut":30.00,"suggestedCategory":"Vehicle fuel and charging"},
    {"date":"2025-08-11","description":"FUEL STATION","moneyOut":30.00,"suggestedCategory":"Vehicle fuel and charging"},
    {"description":"NO DATE ROW","moneyOut":5}]'::jsonb));
select is((select row_count from public.import_batches where id = pg_temp.ref('batch')), 5, 'all statement rows are kept for review');
select is((select decision || ':' || duplicate_reason from public.import_rows where batch_id = pg_temp.ref('batch') and row_index = 0),
  'skip:Same amount and date as an existing record', 'a row matching an existing record is set aside as a duplicate');
select is((select issues @> '["Identical to another row in this statement (may be genuine)"]' from public.import_rows where batch_id = pg_temp.ref('batch') and row_index = 3), true,
  'a row repeated within the statement is flagged but not dropped');
select is((select count(*)::int from public.accounting_transactions where date between '2025-08-10' and '2025-08-11'), 0, 'nothing is added to the records before the person approves');
select throws_ok($$ update public.import_rows set money_in = 1 where batch_id = pg_temp.ref('batch') and row_index = 1 $$, '42501', null, 'amounts read from the statement cannot be edited');
select is(pg_temp.affected($$ update public.import_rows set decision = 'import' where batch_id = pg_temp.ref('batch') and row_index in (1, 2, 4) $$), 3, 'the person chooses which rows to import');
select throws_ok($$ select public.commit_import(pg_temp.ref('batch')) $$, 'PT400', null, 'approved rows without a date or category are refused');
select pg_temp.affected($$ update public.import_rows set decision = 'skip' where batch_id = pg_temp.ref('batch') and row_index in (3, 4) $$);
select is(public.commit_import(pg_temp.ref('batch')) ->> 'created', '2', 'committing creates one record per approved row');
select is((select payment_method from public.accounting_transactions t join public.import_rows r on r.transaction_id = t.id where r.batch_id = pg_temp.ref('batch') and r.row_index = 1),
  'platform_payout', 'a delivery platform deposit is recognised');
select is((select status from public.import_batches where id = pg_temp.ref('batch')), 'imported', 'the import is closed once every row is decided');
select is(public.commit_import(pg_temp.ref('batch')) ->> 'created', '0', 'committing again creates nothing new');
select throws_ok($$ update public.import_rows set category = 'Travel' where batch_id = pg_temp.ref('batch') and row_index = 2 $$, 'PT409', null, 'imported rows can no longer be changed');
select throws_ok($$ select public.discard_import(pg_temp.ref('batch')) $$, 'PT409', null, 'an import already in the records cannot be discarded');
select throws_ok($$ select public.create_import_batch('aaaaaaaa-0000-4000-8000-000000000001', jsonb_build_object('documentId', pg_temp.ref('doc2'), 'sourceType', 'csv', 'rows', '[]'::jsonb)) $$,
  'PT409', null, 'the same statement file cannot be imported twice');
select pg_temp.act_as('44444444-4444-4444-8444-444444444444');
select throws_ok($$ select public.commit_import(pg_temp.ref('batch')) $$, 'PT403', null, 'a viewer cannot import');

-- ============================================================ delivery platform earnings (Alice)
select pg_temp.act_as('11111111-1111-4111-8111-111111111111');
insert into pg_temp.t_ids select 'pe1', (public.create_platform_earning('aaaaaaaa-0000-4000-8000-000000000001',
  '{"platform":"uber_eats","periodStart":"2025-08-04","periodEnd":"2025-08-10","grossEarnings":260,"tips":10,"fees":20,"payout":250,"payoutDate":"2025-08-10"}') -> 'earning' ->> 'id')::uuid;
insert into pg_temp.t_ids select 'deposit', t.id from public.accounting_transactions t join public.import_rows r on r.transaction_id = t.id
  where r.batch_id = pg_temp.ref('batch') and r.row_index = 1;
select is((select tax_year from public.platform_earnings where id = pg_temp.ref('pe1')), '2025-26', 'the statement''s tax year comes from its period end');
select throws_ok($$ select public.create_platform_earning('aaaaaaaa-0000-4000-8000-000000000001', '{"platform":"uber_eats","periodStart":"2025-08-04","periodEnd":"2025-08-10","grossEarnings":260,"payout":250}') $$,
  'PT409', null, 'the same platform and period twice is flagged as a likely duplicate');
select is((select array_agg(id) from public.platform_payout_matches(pg_temp.ref('pe1'))), array[pg_temp.ref('deposit')], 'the imported £250 Uber Eats deposit is offered as the match');
select is((select reconciled_transaction_id from public.reconcile_platform_payout(pg_temp.ref('pe1'), pg_temp.ref('deposit'))), pg_temp.ref('deposit'), 'the deposit can be matched to the payout');
select is((select excluded_from_totals from public.accounting_transactions where id = pg_temp.ref('deposit')), true, 'the matched deposit is not counted as income a second time');
select throws_ok($$ update public.accounting_transactions set deleted_at = now() where id = pg_temp.ref('deposit') $$, 'PT409', null, 'a matched deposit cannot be deleted');
select throws_ok($$ update public.platform_earnings set deleted_at = now() where id = pg_temp.ref('pe1') $$, 'PT409', null, 'a matched statement cannot be deleted');
select throws_ok($$ select public.reconcile_platform_payout(pg_temp.ref('pe1'), pg_temp.ref('deposit')) $$, 'PT409', null, 'a statement cannot be matched twice');
select is((select reconciled_transaction_id from public.unreconcile_platform_payout(pg_temp.ref('pe1'))), null, 'a match can be undone');
select is((select excluded_from_totals from public.accounting_transactions where id = pg_temp.ref('deposit')), false, '... and the deposit counts again');
insert into pg_temp.t_ids select 'pe2', (public.create_platform_earning('aaaaaaaa-0000-4000-8000-000000000001',
  '{"platform":"uber_eats","periodStart":"2025-08-11","periodEnd":"2025-08-17","grossEarnings":110,"payout":99}') -> 'earning' ->> 'id')::uuid;
select throws_ok($$ select public.reconcile_platform_payout(pg_temp.ref('pe2'), pg_temp.ref('deposit')) $$, 'PT409', null, 'a deposit of a different amount is not matched automatically');
select is((select reconciled_transaction_id from public.reconcile_platform_payout(pg_temp.ref('pe2'), pg_temp.ref('deposit'), true)), pg_temp.ref('deposit'),
  'it can be matched when the person insists');
select throws_ok($$ update public.platform_earnings set reconciled_transaction_id = null where id = pg_temp.ref('pe2') $$, '42501', null, 'matching cannot be changed directly');

-- ============================================================ recurring items (Alice)
with r as (insert into public.recurring_rules (business_id, kind, description, category, amount, frequency, start_date)
           values ('aaaaaaaa-0000-4000-8000-000000000001', 'expense', 'Dummy phone contract', 'Phone, internet & office costs', 15, 'monthly',
                   (private.london_today() - interval '2 months')::date) returning id)
insert into pg_temp.t_ids select 'rule', id from r;
select is((select next_date = start_date from public.recurring_rules where id = pg_temp.ref('rule')), true, 'a new rule is first due on its start date');
select is((select count(*)::int from public.run_recurring('aaaaaaaa-0000-4000-8000-000000000001')), 3, 'running recurring items creates each one that is due (3 months)');
select is((select count(*)::int from public.run_recurring('aaaaaaaa-0000-4000-8000-000000000001')), 0, 'running again creates nothing new');
select is((select next_date > private.london_today() from public.recurring_rules where id = pg_temp.ref('rule')), true, 'the rule moves on to its next date');
select throws_ok($$ update public.recurring_rules set next_date = '2020-01-01' where id = pg_temp.ref('rule') $$, '42501', null, 'the schedule cannot be changed directly');
with r as (insert into public.recurring_rules (business_id, kind, description, category, amount, frequency, start_date, end_date)
           values ('aaaaaaaa-0000-4000-8000-000000000001', 'expense', 'Dummy cleaning', 'Other allowable costs', 8, 'weekly',
                   private.london_today() - 14, private.london_today() - 7) returning id)
insert into pg_temp.t_ids select 'weekly', id from r;
select is((select count(*)::int from public.run_recurring('aaaaaaaa-0000-4000-8000-000000000001')), 2, 'a weekly rule creates only the dates up to its end date');
select is((select active from public.recurring_rules where id = pg_temp.ref('weekly')), false, 'a rule switches itself off after its end date');

-- ============================================================ audit trail (Alice)
select is((select count(*)::int from public.audit_log where action = 'invoice.update' and details ->> 'via' = 'invoice.payment'), 2, 'each invoice payment is in the audit trail');
select is((select count(*)::int from public.audit_log where action = 'transaction.create' and details ->> 'via' = 'import.commit'
           and profile_id = '11111111-1111-4111-8111-111111111111'), 2, 'records created by an import are logged against the person who imported them');
select is((select details -> 'after' ->> 'status' from public.audit_log where action = 'invoice.update' and details ->> 'via' = 'invoice.void'), 'void', 'the audit trail records what changed');
select is((select count(*)::int from public.audit_log where details::text like '%Dummy tyre%' or details::text like '%Dummy Customer%'), 0, 'the audit trail does not copy descriptions or customer names');
select throws_ok($$ update public.audit_log set action = 'edited' $$, '42501', null, 'the audit trail cannot be edited');
select throws_ok($$ delete from public.audit_log $$, '42501', null, 'the audit trail cannot be deleted');

-- ============================================================ signed out
reset role;
set local role anon;
select throws_ok($$ select public.create_transaction('aaaaaaaa-0000-4000-8000-000000000001', '{}') $$, '42501', null, 'signed-out users cannot call the functions');
select throws_ok($$ select public.create_business('{"name":"Anon"}') $$, '42501', null, 'signed-out users cannot create businesses');
reset role;

select * from finish();
rollback;
