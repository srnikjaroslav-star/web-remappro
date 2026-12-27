-- SQL Editor copy of supabase/migrations/20261225140000_credit_order_allocations.sql
-- Keep this file outside supabase/migrations.
-- Paste and run the whole file at once. Do not run statement by statement.
-- If a statement fails, run ROLLBACK; and do not retry until the cause is known.

BEGIN;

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


-- Persistent FIFO credit allocations.
-- Writes happen in the same transaction as the credit movement.
-- Existing order numbers and invoice numbers are not rewritten.
-- Approved opening lot: client 0e112f5a-d42a-44c8-b155-730060973b65,
-- 25 KR, invoice 20260003. The lot is inserted in this same migration.
-- The opening block is skipped only when that credit account does not exist.
-- At the end, every client balance must equal the sum of lot remainings.
-- Supabase applies this file as one transaction. A raised exception rolls
-- back the tables, functions, opening lot, and number registry together.

alter table public.credit_transactions
  add column if not exists topup_session_id text;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'credit_transactions_topup_session_fk'
  ) then
    alter table public.credit_transactions
      add constraint credit_transactions_topup_session_fk
      foreign key (topup_session_id)
      references public.credit_topups (stripe_session_id)
      on delete set null;
  end if;
end;
$$;

create table if not exists public.credit_lots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  source_kind text not null check (source_kind in ('invoice', 'manual')),
  topup_session_id text unique references public.credit_topups (stripe_session_id) on delete set null,
  source_tx_id uuid unique references public.credit_transactions (id),
  invoice_number text,
  credits numeric(10, 2) not null check (credits > 0),
  remaining numeric(10, 2) not null check (remaining >= 0),
  created_at timestamptz not null default now()
);

create table if not exists public.credit_order_allocations (
  id uuid primary key default gen_random_uuid(),
  alloc_seq bigserial not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  order_id uuid references public.orders (id),
  lot_id uuid not null references public.credit_lots (id),
  invoice_number text,
  credits numeric(10, 2) not null check (credits > 0),
  spend_tx_id uuid not null references public.credit_transactions (id),
  refund_tx_id uuid references public.credit_transactions (id),
  status text not null check (status in ('spent', 'refunded')),
  created_at timestamptz not null default clock_timestamp()
);

create unique index if not exists credit_order_allocations_spent_lot_uidx
  on public.credit_order_allocations (spend_tx_id, lot_id)
  where status = 'spent';

create table if not exists public.credit_order_numbers (
  display_number text primary key,
  series text not null,
  serial integer not null check (serial > 0),
  order_id uuid,
  created_at timestamptz not null default now(),
  unique (series, serial)
);

create index if not exists credit_lots_user_fifo_idx
  on public.credit_lots (user_id, created_at, id);

create index if not exists credit_order_allocations_invoice_idx
  on public.credit_order_allocations (invoice_number, created_at);

create index if not exists credit_order_allocations_order_idx
  on public.credit_order_allocations (order_id);

alter table public.credit_lots enable row level security;
alter table public.credit_order_allocations enable row level security;
alter table public.credit_order_numbers enable row level security;
revoke all on table public.credit_lots from public, anon, authenticated;
revoke all on table public.credit_order_allocations from public, anon, authenticated;
revoke all on table public.credit_order_numbers from public, anon, authenticated;
grant all on table public.credit_lots to service_role;
grant all on table public.credit_order_allocations to service_role;
grant all on table public.credit_order_numbers to service_role;

create unique index if not exists orders_external_ref_uidx
  on public.orders (external_ref)
  where external_ref is not null and external_ref <> '';

