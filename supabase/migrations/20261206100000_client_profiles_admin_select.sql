-- Portal admins can read every login profile for the Clients tab.
-- Clients still read only their own row. Does not touch public.clients.

drop policy if exists client_profiles_admin_select on public.client_profiles;
create policy client_profiles_admin_select
  on public.client_profiles
  for select
  to authenticated
  using (
    lower(coalesce(auth.jwt() ->> 'email', '')) in ('info@remappro.eu', 'srnik.jaroslav@gmail.com')
    or lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin'
  );
