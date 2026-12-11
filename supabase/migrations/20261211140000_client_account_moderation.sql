-- Account moderation for the admin Clients tab.
-- New columns stay null on existing rows. No backfill and no rewrite of other data.

alter table public.client_profiles
  add column if not exists moderation_status text,
  add column if not exists moderation_until timestamptz,
  add column if not exists moderation_scope text,
  add column if not exists moderation_reason text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'client_profiles_moderation_status_check'
  ) then
    alter table public.client_profiles
      add constraint client_profiles_moderation_status_check
      check (moderation_status is null or moderation_status in ('active', 'limited', 'closed'));
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'client_profiles_moderation_scope_check'
  ) then
    alter table public.client_profiles
      add constraint client_profiles_moderation_scope_check
      check (moderation_scope is null or moderation_scope in ('orders', 'orders_credits'));
  end if;
end $$;

create or replace function public.protect_client_moderation()
returns trigger
language plpgsql
as $$
begin
  if coalesce(auth.role(), '') = 'service_role' then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    new.moderation_status := old.moderation_status;
    new.moderation_until := old.moderation_until;
    new.moderation_scope := old.moderation_scope;
    new.moderation_reason := old.moderation_reason;
  else
    new.moderation_status := null;
    new.moderation_until := null;
    new.moderation_scope := null;
    new.moderation_reason := null;
  end if;
  return new;
end;
$$;

drop trigger if exists protect_client_moderation on public.client_profiles;
create trigger protect_client_moderation
  before insert or update on public.client_profiles
  for each row execute function public.protect_client_moderation();

notify pgrst, 'reload schema';
