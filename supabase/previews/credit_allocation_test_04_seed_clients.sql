-- Test project only.
-- Replace the two UUID placeholders with Auth users created in the test project.
-- Do not use production passwords. Do not run on production.

-- :client_a  first test client
-- :client_b  second test client

insert into public.credit_accounts (user_id, balance)
values
  ('00000000-0000-4000-8000-00000000000a', 0),
  ('00000000-0000-4000-8000-00000000000b', 0)
on conflict (user_id) do nothing;

select user_id, balance
from public.credit_accounts
where user_id in (
  '00000000-0000-4000-8000-00000000000a',
  '00000000-0000-4000-8000-00000000000b'
)
order by user_id;
