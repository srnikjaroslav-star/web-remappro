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

-- Operational rollback after real allocation writes.
-- Apply only after an explicit later approval. This file is not executed now.
-- Restore the previous RPC bodies from
-- supabase/previews/credit_order_allocations_restore_rpcs.sql
-- Keep credit_lots, credit_order_allocations, and
-- credit_transactions.topup_session_id. Live allocations stay.
--
-- Dropping those tables is allowed only before any live allocation write,
-- and only after another explicit approval.
