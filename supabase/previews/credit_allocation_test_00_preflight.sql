-- Test project only. Read-only.
-- Do not run on production.

select current_database() as database_name, current_user as db_user;

select
  to_regclass('public.credit_accounts') as credit_accounts,
  to_regclass('public.credit_transactions') as credit_transactions,
  to_regclass('public.credit_topups') as credit_topups,
  to_regclass('public.orders') as orders,
  to_regclass('public.accounting_number_counters') as accounting_number_counters,
  to_regclass('public.credit_lots') as credit_lots,
  to_regclass('public.credit_order_allocations') as credit_order_allocations,
  to_regclass('public.credit_order_numbers') as credit_order_numbers;

select
  exists(select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'next_accounting_number') as next_accounting_number,
  exists(select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'highest_accounting_serial') as highest_accounting_serial,
  exists(select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'accounting_number_taken') as accounting_number_taken,
  exists(select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'handle_new_credit_account') as handle_new_credit_account,
  exists(select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'auth' and p.proname = 'role') as auth_role;

select t.tgname
from pg_trigger t
join pg_class c on c.oid = t.tgrelid
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'auth'
  and c.relname = 'users'
  and not t.tgisinternal
order by 1;
