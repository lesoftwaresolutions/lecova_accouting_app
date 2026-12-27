-- Review fixes (PR #1 review, 2026-12-27). Rules only: no table, column or
-- row is added, changed or removed. Rollback: supabase/snippets/rollback-20261227130000_review_fixes.sql
--
-- 1. A document's status can no longer be set freely through the API.
--    Signed-in users may only:
--      * discard a document that is not confirmed (the apps' "Discard"), or
--      * mark it confirmed when a record really points to it: a transaction
--        whose document is this one (confirm_document, attach_document) or a
--        delivery-platform statement made from it (create_platform_earning).
--    Reading results, imports and uploads still set the status through their
--    own database functions, which this rule does not affect.
-- 2. A document's kind (receipt, bank statement, ...) is fixed once the file
--    has been checked, so a bank statement cannot be relabelled as a receipt.
-- 3. Someone whose beta invite was revoked can no longer change their own
--    profile or read and write Self Assessment summaries, as for business data.

-- ======================================================================= 1 and 2: documents

revoke update (kind) on public.documents from authenticated;

create or replace function private.documents_before_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon') then
    if old.status = 'confirmed' and (new.status <> 'confirmed' or new.deleted_at is not null) then
      perform private.fail(409, 'bad_state', 'Confirmed documents are kept with their record.');
    end if;
    if new.status is distinct from old.status then
      if new.status = 'discarded' then
        null; -- allowed for any document that is not confirmed (checked above)
      elsif new.status = 'confirmed' then
        if not exists (select 1 from public.accounting_transactions t
                        where t.id = new.transaction_id and t.business_id = new.business_id and t.document_id = new.id)
           and not exists (select 1 from public.platform_earnings e
                            where e.business_id = new.business_id and e.document_id = new.id) then
          perform private.fail(409, 'bad_state', 'A document is confirmed by saving it as a record.');
        end if;
      else
        perform private.fail(409, 'bad_state', 'That change to the document''s status is not allowed.');
      end if;
    end if;
  end if;
  return new;
end;
$$;

-- ======================================================================= 3: revoked invites

drop policy profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles for update to authenticated
  using (id = (select auth.uid()) and private.has_access())
  with check (id = (select auth.uid()) and private.has_access());

drop policy self_assessment_select on public.self_assessment_summaries;
drop policy self_assessment_insert on public.self_assessment_summaries;
drop policy self_assessment_update on public.self_assessment_summaries;
create policy self_assessment_select on public.self_assessment_summaries for select to authenticated
  using (profile_id = (select auth.uid()) and private.has_access());
create policy self_assessment_insert on public.self_assessment_summaries for insert to authenticated
  with check (profile_id = (select auth.uid()) and private.has_access());
create policy self_assessment_update on public.self_assessment_summaries for update to authenticated
  using (profile_id = (select auth.uid()) and private.has_access())
  with check (profile_id = (select auth.uid()) and private.has_access());
