-- Read-only preview of the approved opening lot.
-- Does not insert, update, or delete.
-- The migration inserts this lot only when the source rows still match.

select
  a.user_id,
  a.balance as account_balance,
  25.00 as opening_lot_credits,
  '20260003' as invoice_number,
  t.id as source_tx_id,
  u.stripe_session_id,
  case
    when a.balance = 25.00
     and t.amount = 25.00
     and u.invoice_number = '20260003'
     and u.credits = 25.00
     and t.created_at = u.created_at
    then 'schválená počiatočná dávka sedí'
    else 'zdroj sa zmenil, migrácia sa má zrušiť'
  end as preview_status
from public.credit_accounts a
join public.credit_transactions t
  on t.id = 'e1bb262d-33f2-4575-9ec7-e9ebe9081a9b'
 and t.user_id = a.user_id
join public.credit_topups u
  on u.stripe_session_id = 'cs_live_agIH3LPHKKF2Plo2cuYjDnV9a9sW5gM3Y7rijiwiHTqYyZhqR68VpC30UP'
 and u.user_id = a.user_id
where a.user_id = '0e112f5a-d42a-44c8-b155-730060973b65';

select
  a.user_id,
  a.balance as account_balance,
  0::numeric as opening_lot_credits
from public.credit_accounts a
where a.user_id <> '0e112f5a-d42a-44c8-b155-730060973b65'
order by a.user_id;
