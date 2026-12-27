-- Guard for writing preview scripts.
-- The PowerShell wrapper sets remappro.project_ref in the same session.
-- If the value is missing or is not REMAPPRO-TEST, stop before any write.

do $$
declare
  project_ref text := nullif(current_setting('remappro.project_ref', true), '');
begin
  if project_ref is distinct from 'dfeyurjwcwuvngmsfhym' then
    raise exception 'REFUSED_NOT_TEST_PROJECT: expected dfeyurjwcwuvngmsfhym, got %',
      coalesce(project_ref, '<unset>');
  end if;
end;
$$;

-- Test project only.
-- Refunds the latest spent credit order of the first test client.
-- Replace the UUID if the seed file uses real test Auth ids.

select set_config('request.jwt.claim.role', 'service_role', false);
select set_config('request.jwt.claims', '{"role":"service_role"}', false);

with target as (
  select o.id
  from public.orders o
  join public.credit_order_allocations a on a.order_id = o.id
  where o.user_id = '00000000-0000-4000-8000-00000000000a'
    and a.status = 'spent'
  order by o.created_at desc
  limit 1
)
select public.refund_order_credits(target.id) as refund, target.id as order_id
from target;

update public.orders
set status = 'cancelled'
where id = (
  select o.id
  from public.orders o
  join public.credit_order_allocations a on a.order_id = o.id
  where o.user_id = '00000000-0000-4000-8000-00000000000a'
  order by o.created_at desc
  limit 1
);

select user_id, balance
from public.credit_accounts
where user_id = '00000000-0000-4000-8000-00000000000a';

select a.status, a.credits, a.invoice_number, a.refund_tx_id, o.external_ref, o.status as order_status
from public.credit_order_allocations a
join public.orders o on o.id = a.order_id
where a.user_id = '00000000-0000-4000-8000-00000000000a'
order by a.alloc_seq;

select remaining, credits, invoice_number
from public.credit_lots
where user_id = '00000000-0000-4000-8000-00000000000a'
order by created_at, id;
