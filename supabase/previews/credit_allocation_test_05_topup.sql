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
-- Replace the UUID with the first seeded test client.

select set_config('request.jwt.claim.role', 'service_role', false);
select set_config('request.jwt.claims', '{"role":"service_role"}', false);

select public.apply_credit_topup(
  '00000000-0000-4000-8000-00000000000a'::uuid,
  25,
  'cs_test_alloc_topup_25',
  'pi_test_alloc_topup_25',
  25,
  'Testovacia firma',
  'Test Client A',
  'alloc-a@example.test',
  true,
  true,
  now()
) as topup;

select public.claim_credit_package_invoice('cs_test_alloc_topup_25') as invoice;

select user_id, balance
from public.credit_accounts
where user_id = '00000000-0000-4000-8000-00000000000a';

select source_kind, invoice_number, credits, remaining, topup_session_id
from public.credit_lots
where user_id = '00000000-0000-4000-8000-00000000000a'
order by created_at, id;

select id, amount, note, topup_session_id
from public.credit_transactions
where user_id = '00000000-0000-4000-8000-00000000000a'
order by created_at, id;
