-- Test project only. Read-only.
-- After the intentional failure, allocation objects must still be absent.

select
  to_regclass('public.credit_lots') as credit_lots,
  to_regclass('public.credit_order_allocations') as credit_order_allocations,
  to_regclass('public.credit_order_numbers') as credit_order_numbers,
  exists(
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'credit_transactions'
      and column_name = 'topup_session_id'
  ) as topup_session_id,
  exists(
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'allocate_credit_spend'
  ) as allocate_credit_spend;

select user_id, balance
from public.credit_accounts
where user_id = '0e112f5a-d42a-44c8-b155-730060973b65';
