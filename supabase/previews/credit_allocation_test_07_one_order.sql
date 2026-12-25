-- Test project only.
-- One connection of the concurrent pair.
-- The wrapper sets client_id and amount before this file.

select set_config('request.jwt.claim.role', 'service_role', false);
select set_config('request.jwt.claims', '{"role":"service_role"}', false);

select public.pay_with_credits(
  current_setting('test.client_id')::uuid,
  current_setting('test.amount')::numeric,
  'Test Client A',
  'alloc-a@example.test',
  'Fiat',
  'Ducato',
  'Diesel',
  '2020',
  'EDC',
  '[]',
  null,
  'concurrent test',
  true
) as payload;
