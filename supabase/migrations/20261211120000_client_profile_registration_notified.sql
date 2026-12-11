-- One Telegram registration notice per profile.
-- Existing rows stay untouched: the new stamp defaults to null and is not backfilled.

alter table public.client_profiles
  add column if not exists registration_notified_at timestamptz;

create or replace function public.claim_registration_notice(p_user_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  claimed uuid;
  has_id boolean;
  has_user_id boolean;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'FORBIDDEN';
  end if;

  if p_user_id is null then
    return false;
  end if;

  select exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'client_profiles'
      and column_name = 'id'
  ) into has_id;

  select exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'client_profiles'
      and column_name = 'user_id'
  ) into has_user_id;

  if has_id then
    execute
      'update public.client_profiles
          set registration_notified_at = now()
        where id = $1
          and registration_notified_at is null
        returning id'
      into claimed
      using p_user_id;
  elsif has_user_id then
    execute
      'update public.client_profiles
          set registration_notified_at = now()
        where user_id = $1
          and registration_notified_at is null
        returning user_id'
      into claimed
      using p_user_id;
  else
    return false;
  end if;

  return claimed is not null;
end;
$$;

revoke all on function public.claim_registration_notice(uuid) from public, anon, authenticated;
grant execute on function public.claim_registration_notice(uuid) to service_role;
