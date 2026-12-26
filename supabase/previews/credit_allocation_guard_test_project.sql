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
