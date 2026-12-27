-- LECOVA on Supabase, stage 1: a profile for every Supabase Auth user.
--
-- Replaces the API's "create a profile on first sign-in" step. Runs inside
-- the database when Supabase Auth creates or changes a user, so the profile
-- id always equals the auth user id. Who may sign up (invite-only beta) is
-- decided in stage 5; this trigger only mirrors the account.

create or replace function public.handle_auth_user_created()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  display_name text := nullif(btrim(coalesce(new.raw_user_meta_data ->> 'full_name', '')), '');
begin
  insert into public.profiles (id, email, full_name)
  values (
    new.id,
    lower(new.email),
    left(coalesce(display_name, split_part(coalesce(new.email, ''), '@', 1), 'LECOVA user'), 200)
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

create or replace function public.handle_auth_user_email_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.profiles set email = lower(new.email) where id = new.id;
  return new;
end;
$$;

-- These run only from the triggers below; nobody may call them directly.
revoke all on function public.handle_auth_user_created() from public, anon, authenticated;
revoke all on function public.handle_auth_user_email_changed() from public, anon, authenticated;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_auth_user_created();

create trigger on_auth_user_email_changed
  after update of email on auth.users
  for each row when (old.email is distinct from new.email)
  execute function public.handle_auth_user_email_changed();
