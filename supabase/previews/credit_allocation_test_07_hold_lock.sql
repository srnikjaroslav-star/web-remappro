-- Test project only.
-- First concurrent session: lock the client account and hold the transaction.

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

begin;

select pg_backend_pid() as holder_pid;

select user_id, balance
from public.credit_accounts
where user_id = current_setting('test.client_id')::uuid
for update;

select clock_timestamp() as lock_held_at;

select pg_sleep(8);

select clock_timestamp() as lock_released_at;

commit;
