import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { isDatabaseAdmin } from "../_shared/operatingStatus.ts";
import {
  buildCreditOrderLinks,
  type CreditLinkOrder,
  type CreditLinkTopup,
  type CreditLinkTx,
} from "../_shared/creditOrderLinks.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

const pageAll = async <T>(
  load: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
) => {
  const rows: T[] = [];
  const pageSize = 1000;
  for (let from = 0; ; from += pageSize) {
    const page = await load(from, from + pageSize - 1);
    if (page.error) throw new Error(page.error.message);
    const batch = page.data ?? [];
    rows.push(...batch);
    if (batch.length < pageSize) break;
  }
  return rows;
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 200, headers: corsHeaders });

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !anonKey || !serviceKey) return json({ ok: false }, 500);

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
    });
    const { data: userData, error: userError } = await userClient.auth.getUser();
    const user = userData.user;
    if (userError || !user) return json({ ok: false, code: "NOT_AUTHENTICATED" }, 401);

    let ownOnly = false;
    try {
      const body = await req.json();
      ownOnly = Boolean(body && typeof body === "object" && (body as { ownOnly?: unknown }).ownOnly === true);
    } catch {
      ownOnly = false;
    }

    const admin = createClient(supabaseUrl, serviceKey);
    const scoped = ownOnly || !isDatabaseAdmin(user);
    const userFilter = scoped ? user.id : "";

    const topups = await pageAll<CreditLinkTopup>((from, to) => {
      let query = admin
        .from("credit_topups")
        .select("user_id, invoice_number, credits, amount, created_at")
        .order("created_at", { ascending: true })
        .range(from, to);
      if (userFilter) query = query.eq("user_id", userFilter);
      return query;
    });

    const transactions = await pageAll<CreditLinkTx>((from, to) => {
      let query = admin
        .from("credit_transactions")
        .select("id, user_id, amount, order_id, note, created_at")
        .order("created_at", { ascending: true })
        .range(from, to);
      if (userFilter) query = query.eq("user_id", userFilter);
      return query;
    });

    const orders = await pageAll<CreditLinkOrder>((from, to) => {
      let query = admin
        .from("orders")
        .select("id, user_id, external_ref, credit_document_ref, status, credit_note_number, created_at")
        .order("created_at", { ascending: true })
        .range(from, to);
      if (userFilter) query = query.eq("user_id", userFilter);
      return query;
    });

    const rows = buildCreditOrderLinks(topups, transactions, orders);
    const ordersById = new Map(orders.map((row) => [row.id, row]));
    for (const row of rows) {
      const current = ordersById.get(row.order_id);
      const stored = String(current?.credit_document_ref ?? current?.external_ref ?? "").trim();
      if (!current || stored === row.display_number) continue;
      if (stored && !/^RP-[A-Z0-9]+$/i.test(stored)) continue;
      const patch: Record<string, string> = { external_ref: row.display_number, credit_document_ref: row.display_number };
      if (row.external_ref) patch.external_ref = row.external_ref;
      patch.credit_document_ref = row.manual ? row.display_number : row.invoice_number;
      const saved = await admin.from("orders").update(patch).eq("id", row.order_id);
      if (saved.error && /external_ref|credit_document_ref|order_number/i.test(saved.error.message)) {
        await admin.from("orders").update({ external_ref: row.display_number, credit_document_ref: row.display_number }).eq("id", row.order_id);
      }
    }
    return json({ ok: true, rows });
  } catch (error) {
    console.error("[list-credit-order-links]", error);
    return json({ ok: false }, 500);
  }
});
