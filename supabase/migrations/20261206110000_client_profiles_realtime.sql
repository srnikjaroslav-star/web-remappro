-- Admin Clients tab reads visit counts from client_profiles as they are written.
-- Full replica identity keeps the updated address in the realtime payload.
-- Does not change public.clients or its publication membership.

alter table public.client_profiles replica identity full;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1
       from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'client_profiles'
     ) then
    alter publication supabase_realtime add table public.client_profiles;
  end if;
end $$;
