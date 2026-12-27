-- Test project only. Read-only.
-- Every credit account balance must equal the sum of lot remainings.

select
  a.user_id,
  a.balance,
  coalesce(sum(l.remaining), 0) as lot_remaining,
  case
    when round(a.balance, 2) = round(coalesce(sum(l.remaining), 0), 2)
      then 'ok'
    else 'mismatch'
  end as status
from public.credit_accounts a
left join public.credit_lots l on l.user_id = a.user_id
group by a.user_id, a.balance
order by a.user_id;
