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
