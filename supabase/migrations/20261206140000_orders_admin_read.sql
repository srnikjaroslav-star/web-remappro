-- Portal admins can read and manage every credit order.
-- Existing client policies stay in place. RLS is not turned on by this migration.

drop policy if exists orders_admin_select on public.orders;
create policy orders_admin_select
  on public.orders
  for select
  to authenticated
  using (
    lower(coalesce(auth.jwt() ->> 'email', '')) in ('info@remappro.eu', 'srnik.jaroslav@gmail.com')
    or lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin'
  );

drop policy if exists orders_admin_update on public.orders;
create policy orders_admin_update
  on public.orders
  for update
  to authenticated
  using (
    lower(coalesce(auth.jwt() ->> 'email', '')) in ('info@remappro.eu', 'srnik.jaroslav@gmail.com')
    or lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin'
  )
  with check (
    lower(coalesce(auth.jwt() ->> 'email', '')) in ('info@remappro.eu', 'srnik.jaroslav@gmail.com')
    or lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin'
  );

drop policy if exists orders_admin_delete on public.orders;
create policy orders_admin_delete
  on public.orders
  for delete
  to authenticated
  using (
    lower(coalesce(auth.jwt() ->> 'email', '')) in ('info@remappro.eu', 'srnik.jaroslav@gmail.com')
    or lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) = 'admin'
  );
