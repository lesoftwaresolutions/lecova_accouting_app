-- LECOVA stage 5: the invite-only beta, administrators, and storage clean-up.
--
-- Replaces checkInvite / requireAdmin in artifacts/api-server/src/middlewares/auth.ts:
--  * Sign-up is refused unless the email has an active beta invite or is an
--    administrator email (Supabase Auth "before user created" hook).
--  * Access is re-checked on every request, as in Express: revoking an invite
--    immediately removes access to all business data, without deleting anything.
--  * Administrators (ADMIN_EMAILS in Express) are listed in
--    private.admin_emails. That table can only be changed with SQL by the
--    project owner (Supabase dashboard SQL editor), never through the API.
--    An administrator's email must be confirmed.

-- ======================================================================= administrators

create table private.admin_emails (
  email text primary key,
  note text,
  created_at timestamptz not null default now(),
  constraint admin_emails_normalised check (email = lower(btrim(email)) and position('@' in email) > 1)
);
revoke all on private.admin_emails from public, anon, authenticated;

create function private.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from auth.users u
    join private.admin_emails a on a.email = lower(btrim(u.email))
    where u.id = (select auth.uid()) and u.email_confirmed_at is not null
  );
$$;

-- Signed in, email confirmed, and either invited (not revoked) or an administrator.
create function private.has_access()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from auth.users u
    where u.id = (select auth.uid())
      and u.email_confirmed_at is not null
      and (exists (select 1 from public.beta_invites i where i.email = lower(btrim(u.email)) and not i.revoked)
           or exists (select 1 from private.admin_emails a where a.email = lower(btrim(u.email))))
  );
$$;

-- ======================================================================= access checks now include the invite

