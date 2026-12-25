import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";

const here = path.dirname(fileURLToPath(import.meta.url));
const migration = fs.readFileSync(
  path.join(here, "../migrations/20261225140000_credit_order_allocations.sql"),
  "utf8",
);

const schema = `
  create schema if not exists auth;
  create table auth.users (id uuid primary key);
  create or replace function auth.role() returns text language sql as $$ select 'service_role'::text $$;
  create role service_role;
  create role anon;
  create role authenticated;
  create table public.credit_accounts (
    user_id uuid primary key references auth.users(id),
    balance numeric(10,2) not null default 0,
    updated_at timestamptz not null default now()
  );
  create table public.credit_transactions (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null,
    amount numeric(10,2) not null,
    order_id uuid,
    created_at timestamptz not null default now(),
    note text
  );
  create table public.credit_topups (
    stripe_session_id text primary key,
    payment_intent_id text,
    user_id uuid not null references auth.users(id),
    amount numeric(10,2) not null,
    credits numeric(10,2),
    company text,
    account_name text,
    account_email text,
    terms_consent boolean not null default false,
    declaration_consent boolean not null default false,
    consented_at timestamptz,
    topup_ref text,
    consent_summary text,
    invoice_number text,
    invoice_sent_at timestamptz,
    notified_at timestamptz,
    created_at timestamptz not null default now()
  );
  create table public.orders (
    id uuid primary key default gen_random_uuid(),
    user_id uuid,
    vehicle_brand text,
    vehicle_model text,
    vehicle_year text,
    engine text,
    ecu text,
    fuel text,
    services jsonb,
    total_price numeric,
    status text,
    file_url text,
    note text,
    created_at timestamptz not null default now(),
    credit_note_number text,
    external_ref text,
    credit_document_ref text
  );
  create table public.accounting_number_counters (
    kind text not null,
    year integer not null,
    last_serial integer not null,
    primary key (kind, year)
  );
  create or replace function public.next_accounting_number(p_kind text, p_year integer)
  returns text language plpgsql as $$
  declare next_serial integer;
  begin
    insert into public.accounting_number_counters(kind, year, last_serial)
    values (p_kind, p_year, 1)
    on conflict (kind, year) do update set last_serial = public.accounting_number_counters.last_serial + 1
    returning last_serial into next_serial;
    return p_year::text || lpad(next_serial::text, 4, '0');
  end;
  $$;
  create or replace function public.highest_accounting_serial(p_kind text, p_year integer)
  returns integer language sql as $$ select 0 $$;
`;

const openingUser = "0e112f5a-d42a-44c8-b155-730060973b65";
const otherUser = "089a1581-d41c-40ce-b2c9-abcc24c3ef37";
const openingTx = "e1bb262d-33f2-4575-9ec7-e9ebe9081a9b";
const openingSession = "cs_live_agIH3LPHKKF2Plo2cuYjDnV9a9sW5gM3Y7rijiwiHTqYyZhqR68VpC30UP";

const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok, detail });
  if (!ok) throw new Error(`${name}: ${detail}`);
};

const applyMigration = async (db) => {
  await db.exec("begin");
  await db.exec(migration);
  await db.exec("commit");
};

const assertLots = async (db, step) => {
  const rows = await db.query(`
    select a.user_id, a.balance, coalesce(sum(l.remaining), 0) as lot_remaining
    from public.credit_accounts a
    left join public.credit_lots l on l.user_id = a.user_id
    group by a.user_id, a.balance
    order by a.user_id
  `);
  const mismatch = rows.rows.filter((row) => Number(row.balance) !== Number(row.lot_remaining));
  check(`balance equals lots after ${step}`, mismatch.length === 0, JSON.stringify(rows.rows));
  return rows.rows;
};

const pay = async (db, userId, amount) => {
  const result = await db.query(
    "select public.pay_with_credits($1::uuid, $2::numeric, 'A', 'a@example.com', 'Fiat', 'Ducato', 'Diesel', '2020', 'EDC', '[]', null, null, true) as payload",
    [userId, amount],
  );
  return result.rows[0].payload;
};

const seedOpening = async (db, balance = 25) => {
  await db.exec(schema);
  await db.query("insert into auth.users(id) values ($1), ($2)", [openingUser, otherUser]);
  await db.query("insert into public.credit_accounts(user_id, balance) values ($1, $2), ($3, 0)", [openingUser, balance, otherUser]);
  await db.query(
    `insert into public.credit_topups (stripe_session_id, user_id, amount, credits, invoice_number, invoice_sent_at, created_at)
     values ($1, $2, 25, 25, '20260003', now(), '2026-12-06 12:23:30.382597+00')`,
    [openingSession, openingUser],
  );
  await db.query(
    `insert into public.credit_transactions (id, user_id, amount, note, created_at)
     values ($1, $2, 25, 'Dobitie balíka 25 kreditov', '2026-12-06 12:23:30.382597+00')`,
    [openingTx, openingUser],
  );
  await db.query(
    `insert into public.orders (user_id, total_price, status, external_ref, credit_document_ref)
     values ($1, 15, 'cancelled', 'RP20260003-01', '20260003'),
            ($1, 25, 'cancelled', 'RP20260003-02', '20260003')`,
    [openingUser],
  );
};

