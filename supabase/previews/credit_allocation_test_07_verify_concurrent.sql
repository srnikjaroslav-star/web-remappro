-- Test project only. Read-only.
-- After two concurrent 15 KR orders against a 25 KR balance:
-- one order remains, one call failed, balance is 10, one spent allocation exists.

select user_id, balance
from public.credit_accounts
where user_id = '00000000-0000-4000-8000-00000000000a';

select id, total_price, status, external_ref
from public.orders
where user_id = '00000000-0000-4000-8000-00000000000a'
order by created_at, id;

select status, credits, invoice_number
from public.credit_order_allocations
where user_id = '00000000-0000-4000-8000-00000000000a'
order by alloc_seq;

select count(*) as spent_orders
from public.orders
where user_id = '00000000-0000-4000-8000-00000000000a'
  and status <> 'cancelled';
