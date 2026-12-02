-- Admin portal refreshes issued credit-top-up documents from postgres changes.
-- Full replica identity keeps invoice_number available for the select policy on delete.

alter table public.credit_topups replica identity full;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1
       from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'credit_topups'
     ) then
    alter publication supabase_realtime add table public.credit_topups;
  end if;
end $$;