{
  const db = new PGlite();
  await db.exec(schema);
  await applyMigration(db);
  const lots = await db.query("select count(*)::int as n from public.credit_lots");
  check("g empty database skips opening lot", lots.rows[0].n === 0, JSON.stringify(lots.rows[0]));
  await assertLots(db, "empty migration");
  await db.close();
}

{
  const db = new PGlite();
  await seedOpening(db, 30);
  let failed = false;
  let message = "";
  try {
    await applyMigration(db);
  } catch (error) {
    failed = true;
    message = String(error.message || error);
    try { await db.exec("rollback"); } catch { /* aborted */ }
  }
  const leftover = await db.query("select to_regclass('public.credit_lots') as lots");
  check("opening source mismatch rolls back", failed && message.includes("OPENING_LOT_SOURCE_MISMATCH") && !leftover.rows[0].lots, message);
  await db.close();
}

{
  const db = new PGlite();
  await seedOpening(db, 25);
  await db.query("insert into auth.users(id) values ('11111111-1111-4111-8111-111111111111')");
  await db.query("insert into public.credit_accounts(user_id, balance) values ('11111111-1111-4111-8111-111111111111', 10)");
  let failed = false;
  let message = "";
  try {
    await applyMigration(db);
  } catch (error) {
    failed = true;
    message = String(error.message || error);
    try { await db.exec("rollback"); } catch { /* aborted */ }
  }
  const leftover = await db.query("select to_regclass('public.credit_lots') as lots");
  check("opening balance mismatch rolls back", failed && message.includes("OPENING_LOT_BALANCE_MISMATCH") && !leftover.rows[0].lots, message);
  await db.close();
}

const db = new PGlite();
await seedOpening(db, 25);
await applyMigration(db);
await assertLots(db, "successful migration");
const openingLot = await db.query("select invoice_number, credits, remaining from public.credit_lots where user_id = $1", [openingUser]);
check("opening lot inserted", openingLot.rows[0]?.invoice_number === "20260003" && Number(openingLot.rows[0].remaining) === 25, JSON.stringify(openingLot.rows));
const reserved = await db.query("select display_number, serial from public.credit_order_numbers where series = 'RP20260003' order by serial");
check("existing numbers reserved", reserved.rows.map((row) => row.display_number).join(",") === "RP20260003-01,RP20260003-02", JSON.stringify(reserved.rows));

{
  const legacyOrder = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  await db.query(
    `insert into public.orders (id, user_id, total_price, status, external_ref, credit_document_ref)
     values ($1, $2, 10, 'cancelled', 'RP20260003-99', '20260003')`,
    [legacyOrder, openingUser],
  );
  await db.query(
    `insert into public.credit_transactions (user_id, amount, order_id, note) values ($1, -10, $2, 'legacy spend')`,
    [openingUser, legacyOrder],
  );
  await db.query("update public.credit_accounts set balance = 15 where user_id = $1", [openingUser]);
  await db.query("update public.credit_lots set remaining = 15 where user_id = $1", [openingUser]);
  await assertLots(db, "legacy spend setup");
  const refund = await db.query("select public.refund_order_credits($1::uuid) as payload", [legacyOrder]);
  const manual = await db.query("select source_kind, credits, remaining from public.credit_lots where user_id = $1 and source_kind = 'manual'", [openingUser]);
  check("a refund without allocation opens manual lot", Number(refund.rows[0].payload.refunded) === 10 && manual.rows.length === 1 && Number(manual.rows[0].remaining) === 10, JSON.stringify({ refund: refund.rows[0].payload, manual: manual.rows }));
  await assertLots(db, "legacy refund");

  await db.query("select public.adjust_client_credits($1::uuid, 5, 'bonus', $2::uuid)", [openingUser, legacyOrder]);
  const afterBonus = await db.query("select coalesce(sum(remaining),0) as remaining from public.credit_lots where user_id = $1 and source_kind = 'manual'", [openingUser]);
  check("a bonus without allocation opens manual lot", Number(afterBonus.rows[0].remaining) === 15, JSON.stringify(afterBonus.rows));
  await assertLots(db, "legacy bonus");
}

await db.query("update public.credit_accounts set balance = 25 where user_id = $1", [openingUser]);
await db.query("delete from public.credit_lots where user_id = $1 and source_kind = 'manual'", [openingUser]);
await db.query("update public.credit_lots set remaining = 25 where user_id = $1", [openingUser]);
await db.query("delete from public.credit_order_allocations");
await assertLots(db, "reset after legacy checks");

