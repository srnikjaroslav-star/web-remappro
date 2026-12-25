-- Test project only.
-- Removes the mismatched opening rows after the failed editor run.
-- Run this before the successful editor run if the same test database is reused.

delete from public.credit_transactions
where id = 'e1bb262d-33f2-4575-9ec7-e9ebe9081a9b';

delete from public.credit_topups
where stripe_session_id = 'cs_live_agIH3LPHKKF2Plo2cuYjDnV9a9sW5gM3Y7rijiwiHTqYyZhqR68VpC30UP';

update public.credit_accounts
set balance = 0,
    updated_at = now()
where user_id = '0e112f5a-d42a-44c8-b155-730060973b65';
