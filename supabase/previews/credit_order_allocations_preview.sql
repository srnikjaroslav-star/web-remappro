-- Read-only preview. Does not insert, update, or delete.
-- Old history is not backfilled. A top-up ledger row currently has no
-- topup_session_id, so it cannot be joined to exactly one credit_topups row.

select
  o.id as order_id,
  o.user_id,
  o.created_at,
  o.status,
  o.total_price,
  o.external_ref,
  o.credit_document_ref
from public.orders o
order by o.created_at, o.id;

select
  t.id as transaction_id,
  t.user_id,
  t.created_at,
  t.amount,
  t.note,
  t.order_id,
  count(u.stripe_session_id) as matching_topups_same_user_and_amount
from public.credit_transactions t
left join public.credit_topups u
  on u.user_id = t.user_id
 and round(coalesce(u.credits, u.amount), 2) = round(t.amount, 2)
where t.amount > 0
  and t.note like 'Dobitie balíka%'
group by t.id, t.user_id, t.created_at, t.amount, t.note, t.order_id
order by t.created_at, t.id;