{
  const paid = await pay(db, openingUser, 25);
  check("next number continues after reserved suffix", paid.order_number === "RP20260003-03", paid.order_number);
  await assertLots(db, "pay 25");
  await db.query("select public.adjust_client_credits($1::uuid, 10, 'partial', $2::uuid)", [openingUser, paid.order_id]);
  const split = await db.query(
    `select status, credits from public.credit_order_allocations where order_id = $1 order by status, credits`,
    [paid.order_id],
  );
  check("b partial refund restores original lot", split.rows.some((row) => row.status === "spent" && Number(row.credits) === 15) && split.rows.some((row) => row.status === "refunded" && Number(row.credits) === 10), JSON.stringify(split.rows));
  await assertLots(db, "partial refund");
  await db.query("select public.refund_order_credits($1::uuid)", [paid.order_id]);
  await db.query("update public.orders set status = 'cancelled' where id = $1", [paid.order_id]);
  await assertLots(db, "full refund of remainder");
  await db.query("select public.adjust_client_credits($1::uuid, 5, 'bonus', $2::uuid)", [openingUser, paid.order_id]);
  const bonusLot = await db.query("select remaining from public.credit_lots where user_id = $1 and source_kind = 'manual'", [openingUser]);
  check("b bonus after cancel opens manual lot", bonusLot.rows.length === 1 && Number(bonusLot.rows[0].remaining) === 5, JSON.stringify(bonusLot.rows));
  await assertLots(db, "bonus after cancel");
}

{
  const first = await pay(db, openingUser, 10);
  await assertLots(db, "pay before delete");
  await db.query("select public.refund_order_credits($1::uuid)", [first.order_id]);
  await assertLots(db, "refund before delete");
  let deleteFailed = false;
  let deleteMessage = "";
  try {
    await db.query("delete from public.orders where id = $1", [first.order_id]);
  } catch (error) {
    deleteFailed = true;
    deleteMessage = String(error.message || error);
  }
  check("f allocated order cannot be deleted", deleteFailed && deleteMessage.includes("ORDER_HAS_CREDIT_ALLOCATION"), deleteMessage);
  const kept = await db.query("select display_number from public.credit_order_numbers where display_number = $1", [first.order_number]);
  const second = await pay(db, openingUser, 5);
  check("c issued number is not reused", kept.rows.length === 1 && second.order_number !== first.order_number, JSON.stringify({ first: first.order_number, second: second.order_number }));
  await assertLots(db, "number after blocked delete");
}

{
  await db.query(
    `select public.apply_credit_topup($1::uuid, 25, 'cs_live_unstamped_topup', null, 25, 'Firma', 'Meno', 'b@example.com', true, true, now())`,
    [otherUser],
  );
  await assertLots(db, "unstamped topup");
  const paid = await pay(db, otherUser, 10);
  check("d pay before invoice keeps temporary number", String(paid.order_number).startsWith("RP-"), paid.order_number);
  await assertLots(db, "pay before invoice");
  await db.query("select public.refund_order_credits($1::uuid)", [paid.order_id]);
  await db.query("update public.orders set status = 'cancelled' where id = $1", [paid.order_id]);
  await assertLots(db, "cancel before invoice");
  const claim = await db.query("select public.claim_credit_package_invoice('cs_live_unstamped_topup') as payload");
  const numbered = await db.query("select external_ref, credit_document_ref from public.orders where id = $1", [paid.order_id]);
  check(
    "d cancel before invoice still uses original invoice",
    claim.rows[0].payload.claimed === true
      && numbered.rows[0].credit_document_ref === claim.rows[0].payload.invoice_number
      && String(numbered.rows[0].external_ref).startsWith("RP" + claim.rows[0].payload.invoice_number + "-"),
    JSON.stringify({ claim: claim.rows[0].payload, order: numbered.rows[0] }),
  );
  await assertLots(db, "stamp after cancel");
}

{
  await db.query(
    `select public.apply_credit_topup($1::uuid, 25, 'cs_live_paid_admin_test', null, 25, null, 'Admin Test', 'admin@example.com', true, true, now())`,
    [otherUser],
  );
  await db.query("select public.claim_credit_package_invoice('cs_live_paid_admin_test')");
  await assertLots(db, "paid admin test topup");
  let failed = false;
  let message = "";
  try {
    await db.query("select public.delete_test_credit_package_invoice('cs_live_paid_admin_test')");
  } catch (error) {
    failed = true;
    message = String(error.message || error);
  }
  const lotLeft = await db.query("select count(*)::int as n from public.credit_lots where topup_session_id = 'cs_live_paid_admin_test'");
  check("e paid document with lot cannot be deleted", failed && message.includes("PAID_INVOICE_HAS_LOT") && lotLeft.rows[0].n === 1, message);
  await assertLots(db, "blocked paid invoice delete");
}

{
  await db.query(
    `select public.apply_admin_test_credit_topup($1::uuid, 25, 'cs_admtest_unused_delete', 'Admin Test', 'Admin Test', 'admin@example.com', true, true, now())`,
    [otherUser],
  );
  await assertLots(db, "unused admin test topup");
  const deleted = await db.query("select public.delete_test_credit_package_invoice('cs_admtest_unused_delete') as payload");
  check("unused unpaid test document can still be deleted", deleted.rows[0].payload.deleted === true, JSON.stringify(deleted.rows[0].payload));
  await assertLots(db, "unused unpaid test delete");
}

console.log(JSON.stringify({ ok: true, results }, null, 2));
await db.close();
