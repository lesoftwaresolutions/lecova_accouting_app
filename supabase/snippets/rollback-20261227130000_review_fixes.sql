-- Rollback for supabase/migrations/20261227130000_review_fixes.sql.
-- Puts the stage 4/5 rules back exactly. Changes no rows. Run it in the SQL
-- editor (hosted) or with psql (local) only if the review fixes must be undone,
-- and record the rollback in the project's migration history afterwards.

begin;

grant update (kind) on public.documents to authenticated;

create or replace function private.documents_before_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon')
     and old.status = 'confirmed' and (new.status <> 'confirmed' or new.deleted_at is not null) then
    perform private.fail(409, 'bad_state', 'Confirmed documents are kept with their record.');
  end if;
  return new;
end;
$$;

drop policy profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

drop policy self_assessment_select on public.self_assessment_summaries;
drop policy self_assessment_insert on public.self_assessment_summaries;
drop policy self_assessment_update on public.self_assessment_summaries;
create policy self_assessment_select on public.self_assessment_summaries for select to authenticated
  using (profile_id = (select auth.uid()));
create policy self_assessment_insert on public.self_assessment_summaries for insert to authenticated
  with check (profile_id = (select auth.uid()));
create policy self_assessment_update on public.self_assessment_summaries for update to authenticated
  using (profile_id = (select auth.uid())) with check (profile_id = (select auth.uid()));

commit;
