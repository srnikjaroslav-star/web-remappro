create table if not exists public.system_settings (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.system_settings enable row level security;

grant select on table public.system_settings to anon, authenticated;
grant insert, update, delete on table public.system_settings to authenticated;
grant select, insert, update, delete on table public.system_settings to service_role;

drop policy if exists system_settings_read on public.system_settings;
create policy system_settings_read on public.system_settings
  for select
  to anon, authenticated
  using (true);

drop policy if exists system_settings_admin_write on public.system_settings;
create policy system_settings_admin_write on public.system_settings
  for all
  to authenticated
  using (lower(coalesce(auth.jwt() ->> 'email', '')) in ('info@remappro.eu', 'srnik.jaroslav@gmail.com'))
  with check (lower(coalesce(auth.jwt() ->> 'email', '')) in ('info@remappro.eu', 'srnik.jaroslav@gmail.com'));

notify pgrst, 'reload schema';
