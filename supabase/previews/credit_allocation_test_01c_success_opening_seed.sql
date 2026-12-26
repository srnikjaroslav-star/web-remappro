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
-- Optional seed for a successful opening lot.
-- Requires auth.users.id = 0e112f5a-d42a-44c8-b155-730060973b65.
-- Skip this file when the successful run should only prove the empty-account path.

insert into public.credit_accounts (user_id, balance)
values ('0e112f5a-d42a-44c8-b155-730060973b65', 25)
on conflict (user_id) do update
set balance = 25,
    updated_at = now();

insert into public.credit_topups (
  stripe_session_id, user_id, amount, credits, invoice_number, invoice_sent_at, created_at
) values (
  'cs_live_agIH3LPHKKF2Plo2cuYjDnV9a9sW5gM3Y7rijiwiHTqYyZhqR68VpC30UP',
  '0e112f5a-d42a-44c8-b155-730060973b65',
  25, 25, '20260003', now(), '2026-12-06 12:23:30.382597+00'
)
on conflict (stripe_session_id) do update
set user_id = excluded.user_id,
    amount = excluded.amount,
    credits = excluded.credits,
    invoice_number = excluded.invoice_number;

insert into public.credit_transactions (id, user_id, amount, note, created_at)
values (
  'e1bb262d-33f2-4575-9ec7-e9ebe9081a9b',
  '0e112f5a-d42a-44c8-b155-730060973b65',
  25,
  'Dobitie balíka 25 kreditov',
  '2026-12-06 12:23:30.382597+00'
)
on conflict (id) do update
set amount = 25,
    note = excluded.note;

insert into public.orders (user_id, total_price, status, external_ref, credit_document_ref)
select '0e112f5a-d42a-44c8-b155-730060973b65', 15, 'cancelled', 'RP20260003-01', '20260003'
where not exists (
  select 1 from public.orders where external_ref = 'RP20260003-01'
);

insert into public.orders (user_id, total_price, status, external_ref, credit_document_ref)
select '0e112f5a-d42a-44c8-b155-730060973b65', 25, 'cancelled', 'RP20260003-02', '20260003'
where not exists (
  select 1 from public.orders where external_ref = 'RP20260003-02'
);
