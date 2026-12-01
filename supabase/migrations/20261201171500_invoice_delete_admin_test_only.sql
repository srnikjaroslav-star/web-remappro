create or replace function public.delete_test_credit_package_invoice(p_stripe_session_id text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  topup public.credit_topups%rowtype;
  client_name text;
  current_balance numeric(10, 2);
  reversed numeric(10, 2) := 0;
  next_balance numeric(10, 2);
  invoice_year integer;
  remaining integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'FORBIDDEN';
  end if;

  if p_stripe_session_id is null or btrim(p_stripe_session_id) = '' then
    raise exception 'INVALID_SESSION';
  end if;

  select *
    into topup
  from public.credit_topups
  where stripe_session_id = p_stripe_session_id
  for update;

  if not found then
    return jsonb_build_object('deleted', false, 'reason', 'missing');
  end if;

  client_name := nullif(btrim(coalesce(topup.company, '')), '');
  if client_name is null then
    client_name := nullif(btrim(coalesce(topup.account_name, '')), '');
  end if;
  if client_name is distinct from 'Admin Test' then
    raise exception 'NOT_TEST_DOCUMENT';
  end if;

  if coalesce(topup.amount, 0) = 0
     and coalesce(topup.credits, 0) > 0
     and topup.user_id is not null then
    select balance
      into current_balance
    from public.credit_accounts
    where user_id = topup.user_id
    for update;

    if found then
      reversed := least(round(coalesce(topup.credits, 0), 2), round(coalesce(current_balance, 0), 2));
      if reversed > 0 then
        next_balance := round(current_balance - reversed, 2);
        update public.credit_accounts
        set balance = next_balance,
            updated_at = now()
        where user_id = topup.user_id;

        insert into public.credit_transactions (user_id, amount, note)
        values (
          topup.user_id,
          -reversed,
          'Zmazanie testovacieho dokladu ' || coalesce(nullif(btrim(topup.invoice_number), ''), topup.stripe_session_id)
        );
      end if;
    end if;
  end if;

  delete from public.credit_topups
  where stripe_session_id = p_stripe_session_id;

  if topup.invoice_number ~ '^[0-9]{4}[0-9]{4}$' then
    invoice_year := left(topup.invoice_number, 4)::integer;
    perform pg_advisory_xact_lock(hashtext('remappro-document-invoice-' || invoice_year::text)::bigint);
    remaining := public.highest_accounting_serial('invoice', invoice_year);
    insert into public.accounting_number_counters (kind, year, last_serial)
    values ('invoice', invoice_year, remaining)
    on conflict (kind, year) do update
      set last_serial = excluded.last_serial;
  end if;

  return jsonb_build_object(
    'deleted', true,
    'invoice_number', topup.invoice_number,
    'credits_reversed', reversed
  );
end;
$$;

revoke all on function public.delete_test_credit_package_invoice(text) from public, anon, authenticated;
grant execute on function public.delete_test_credit_package_invoice(text) to service_role;
