-- Test project only.
-- Recreates the production auth trigger after a public-schema restore.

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

drop trigger if exists on_auth_user_created_credit on auth.users;
create trigger on_auth_user_created_credit
  after insert on auth.users
  for each row execute function public.handle_new_credit_account();