create or replace function public.open_credit_lot(
  p_user_id uuid,
  p_source_kind text,
  p_credits numeric,
  p_source_tx_id uuid,
  p_topup_session_id text,
  p_invoice_number text
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  lot_id uuid;
begin
  if p_source_tx_id is not null then
    select id into lot_id
    from public.credit_lots
    where source_tx_id = p_source_tx_id;
    if lot_id is not null then
      return lot_id;
    end if;
  end if;

  if nullif(btrim(coalesce(p_topup_session_id, '')), '') is not null then
    select id into lot_id
    from public.credit_lots
    where topup_session_id = p_topup_session_id;
    if lot_id is not null then
      return lot_id;
    end if;
  end if;

  insert into public.credit_lots (
    user_id, source_kind, topup_session_id, source_tx_id, invoice_number, credits, remaining
  ) values (
    p_user_id,
    p_source_kind,
    nullif(btrim(coalesce(p_topup_session_id, '')), ''),
    p_source_tx_id,
    nullif(btrim(coalesce(p_invoice_number, '')), ''),
    round(p_credits, 2),
    round(p_credits, 2)
  )
  returning id into lot_id;

  return lot_id;
end;
$$;

create or replace function public.stamp_credit_lot_invoice(p_stripe_session_id text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  invoice text;
  pending record;
begin
  select nullif(btrim(coalesce(invoice_number, '')), '')
    into invoice
  from public.credit_topups
  where stripe_session_id = p_stripe_session_id;

  if invoice is null then
    return;
  end if;

  update public.credit_lots
  set invoice_number = invoice,
      source_kind = 'invoice'
  where topup_session_id = p_stripe_session_id;

  update public.credit_order_allocations as allocation
  set invoice_number = invoice
  from public.credit_lots as lot
  where allocation.lot_id = lot.id
    and lot.topup_session_id = p_stripe_session_id
    and allocation.invoice_number is null;

  for pending in
    select distinct allocation.order_id
    from public.credit_order_allocations as allocation
    join public.credit_lots as lot on lot.id = allocation.lot_id
    join public.orders as stored on stored.id = allocation.order_id
    where lot.topup_session_id = p_stripe_session_id
      and allocation.order_id is not null
      and nullif(btrim(coalesce(stored.external_ref, '')), '') is null
  loop
    perform public.assign_credit_order_number(pending.order_id);
  end loop;
end;
$$;

create or replace function public.allocate_credit_spend(
  p_user_id uuid,
  p_amount numeric,
  p_spend_tx_id uuid,
  p_order_id uuid
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  left_amount numeric(10, 2);
  lot record;
  take numeric(10, 2);
begin
  if exists (
    select 1
    from public.credit_order_allocations
    where spend_tx_id = p_spend_tx_id
  ) then
    return;
  end if;

  left_amount := round(p_amount, 2);
  if left_amount <= 0 then
    raise exception 'ALLOCATION_SHORTFALL';
  end if;

  for lot in
    select id, remaining, invoice_number
    from public.credit_lots
    where user_id = p_user_id
      and remaining > 0
    order by created_at, id
    for update
  loop
    exit when left_amount <= 0;
    take := least(lot.remaining, left_amount);
    update public.credit_lots
    set remaining = round(remaining - take, 2)
    where id = lot.id;

    insert into public.credit_order_allocations (
      user_id, order_id, lot_id, invoice_number, credits, spend_tx_id, status
    ) values (
      p_user_id, p_order_id, lot.id, lot.invoice_number, take, p_spend_tx_id, 'spent'
    );

    left_amount := round(left_amount - take, 2);
  end loop;

  if left_amount > 0 then
    raise exception 'ALLOCATION_SHORTFALL';
  end if;
end;
$$;

create or replace function public.refund_credit_allocations(
  p_order_id uuid,
  p_refund_tx_id uuid,
  p_amount numeric
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  left_amount numeric(10, 2);
  allocation record;
  take numeric(10, 2);
  refund_user uuid;
begin
  if exists (
    select 1
    from public.credit_order_allocations
    where refund_tx_id = p_refund_tx_id
  ) then
    return;
  end if;

  if exists (
    select 1
    from public.credit_lots
    where source_tx_id = p_refund_tx_id
  ) then
    return;
  end if;

  left_amount := round(p_amount, 2);

  for allocation in
    select id, user_id, lot_id, credits, invoice_number, spend_tx_id
    from public.credit_order_allocations
    where order_id = p_order_id
      and status = 'spent'
    order by alloc_seq desc
    for update
  loop
    exit when left_amount <= 0;
    take := least(allocation.credits, left_amount);

    update public.credit_lots
    set remaining = round(remaining + take, 2)
    where id = allocation.lot_id;

    if take = allocation.credits then
      update public.credit_order_allocations
      set status = 'refunded',
          refund_tx_id = p_refund_tx_id
      where id = allocation.id;
    else
      update public.credit_order_allocations
      set credits = round(allocation.credits - take, 2)
      where id = allocation.id;

      insert into public.credit_order_allocations (
        user_id, order_id, lot_id, invoice_number, credits, spend_tx_id, refund_tx_id, status
      ) values (
        allocation.user_id, p_order_id, allocation.lot_id, allocation.invoice_number,
        take, allocation.spend_tx_id, p_refund_tx_id, 'refunded'
      );
    end if;

    left_amount := round(left_amount - take, 2);
  end loop;

  if left_amount > 0 then
    select coalesce(
      (select user_id from public.orders where id = p_order_id),
      (select user_id from public.credit_transactions where id = p_refund_tx_id),
      (select user_id from public.credit_order_allocations where order_id = p_order_id limit 1)
    )
      into refund_user;

    if refund_user is null then
      raise exception 'ALLOCATION_REFUND_MISMATCH';
    end if;

    perform public.open_credit_lot(
      refund_user, 'manual', left_amount, p_refund_tx_id, null, null
    );
  end if;
end;
$$;

create or replace function public.assign_credit_order_number(p_order_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  current_ref text;
  invoice text;
  topup_session text;
  serial integer;
  display text;
  order_year integer;
begin
  select nullif(btrim(coalesce(external_ref, '')), '')
    into current_ref
  from public.orders
  where id = p_order_id
  for update;

  if current_ref is not null then
    return current_ref;
  end if;

  select coalesce(
           nullif(btrim(coalesce(allocation.invoice_number, '')), ''),
           nullif(btrim(coalesce(lot.invoice_number, '')), '')
         ),
         lot.topup_session_id
    into invoice, topup_session
  from public.credit_order_allocations as allocation
  join public.credit_lots as lot on lot.id = allocation.lot_id
  where allocation.order_id = p_order_id
  order by allocation.alloc_seq
  limit 1;

  if invoice is null and nullif(btrim(coalesce(topup_session, '')), '') is not null then
    return null;
  end if;

  if invoice is not null then
    perform pg_advisory_xact_lock(hashtext('remappro-credit-order-serial-RP' || invoice));

    select coalesce(max(issued.serial), 0) + 1
      into serial
    from public.credit_order_numbers as issued
    where issued.series = 'RP' || invoice;

    display := 'RP' || invoice || '-' || lpad(serial::text, 2, '0');

    insert into public.credit_order_numbers (display_number, series, serial, order_id)
    values (display, 'RP' || invoice, serial, p_order_id);

    update public.orders
    set external_ref = display,
        credit_document_ref = invoice
    where id = p_order_id
      and nullif(btrim(coalesce(external_ref, '')), '') is null;
  else
    select extract(year from (created_at at time zone 'Europe/Bratislava'))::integer
      into order_year
    from public.orders
    where id = p_order_id;

    perform pg_advisory_xact_lock(hashtext('remappro-credit-order-serial-RP-MAN-' || order_year::text));

    select coalesce(max(issued.serial), 0) + 1
      into serial
    from public.credit_order_numbers as issued
    where issued.series = 'RP-MAN-' || order_year::text;

    display := 'RP-MAN-' || order_year::text || '-' || lpad(serial::text, 2, '0');

    insert into public.credit_order_numbers (display_number, series, serial, order_id)
    values (display, 'RP-MAN-' || order_year::text, serial, p_order_id);

    update public.orders
    set external_ref = display,
        credit_document_ref = display
    where id = p_order_id
      and nullif(btrim(coalesce(external_ref, '')), '') is null;
  end if;

  return display;
end;
$$;

create or replace function public.prevent_delete_allocated_order()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (
    select 1
    from public.credit_order_allocations
    where order_id = old.id
  ) then
    raise exception 'ORDER_HAS_CREDIT_ALLOCATION';
  end if;
  return old;
end;
$$;

drop trigger if exists orders_prevent_delete_allocated on public.orders;
create trigger orders_prevent_delete_allocated
before delete on public.orders
for each row
execute function public.prevent_delete_allocated_order();

revoke all on function public.open_credit_lot(uuid, text, numeric, uuid, text, text) from public, anon, authenticated;
revoke all on function public.stamp_credit_lot_invoice(text) from public, anon, authenticated;
revoke all on function public.allocate_credit_spend(uuid, numeric, uuid, uuid) from public, anon, authenticated;
revoke all on function public.refund_credit_allocations(uuid, uuid, numeric) from public, anon, authenticated;
revoke all on function public.assign_credit_order_number(uuid) from public, anon, authenticated;
revoke all on function public.prevent_delete_allocated_order() from public, anon, authenticated;
grant execute on function public.open_credit_lot(uuid, text, numeric, uuid, text, text) to service_role;
grant execute on function public.stamp_credit_lot_invoice(text) to service_role;
grant execute on function public.allocate_credit_spend(uuid, numeric, uuid, uuid) to service_role;
grant execute on function public.refund_credit_allocations(uuid, uuid, numeric) to service_role;
grant execute on function public.assign_credit_order_number(uuid) to service_role;

create or replace function public.apply_credit_topup(
  p_user_id uuid,
  p_amount numeric,
  p_stripe_session_id text,
  p_payment_intent_id text default null,
  p_credits numeric default null,
  p_company text default null,
  p_account_name text default null,
  p_account_email text default null,
  p_terms_consent boolean default false,
  p_declaration_consent boolean default false,
  p_consented_at timestamptz default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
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
  tx_id uuid;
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

  insert into public.credit_topups (
    stripe_session_id, payment_intent_id, user_id, amount, credits, company, account_name,
    account_email, terms_consent, declaration_consent, consented_at, topup_ref, consent_summary
  ) values (
    p_stripe_session_id, intent, p_user_id, amount, credits_to_add, company_value, name_value,
    email_value, true, true, consented, topup_ref, summary
  );

  insert into public.credit_transactions (user_id, amount, note, topup_session_id)
  values (
    p_user_id,
    credits_to_add,
    'Dobitie balíka ' || trim(to_char(credits_to_add, 'FM999999')) || ' kreditov',
    p_stripe_session_id
  )
  returning id into tx_id;

  perform public.open_credit_lot(
    p_user_id, 'manual', credits_to_add, tx_id, p_stripe_session_id, null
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
$$;

create or replace function public.apply_admin_test_credit_topup(
  p_user_id uuid,
  p_credits numeric,
  p_session_id text,
  p_company text default null,
  p_account_name text default null,
  p_account_email text default null,
  p_terms_consent boolean default false,
  p_declaration_consent boolean default false,
  p_consented_at timestamptz default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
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
  tx_id uuid;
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
    select 1 from public.credit_topups where stripe_session_id = p_session_id
  ) then
    select balance into current_balance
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

  select balance into current_balance
  from public.credit_accounts
  where user_id = p_user_id
  for update;

  if not found then
    raise exception 'NO_ACCOUNT';
  end if;

  next_balance := round(current_balance + credits_to_add, 2);

  update public.credit_accounts
  set balance = next_balance, updated_at = now()
  where user_id = p_user_id;

  insert into public.credit_topups (
    stripe_session_id, payment_intent_id, user_id, amount, credits, company, account_name,
    account_email, terms_consent, declaration_consent, consented_at, topup_ref, consent_summary
  ) values (
    p_session_id, null, p_user_id, 0, credits_to_add, company_value, name_value,
    email_value, true, true, consented, topup_ref, summary
  );

  insert into public.credit_transactions (user_id, amount, note, topup_session_id)
  values (
    p_user_id,
    credits_to_add,
    'Dobitie balíka ' || trim(to_char(credits_to_add, 'FM999999')) || ' kreditov',
    p_session_id
  )
  returning id into tx_id;

  perform public.open_credit_lot(
    p_user_id, 'manual', credits_to_add, tx_id, p_session_id, null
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
$$;

create or replace function public.claim_credit_package_invoice(p_stripe_session_id text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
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

  select * into topup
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

  perform public.stamp_credit_lot_invoice(p_stripe_session_id);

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
$$;

create or replace function public.pay_with_credits(
  p_user_id uuid,
  p_amount numeric,
  p_customer_name text,
  p_customer_email text,
  p_car_brand text,
  p_car_model text,
  p_fuel_type text,
  p_year text,
  p_ecu_type text,
  p_service_type text,
  p_file_url text,
  p_customer_note text,
  p_legal_consent boolean
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  current_balance numeric(10, 2);
  next_balance numeric(10, 2);
  new_order_id uuid;
  new_order_number text;
  engine_value text;
  stored_note text;
  note_line text;
  service_json jsonb;
  tx_id uuid;
  assigned text;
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

  select balance into current_balance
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
  set balance = next_balance, updated_at = now()
  where user_id = p_user_id;

  new_order_number := 'RP-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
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
    user_id, vehicle_brand, vehicle_model, vehicle_year, engine, ecu, fuel,
    services, total_price, status, file_url, note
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

  insert into public.credit_transactions (user_id, amount, order_id)
  values (p_user_id, -p_amount, new_order_id)
  returning id into tx_id;

  perform public.allocate_credit_spend(p_user_id, p_amount, tx_id, new_order_id);
  assigned := public.assign_credit_order_number(new_order_id);

  return jsonb_build_object(
    'balance', next_balance,
    'order_id', new_order_id,
    'order_number', coalesce(assigned, new_order_number)
  );
end;
$$;

create or replace function public.refund_order_credits(p_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  net numeric(10, 2) := 0;
  refund_user uuid;
  refunded numeric(10, 2) := 0;
  current_balance numeric(10, 2);
  next_balance numeric(10, 2);
  tx_id uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'FORBIDDEN';
  end if;

  if p_order_id is null then
    raise exception 'INVALID_ORDER';
  end if;

  perform pg_advisory_xact_lock(hashtext('remappro-credit-order-' || p_order_id::text));

  select coalesce(sum(amount), 0) into net
  from public.credit_transactions
  where order_id = p_order_id;

  select user_id into refund_user
  from public.credit_transactions
  where order_id = p_order_id
    and amount < 0
  order by created_at
  limit 1;

  if refund_user is null or net >= 0 then
    return jsonb_build_object('balance', null, 'refunded', 0, 'user_id', refund_user);
  end if;

  refunded := round(-net, 2);

  insert into public.credit_accounts (user_id, balance)
  values (refund_user, 0)
  on conflict (user_id) do nothing;

  select balance into current_balance
  from public.credit_accounts
  where user_id = refund_user
  for update;

  if not found then
    raise exception 'NO_ACCOUNT';
  end if;

  next_balance := round(current_balance + refunded, 2);

  update public.credit_accounts
  set balance = next_balance, updated_at = now()
  where user_id = refund_user;

  insert into public.credit_transactions (user_id, amount, order_id, note)
  values (refund_user, refunded, p_order_id, 'Vrátenie za zrušenú objednávku')
  returning id into tx_id;

  perform public.refund_credit_allocations(p_order_id, tx_id, refunded);

  return jsonb_build_object('balance', next_balance, 'refunded', refunded, 'user_id', refund_user);
end;
$$;

create or replace function public.adjust_client_credits(
  p_user_id uuid,
  p_delta numeric,
  p_note text,
  p_order_id uuid default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  current_balance numeric(10, 2);
  next_balance numeric(10, 2);
  tx_id uuid;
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

  select balance into current_balance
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
  set balance = next_balance, updated_at = now()
  where user_id = p_user_id;

  insert into public.credit_transactions (user_id, amount, note, order_id)
  values (p_user_id, p_delta, nullif(btrim(coalesce(p_note, '')), ''), p_order_id)
  returning id into tx_id;

  if p_delta > 0 and p_order_id is null then
    perform public.open_credit_lot(p_user_id, 'manual', p_delta, tx_id, null, null);
  elsif p_delta > 0 and p_order_id is not null then
    perform public.refund_credit_allocations(p_order_id, tx_id, p_delta);
  elsif p_delta < 0 then
    perform public.allocate_credit_spend(p_user_id, -p_delta, tx_id, p_order_id);
  end if;

  return jsonb_build_object('balance', next_balance, 'user_id', p_user_id);
end;
$$;

create or replace function public.charge_completion_once(
  p_user_id uuid,
  p_amount numeric,
  p_order_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  open_charge numeric(10, 2);
  current_balance numeric(10, 2);
  next_balance numeric(10, 2);
  tx_id uuid;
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

  select coalesce(sum(amount), 0) into open_charge
  from public.credit_transactions
  where order_id = p_order_id
    and note in ('Strhnutie pri dokončení', 'Vrátenie po neúspešnom dokončení');

  if open_charge < 0 then
    select balance into current_balance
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

  select balance into current_balance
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
  set balance = next_balance, updated_at = now()
  where user_id = p_user_id;

  insert into public.credit_transactions (user_id, amount, note, order_id)
  values (p_user_id, -p_amount, 'Strhnutie pri dokončení', p_order_id)
  returning id into tx_id;

  perform public.allocate_credit_spend(p_user_id, p_amount, tx_id, p_order_id);

  return jsonb_build_object(
    'balance', next_balance,
    'charged', true,
    'user_id', p_user_id
  );
end;
$$;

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
  serial_remaining integer;
  lot_remaining numeric(10, 2);
  lot_credits numeric(10, 2);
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

  if coalesce(topup.amount, 0) > 0
     and exists (
       select 1
       from public.credit_lots as lot
       where lot.topup_session_id = p_stripe_session_id
     ) then
    raise exception 'PAID_INVOICE_HAS_LOT';
  end if;

  select lot.remaining, lot.credits
    into lot_remaining, lot_credits
  from public.credit_lots as lot
  where lot.topup_session_id = p_stripe_session_id
  for update;

  if exists (
    select 1
    from public.credit_order_allocations as allocation
    join public.credit_lots as lot on lot.id = allocation.lot_id
    where lot.topup_session_id = p_stripe_session_id
       or (
         nullif(btrim(coalesce(topup.invoice_number, '')), '') is not null
         and allocation.invoice_number = topup.invoice_number
       )
  ) then
    raise exception 'INVOICE_ALREADY_USED';
  end if;

  if lot_remaining is not null and lot_remaining < lot_credits then
    raise exception 'INVOICE_ALREADY_USED';
  end if;

  if nullif(btrim(coalesce(topup.invoice_number, '')), '') is not null
     and exists (
       select 1
       from public.orders
       where credit_document_ref = topup.invoice_number
     ) then
    raise exception 'INVOICE_ALREADY_USED';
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

  delete from public.credit_lots as lot
  where lot.topup_session_id = p_stripe_session_id
    and lot.remaining = lot.credits;

  delete from public.credit_topups
  where stripe_session_id = p_stripe_session_id;

  if topup.invoice_number ~ '^[0-9]{4}[0-9]{4}$' then
    invoice_year := left(topup.invoice_number, 4)::integer;
    perform pg_advisory_xact_lock(hashtext('remappro-document-invoice-' || invoice_year::text)::bigint);
    serial_remaining := public.highest_accounting_serial('invoice', invoice_year);
    insert into public.accounting_number_counters (kind, year, last_serial)
    values ('invoice', invoice_year, serial_remaining)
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

do $$
declare
  opening_user uuid := '0e112f5a-d42a-44c8-b155-730060973b65';
  opening_tx uuid := 'e1bb262d-33f2-4575-9ec7-e9ebe9081a9b';
  opening_session text := 'cs_live_agIH3LPHKKF2Plo2cuYjDnV9a9sW5gM3Y7rijiwiHTqYyZhqR68VpC30UP';
  opening_invoice text := '20260003';
  account_balance numeric(10, 2);
  topup_invoice text;
  topup_credits numeric(10, 2);
  tx_amount numeric(10, 2);
  mismatch_count integer;
begin
  insert into public.credit_order_numbers (display_number, series, serial, order_id)
  select
    stored.external_ref,
    case
      when stored.external_ref ~ '^RP-MAN-[0-9]{4}-[0-9]+$'
        then regexp_replace(stored.external_ref, '-[0-9]+$', '')
      when stored.external_ref ~ '^RP[0-9]{8}-[0-9]+$'
        then regexp_replace(stored.external_ref, '-[0-9]+$', '')
      else stored.external_ref
    end,
    case
      when stored.external_ref ~ '-[0-9]+$'
        then substring(stored.external_ref from '([0-9]+)$')::integer
      else 1
    end,
    stored.id
  from public.orders as stored
  where nullif(btrim(coalesce(stored.external_ref, '')), '') is not null
  on conflict (display_number) do nothing;

  if exists (
    select 1
    from public.credit_accounts
    where user_id = opening_user
  ) then
    select round(balance, 2)
      into account_balance
    from public.credit_accounts
    where user_id = opening_user;

    select nullif(btrim(coalesce(invoice_number, '')), ''), round(coalesce(credits, amount), 2)
      into topup_invoice, topup_credits
    from public.credit_topups
    where stripe_session_id = opening_session
      and user_id = opening_user;

    select round(amount, 2)
      into tx_amount
    from public.credit_transactions
    where id = opening_tx
      and user_id = opening_user
      and amount > 0
      and note like 'Dobitie balíka%';

    if account_balance is distinct from 25.00
       or topup_invoice is distinct from opening_invoice
       or topup_credits is distinct from 25.00
       or tx_amount is distinct from 25.00 then
      raise exception 'OPENING_LOT_SOURCE_MISMATCH';
    end if;

    update public.credit_transactions
    set topup_session_id = opening_session
    where id = opening_tx
      and topup_session_id is null;

    perform public.open_credit_lot(
      opening_user,
      'invoice',
      25.00,
      opening_tx,
      opening_session,
      opening_invoice
    );
  end if;

  select count(*)::integer
    into mismatch_count
  from public.credit_accounts as account
  full join (
    select user_id, round(coalesce(sum(remaining), 0), 2) as remaining
    from public.credit_lots
    group by user_id
  ) as lots on lots.user_id = account.user_id
  where round(coalesce(account.balance, 0), 2) <> round(coalesce(lots.remaining, 0), 2);

  if mismatch_count <> 0 then
    raise exception 'OPENING_LOT_BALANCE_MISMATCH';
  end if;
end;
$$;

notify pgrst, 'reload schema';

COMMIT;
