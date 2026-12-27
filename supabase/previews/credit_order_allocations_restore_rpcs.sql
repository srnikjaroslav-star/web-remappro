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

-- Restore snapshot of production RPC bodies captured read-only on 2026-12-25.
-- Apply only after an explicit later approval.
-- After real operation this restore keeps allocation tables in place.
-- This file is not executed now.

CREATE OR REPLACE FUNCTION public.apply_credit_topup(p_user_id uuid, p_amount numeric, p_stripe_session_id text, p_payment_intent_id text DEFAULT NULL::text, p_credits numeric DEFAULT NULL::numeric, p_company text DEFAULT NULL::text, p_account_name text DEFAULT NULL::text, p_account_email text DEFAULT NULL::text, p_terms_consent boolean DEFAULT false, p_declaration_consent boolean DEFAULT false, p_consented_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  current_balance numeric(10, 2);
  next_balance numeric(10, 2);
  amount numeric(10, 2);
  credits_to_add numeric(10, 2);
  intent text;
  topup_ref text;
  consented timestamptz;
  company_value text;
  name_value text;
  email_value text;
  summary text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'FORBIDDEN';
  end if;

  amount := round(coalesce(p_amount, 0), 2);
  intent := nullif(btrim(coalesce(p_payment_intent_id, '')), '');

  if p_user_id is null or amount <= 0 or amount > 100000 then
    raise exception 'INVALID_AMOUNT';
  end if;

  if p_stripe_session_id is null or left(p_stripe_session_id, 3) <> 'cs_' then
    raise exception 'INVALID_SESSION';
  end if;

  perform pg_advisory_xact_lock(hashtext('remappro-credit-topup-' || p_stripe_session_id));

  if exists (
    select 1
    from public.credit_topups
    where stripe_session_id = p_stripe_session_id
       or (intent is not null and payment_intent_id = intent)
  ) then
    select balance
      into current_balance
    from public.credit_accounts
    where user_id = p_user_id;

    return jsonb_build_object(
      'balance', current_balance,
      'credited', false,
      'user_id', p_user_id,
      'amount', amount
    );
  end if;

  select pack.credits
    into credits_to_add
  from (
    values
      (25.00::numeric, 25.00::numeric),
      (50.00, 50.00),
      (100.00, 100.00),
      (285.00, 300.00),
      (450.00, 500.00),
      (850.00, 1000.00)
  ) as pack(price, credits)
  where pack.price = amount;

  if credits_to_add is null then
    raise exception 'INVALID_AMOUNT';
  end if;

  if p_credits is not null and round(p_credits, 2) <> credits_to_add then
    raise exception 'INVALID_AMOUNT';
  end if;

  if p_terms_consent is not true or p_declaration_consent is not true then
    raise exception 'CONSENT_REQUIRED';
  end if;

  topup_ref := 'DB-' || upper(right(regexp_replace(p_stripe_session_id, '[^A-Za-z0-9]', '', 'g'), 12));
  consented := coalesce(p_consented_at, now());
  company_value := nullif(btrim(coalesce(p_company, '')), '');
  name_value := nullif(btrim(coalesce(p_account_name, '')), '');
  email_value := nullif(lower(btrim(coalesce(p_account_email, ''))), '');
  summary := format(
    'Súhlas a vyhlásenie odberateľa (dobitie %s): účet %s, firma %s, potvrdené dňa %s. Odberateľ elektronicky potvrdil obchodné podmienky a vyhlásenie o použití úpravy výhradne na off-road, motorsport alebo export.',
    topup_ref,
    coalesce(email_value, name_value, '—'),
    coalesce(company_value, '—'),
    to_char(consented at time zone 'Europe/Bratislava', 'DD.MM.YYYY HH24:MI')
  );

  insert into public.credit_accounts (user_id, balance)
  values (p_user_id, 0)
  on conflict (user_id) do nothing;

  select balance
    into current_balance
  from public.credit_accounts
  where user_id = p_user_id
  for update;

  if not found then
    raise exception 'NO_ACCOUNT';
  end if;

  next_balance := round(current_balance + credits_to_add, 2);

  update public.credit_accounts
  set balance = next_balance,
      updated_at = now()
  where user_id = p_user_id;

  insert into public.credit_transactions (user_id, amount, note)
  values (
    p_user_id,
    credits_to_add,
    'Dobitie balíka ' || trim(to_char(credits_to_add, 'FM999999')) || ' kreditov'
  );

  insert into public.credit_topups (
    stripe_session_id,
    payment_intent_id,
    user_id,
    amount,
    credits,
    company,
    account_name,
    account_email,
    terms_consent,
    declaration_consent,
    consented_at,
    topup_ref,
    consent_summary
  ) values (
    p_stripe_session_id,
    intent,
    p_user_id,
    amount,
    credits_to_add,
    company_value,
    name_value,
    email_value,
    true,
    true,
    consented,
    topup_ref,
    summary
  );

  return jsonb_build_object(
    'balance', next_balance,
    'credited', true,
    'user_id', p_user_id,
    'amount', amount,
    'credits', credits_to_add,
    'topup_ref', topup_ref
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.apply_admin_test_credit_topup(p_user_id uuid, p_credits numeric, p_session_id text, p_company text DEFAULT NULL::text, p_account_name text DEFAULT NULL::text, p_account_email text DEFAULT NULL::text, p_terms_consent boolean DEFAULT false, p_declaration_consent boolean DEFAULT false, p_consented_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  current_balance numeric(10, 2);
  next_balance numeric(10, 2);
  credits_to_add numeric(10, 2);
  topup_ref text;
  consented timestamptz;
  company_value text;
  name_value text;
  email_value text;
  summary text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'FORBIDDEN';
  end if;

  if p_user_id is null then
    raise exception 'NOT_AUTHENTICATED';
  end if;

  if p_session_id is null or left(p_session_id, 10) <> 'cs_admtest' then
    raise exception 'INVALID_SESSION';
  end if;

  credits_to_add := round(coalesce(p_credits, 0), 2);
  if credits_to_add not in (25.00, 50.00, 100.00, 300.00, 500.00, 1000.00) then
    raise exception 'INVALID_AMOUNT';
  end if;

  if p_terms_consent is not true or p_declaration_consent is not true then
    raise exception 'CONSENT_REQUIRED';
  end if;

  perform pg_advisory_xact_lock(hashtext('remappro-credit-topup-' || p_session_id));

  if exists (
    select 1
    from public.credit_topups
    where stripe_session_id = p_session_id
  ) then
    select balance
      into current_balance
    from public.credit_accounts
    where user_id = p_user_id;

    return jsonb_build_object(
      'balance', current_balance,
      'credited', false,
      'user_id', p_user_id,
      'amount', 0,
      'credits', credits_to_add
    );
  end if;

  topup_ref := 'DB-' || upper(right(regexp_replace(p_session_id, '[^A-Za-z0-9]', '', 'g'), 12));
  consented := coalesce(p_consented_at, now());
  company_value := nullif(btrim(coalesce(p_company, '')), '');
  name_value := nullif(btrim(coalesce(p_account_name, '')), '');
  email_value := nullif(lower(btrim(coalesce(p_account_email, ''))), '');
  summary := format(
    'Súhlas a vyhlásenie odberateľa (dobitie %s, admin test TEST100, platba 0,00 €): účet %s, firma %s, potvrdené dňa %s. Odberateľ elektronicky potvrdil obchodné podmienky a vyhlásenie o použití úpravy výhradne na off-road, motorsport alebo export.',
    topup_ref,
    coalesce(email_value, name_value, '—'),
    coalesce(company_value, '—'),
    to_char(consented at time zone 'Europe/Bratislava', 'DD.MM.YYYY HH24:MI')
  );

  insert into public.credit_accounts (user_id, balance)
  values (p_user_id, 0)
  on conflict (user_id) do nothing;

  select balance
    into current_balance
  from public.credit_accounts
  where user_id = p_user_id
  for update;

  if not found then
    raise exception 'NO_ACCOUNT';
  end if;

  next_balance := round(current_balance + credits_to_add, 2);

  update public.credit_accounts
  set balance = next_balance,
      updated_at = now()
  where user_id = p_user_id;

  insert into public.credit_transactions (user_id, amount, note)
  values (
    p_user_id,
    credits_to_add,
    'Dobitie balíka ' || trim(to_char(credits_to_add, 'FM999999')) || ' kreditov'
  );

  insert into public.credit_topups (
    stripe_session_id,
    payment_intent_id,
    user_id,
    amount,
    credits,
    company,
    account_name,
    account_email,
    terms_consent,
    declaration_consent,
    consented_at,
    topup_ref,
    consent_summary
  ) values (
    p_session_id,
    null,
    p_user_id,
    0,
    credits_to_add,
    company_value,
    name_value,
    email_value,
    true,
    true,
    consented,
    topup_ref,
    summary
  );

  return jsonb_build_object(
    'balance', next_balance,
    'credited', true,
    'user_id', p_user_id,
    'amount', 0,
    'credits', credits_to_add,
    'topup_ref', topup_ref
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.claim_credit_package_invoice(p_stripe_session_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  topup public.credit_topups%rowtype;
  invoice_year integer;
  number text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'FORBIDDEN';
  end if;

  if p_stripe_session_id is null or left(p_stripe_session_id, 3) <> 'cs_' then
    raise exception 'INVALID_SESSION';
  end if;

  select *
    into topup
  from public.credit_topups
  where stripe_session_id = p_stripe_session_id
  for update;

  if not found then
    return jsonb_build_object('claimed', false, 'reason', 'missing');
  end if;

  if topup.invoice_sent_at is not null then
    return jsonb_build_object('claimed', false, 'reason', 'sent', 'invoice_number', topup.invoice_number);
  end if;

  number := nullif(btrim(coalesce(topup.invoice_number, '')), '');
  if number is null then
    invoice_year := extract(year from (now() at time zone 'Europe/Bratislava'))::integer;
    number := public.next_accounting_number('invoice', invoice_year);
  end if;

  update public.credit_topups
  set invoice_number = number,
      invoice_sent_at = now()
  where stripe_session_id = p_stripe_session_id;

  return jsonb_build_object(
    'claimed', true,
    'invoice_number', number,
    'user_id', topup.user_id,
    'amount', topup.amount,
    'credits', topup.credits,
    'company', topup.company,
    'account_name', topup.account_name,
    'account_email', topup.account_email,
    'consented_at', topup.consented_at,
    'topup_ref', topup.topup_ref,
    'consent_summary', topup.consent_summary,
    'notified_at', topup.notified_at
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.pay_with_credits(p_user_id uuid, p_amount numeric, p_customer_name text, p_customer_email text, p_car_brand text, p_car_model text, p_fuel_type text, p_year text, p_ecu_type text, p_service_type text, p_file_url text, p_customer_note text, p_legal_consent boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  current_balance numeric(10, 2);
  next_balance numeric(10, 2);
  new_order_id uuid;
  new_order_number text;
  engine_value text;
  stored_note text;
  note_line text;
  service_json jsonb;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'FORBIDDEN';
  end if;

  if p_user_id is null then
    raise exception 'NOT_AUTHENTICATED';
  end if;

  if p_amount is null or p_amount <= 0 then
    raise exception 'INVALID_AMOUNT';
  end if;

  select balance
    into current_balance
  from public.credit_accounts
  where user_id = p_user_id
  for update;

  if not found then
    raise exception 'NO_ACCOUNT';
  end if;

  if current_balance < p_amount then
    raise exception 'INSUFFICIENT_CREDITS';
  end if;

  next_balance := current_balance - p_amount;

  update public.credit_accounts
  set balance = next_balance,
      updated_at = now()
  where user_id = p_user_id;

  new_order_number := 'RP-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));

  if exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'orders'
      and column_name = 'vehicle_brand'
  ) then
    engine_value := null;
    stored_note := '';
    if nullif(p_customer_note, '') is not null then
      for note_line in
        select btrim(item)
        from unnest(string_to_array(p_customer_note, E'\n')) as item
      loop
        if engine_value is null and note_line ~* '^Motor:\s*\S' then
          engine_value := nullif(btrim(regexp_replace(note_line, '^Motor:\s*', '', 'i')), '');
        elsif note_line <> '' and note_line !~* '^RP-[A-Z0-9]+$' then
          stored_note := case
            when stored_note = '' then note_line
            else stored_note || E'\n' || note_line
          end;
        end if;
      end loop;
    end if;
    stored_note := new_order_number || case when stored_note = '' then '' else E'\n' || stored_note end;

    if left(btrim(coalesce(p_service_type, '')), 1) = '[' then
      service_json := p_service_type::jsonb;
    else
      service_json := '[]'::jsonb;
    end if;

    insert into public.orders (
      user_id,
      vehicle_brand,
      vehicle_model,
      vehicle_year,
      engine,
      ecu,
      fuel,
      services,
      total_price,
      status,
      file_url,
      note
    ) values (
      p_user_id,
      nullif(btrim(p_car_brand), ''),
      nullif(btrim(p_car_model), ''),
      nullif(btrim(p_year), ''),
      engine_value,
      nullif(btrim(p_ecu_type), ''),
      nullif(btrim(p_fuel_type), ''),
      service_json::json,
      p_amount,
      'pending',
      nullif(btrim(p_file_url), ''),
      stored_note
    )
    returning id into new_order_id;
  else
    insert into public.orders (
      order_number,
      customer_name,
      customer_email,
      car_brand,
      car_model,
      fuel_type,
      year,
      ecu_type,
      service_type,
      total_price,
      status,
      file_url,
      legal_consent,
      customer_note
    ) values (
      new_order_number,
      nullif(btrim(p_customer_name), ''),
      nullif(lower(btrim(p_customer_email)), ''),
      nullif(btrim(p_car_brand), ''),
      nullif(btrim(p_car_model), ''),
      nullif(btrim(p_fuel_type), ''),
      nullif(btrim(p_year), ''),
      nullif(btrim(p_ecu_type), ''),
      nullif(btrim(p_service_type), ''),
      p_amount,
      'pending',
      nullif(btrim(p_file_url), ''),
      coalesce(p_legal_consent, false),
      nullif(p_customer_note, '')
    )
    returning id into new_order_id;
  end if;

  insert into public.credit_transactions (user_id, amount, order_id)
  values (p_user_id, -p_amount, new_order_id);

  return jsonb_build_object(
    'balance', next_balance,
    'order_id', new_order_id,
    'order_number', new_order_number
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.refund_order_credits(p_order_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  net numeric(10, 2) := 0;
  refund_user uuid;
  invoice_user uuid;
  invoice_total numeric(10, 2) := 0;
  refunded numeric(10, 2) := 0;
  current_balance numeric(10, 2);
  next_balance numeric(10, 2);
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'FORBIDDEN';
  end if;

  if p_order_id is null then
    raise exception 'INVALID_ORDER';
  end if;

  perform pg_advisory_xact_lock(hashtext('remappro-credit-order-' || p_order_id::text));

  select coalesce(sum(amount), 0)
    into net
  from public.credit_transactions
  where order_id = p_order_id;

  select user_id
    into refund_user
  from public.credit_transactions
  where order_id = p_order_id
    and amount < 0
  order by created_at
  limit 1;

  if refund_user is null and net >= 0 and not exists (
    select 1
    from public.credit_transactions
    where order_id = p_order_id
  ) then
    select invoices.user_id, coalesce(sum(invoices.amount), 0)
      into invoice_user, invoice_total
    from public.invoices
    where invoices.order_id = p_order_id
      and invoices.payment_method = 'credits'
      and invoices.user_id is not null
    group by invoices.user_id
    order by coalesce(sum(invoices.amount), 0) desc
    limit 1;

    if invoice_user is not null and invoice_total > 0 then
      net := -invoice_total;
      refund_user := invoice_user;
    end if;
  end if;

  if refund_user is null or net >= 0 then
    return jsonb_build_object('balance', null, 'refunded', 0, 'user_id', refund_user);
  end if;

  refunded := round(-net, 2);

  insert into public.credit_accounts (user_id, balance)
  values (refund_user, 0)
  on conflict (user_id) do nothing;

  select balance
    into current_balance
  from public.credit_accounts
  where user_id = refund_user
  for update;

  if not found then
    raise exception 'NO_ACCOUNT';
  end if;

  next_balance := round(current_balance + refunded, 2);

  update public.credit_accounts
  set balance = next_balance,
      updated_at = now()
  where user_id = refund_user;

  insert into public.credit_transactions (user_id, amount, order_id, note)
  values (refund_user, refunded, p_order_id, 'Vrátenie za zrušenú objednávku');

  return jsonb_build_object('balance', next_balance, 'refunded', refunded, 'user_id', refund_user);
end;
$function$;

CREATE OR REPLACE FUNCTION public.adjust_client_credits(p_user_id uuid, p_delta numeric, p_note text, p_order_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  current_balance numeric(10, 2);
  next_balance numeric(10, 2);
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'FORBIDDEN';
  end if;

  if p_user_id is null or p_delta is null or p_delta = 0 then
    raise exception 'INVALID_AMOUNT';
  end if;

  insert into public.credit_accounts (user_id, balance)
  values (p_user_id, 0)
  on conflict (user_id) do nothing;

  select balance
    into current_balance
  from public.credit_accounts
  where user_id = p_user_id
  for update;

  if not found then
    raise exception 'NO_ACCOUNT';
  end if;

  if current_balance + p_delta < 0 then
    raise exception 'INSUFFICIENT_CREDITS';
  end if;

  next_balance := round(current_balance + p_delta, 2);

  update public.credit_accounts
  set balance = next_balance,
      updated_at = now()
  where user_id = p_user_id;

  insert into public.credit_transactions (user_id, amount, note, order_id)
  values (
    p_user_id,
    p_delta,
    nullif(btrim(coalesce(p_note, '')), ''),
    p_order_id
  );

  return jsonb_build_object('balance', next_balance, 'user_id', p_user_id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.charge_completion_once(p_user_id uuid, p_amount numeric, p_order_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  open_charge numeric(10, 2);
  current_balance numeric(10, 2);
  next_balance numeric(10, 2);
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'FORBIDDEN';
  end if;

  if p_user_id is null or p_order_id is null then
    raise exception 'INVALID_ORDER';
  end if;

  if p_amount is null or p_amount <= 0 or p_amount > 100000 then
    raise exception 'INVALID_AMOUNT';
  end if;

  perform pg_advisory_xact_lock(hashtext('remappro-completion-charge-' || p_order_id::text));

  select coalesce(sum(amount), 0)
    into open_charge
  from public.credit_transactions
  where order_id = p_order_id
    and note in ('Strhnutie pri dokončení', 'Vrátenie po neúspešnom dokončení');

  if open_charge < 0 then
    select balance
      into current_balance
    from public.credit_accounts
    where user_id = p_user_id;
    return jsonb_build_object(
      'balance', current_balance,
      'charged', false,
      'user_id', p_user_id
    );
  end if;

  insert into public.credit_accounts (user_id, balance)
  values (p_user_id, 0)
  on conflict (user_id) do nothing;

  select balance
    into current_balance
  from public.credit_accounts
  where user_id = p_user_id
  for update;

  if not found then
    raise exception 'NO_ACCOUNT';
  end if;

  if current_balance < p_amount then
    raise exception 'INSUFFICIENT_CREDITS';
  end if;

  next_balance := round(current_balance - p_amount, 2);

  update public.credit_accounts
  set balance = next_balance,
      updated_at = now()
  where user_id = p_user_id;

  insert into public.credit_transactions (user_id, amount, note, order_id)
  values (p_user_id, -p_amount, 'Strhnutie pri dokončení', p_order_id);

  return jsonb_build_object(
    'balance', next_balance,
    'charged', true,
    'user_id', p_user_id
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.delete_test_credit_package_invoice(p_stripe_session_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$;