create or replace function private.is_member(target_business uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.has_access() and exists (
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
  select private.has_access() and exists (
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
  select private.has_access() and exists (
    select 1
    from public.business_members mine
    join public.business_members theirs on theirs.business_id = mine.business_id
    where mine.profile_id = (select auth.uid()) and theirs.profile_id = other_profile
  );
$$;

create or replace function private.require_role(p_business uuid, p_roles text[])
returns void
language plpgsql
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    perform private.fail(401, 'not_signed_in', 'Sign in to continue.');
  end if;
  if not private.has_access() then
    perform private.fail(403, 'not_invited', 'LECOVA is in an invite-only beta and this account does not have access.');
  end if;
  if p_business is null or not private.is_member(p_business) then
    perform private.fail(404, 'not_found', 'That business was not found.');
  end if;
  if not private.has_role(p_business, p_roles) then
    perform private.fail(403, 'forbidden', 'Your role in this business does not allow this.');
  end if;
end;
$$;

-- create_business does not go through require_role; check access here instead.
create function private.businesses_before_insert()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (select auth.uid()) is not null and not private.has_access() then
    perform private.fail(403, 'not_invited', 'LECOVA is in an invite-only beta and this account does not have access.');
  end if;
  return new;
end;
$$;
create trigger businesses_before_insert before insert on public.businesses
  for each row execute function private.businesses_before_insert();

-- ======================================================================= sign-up hook

-- Called by Supabase Auth before any account is created (email sign-up,
-- invite links, or any sign-in provider added later).
create function public.hook_before_user_created(event jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(event -> 'user' ->> 'email'));
begin
  if v_email is not null and v_email <> '' and (
       exists (select 1 from public.beta_invites i where i.email = v_email and not i.revoked)
       or exists (select 1 from private.admin_emails a where a.email = v_email)) then
    return '{}'::jsonb;
  end if;
  return jsonb_build_object('error', jsonb_build_object(
    'http_code', 403,
    'message', 'LECOVA is in an invite-only beta and this email has not been invited yet.'));
end;
$$;
revoke all on function public.hook_before_user_created(jsonb) from public, anon, authenticated;
grant execute on function public.hook_before_user_created(jsonb) to supabase_auth_admin;

-- The invite is marked accepted when the account is created (Express did this on first sign-in).
create function private.mark_invite_accepted()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.beta_invites i set accepted_at = now() where i.email = new.email and i.accepted_at is null;
  return new;
end;
$$;
create trigger profiles_mark_invite_accepted after insert on public.profiles
  for each row execute function private.mark_invite_accepted();

-- ======================================================================= what the signed-in person may do

-- Lets the apps explain why someone sees nothing (for example, a revoked invite).
create function public.my_access()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'signedIn', (select auth.uid()) is not null,
    'emailConfirmed', coalesce((select u.email_confirmed_at is not null from auth.users u where u.id = (select auth.uid())), false),
    'hasAccess', private.has_access(),
    'isAdmin', private.is_admin());
$$;

-- ======================================================================= administrators: beta invites

create function private.require_admin()
returns void
language plpgsql
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    perform private.fail(401, 'not_signed_in', 'Sign in to continue.');
  end if;
  if not private.is_admin() then
    perform private.fail(403, 'forbidden', 'Only LECOVA beta administrators can do that.');
  end if;
end;
$$;

create function public.admin_list_invites()
returns setof public.beta_invites
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_admin();
  return query select * from public.beta_invites i order by i.created_at desc;
end;
$$;

-- Inviting does not send an email. The person signs up at the LECOVA site
-- with this address; the sign-up hook then lets them in.
create function public.admin_invite(p_email text, p_note text default null)
returns public.beta_invites
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(p_email));
  v_invite public.beta_invites;
begin
  perform private.require_admin();
  if v_email is null or char_length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    perform private.fail(400, 'invalid', 'Enter a valid email address.');
  end if;
  if char_length(p_note) > 200 then
    perform private.fail(400, 'invalid', 'The note can be up to 200 characters.');
  end if;
  insert into public.beta_invites (email, note) values (v_email, nullif(btrim(p_note), ''))
  on conflict on constraint beta_invites_email_unique
    do update set revoked = false, note = coalesce(excluded.note, public.beta_invites.note)
  returning * into v_invite;
  return v_invite;
end;
$$;

create function public.admin_revoke_invite(p_invite_id uuid)
returns public.beta_invites
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invite public.beta_invites;
begin
  perform private.require_admin();
  update public.beta_invites i set revoked = true where i.id = p_invite_id returning * into v_invite;
  if v_invite.id is null then
    perform private.fail(404, 'not_found', 'That invite was not found.');
  end if;
  return v_invite;
end;
$$;

create trigger audit_beta_invites after insert or update or delete on public.beta_invites
  for each row execute function private.audit_row('beta_invite');

-- ======================================================================= storage clean-up (service role only)

-- Files in the documents bucket that no document record points to, older
-- than the given age. Used by the cleanup-uploads Edge Function. These are
-- uploads that were never recorded: duplicates of a file the business already
-- had, an app closed mid-upload, or the earlier copy of a discarded file that
-- was uploaded again. They are never part of the accounts.
create function public.orphaned_document_uploads(p_older_than interval default interval '7 days', p_limit int default 500)
returns setof text
language sql
stable
security definer
set search_path = ''
as $$
  select o.name
  from storage.objects o
  where o.bucket_id = 'documents'
    and o.created_at < now() - greatest(p_older_than, interval '1 day')
    and not exists (select 1 from public.documents d where d.storage_key = o.name)
  order by o.created_at
  limit least(greatest(p_limit, 1), 1000);
$$;

-- ======================================================================= who may call what

revoke all on function private.is_admin(), private.has_access(), private.businesses_before_insert(),
  private.mark_invite_accepted(), private.require_admin() from public, anon;
grant execute on function private.is_admin(), private.has_access(), private.businesses_before_insert(),
  private.mark_invite_accepted(), private.require_admin() to authenticated;

revoke all on function public.my_access(), public.admin_list_invites(), public.admin_invite(text, text),
  public.admin_revoke_invite(uuid), public.orphaned_document_uploads(interval, int) from public, anon;
grant execute on function public.my_access(), public.admin_list_invites(), public.admin_invite(text, text),
  public.admin_revoke_invite(uuid) to authenticated;
revoke execute on function public.orphaned_document_uploads(interval, int) from authenticated;
grant execute on function public.orphaned_document_uploads(interval, int) to service_role;
