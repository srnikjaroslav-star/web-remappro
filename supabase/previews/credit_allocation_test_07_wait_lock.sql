-- Test project only.
-- Second concurrent session: wait for the account lock held by the first session.
-- If the wait is shorter than 5 seconds, the lock overlap is not proven.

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

do $$
declare
  started timestamptz;
  finished timestamptz;
  waited numeric;
  locked_user uuid;
begin
  started := clock_timestamp();

  select user_id
    into locked_user
  from public.credit_accounts
  where user_id = current_setting('test.client_id')::uuid
  for update;

  finished := clock_timestamp();
  waited := round(extract(epoch from (finished - started))::numeric, 3);

  raise notice 'wait_started_at=%', started;
  raise notice 'wait_finished_at=%', finished;
  raise notice 'waited_seconds=%', waited;
  raise notice 'locked_user=%', locked_user;

  if locked_user is null then
    raise exception 'LOCK_WAIT_ACCOUNT_MISSING';
  end if;

  if waited < 5 then
    raise exception 'LOCK_WAIT_NOT_PROVEN: waited_seconds=%', waited;
  end if;
end;
$$;

select 'LOCK_WAIT_OK' as status;
