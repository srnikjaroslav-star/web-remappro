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
