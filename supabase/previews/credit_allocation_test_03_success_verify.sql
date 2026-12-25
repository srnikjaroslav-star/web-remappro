-- Test project only. Read-only after a successful editor run.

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
  ) as topup_session_id;

select user_id, invoice_number, credits, remaining, source_kind
from public.credit_lots
order by created_at, id;

select
  a.user_id,
  a.balance,
  coalesce(sum(l.remaining), 0) as lot_remaining
from public.credit_accounts a
left join public.credit_lots l on l.user_id = a.user_id
group by a.user_id, a.balance
order by a.user_id;

select display_number, series, serial
from public.credit_order_numbers
order by series, serial;
