import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { isDatabaseAdmin } from "../_shared/operatingStatus.ts";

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

const text = (value: unknown) => String(value ?? "").trim();
const num = (value: unknown) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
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

    let allocationQuery = admin
      .from("credit_order_allocations")
      .select("id, user_id, order_id, invoice_number, credits, status, created_at")
      .order("created_at", { ascending: true });
    if (userFilter) allocationQuery = allocationQuery.eq("user_id", userFilter);
    const allocations = await allocationQuery;
    if (allocations.error) throw new Error(allocations.error.message);

    let orderQuery = admin
      .from("orders")
      .select("id, user_id, external_ref, credit_document_ref, status, credit_note_number, created_at, total_price");
    if (userFilter) orderQuery = orderQuery.eq("user_id", userFilter);
    const orders = await orderQuery;
    if (orders.error) throw new Error(orders.error.message);

    let lotQuery = admin
      .from("credit_lots")
      .select("user_id, invoice_number, credits, remaining");
    if (userFilter) lotQuery = lotQuery.eq("user_id", userFilter);
    const lots = await lotQuery;
    if (lots.error) throw new Error(lots.error.message);

    let topupQuery = admin
      .from("credit_topups")
      .select("user_id, invoice_number, credits, amount");
    if (userFilter) topupQuery = topupQuery.eq("user_id", userFilter);
    const topups = await topupQuery;
    if (topups.error) throw new Error(topups.error.message);

    const ordersById = new Map((orders.data ?? []).map((row) => [String(row.id), row]));
    const orderCancelled = (order: { status?: unknown; credit_note_number?: unknown } | undefined) =>
      Boolean(order && (order.status === "cancelled" || text(order.credit_note_number)));
    const rows = [];
    const seen = new Set<string>();
    for (const allocation of allocations.data ?? []) {
      const orderId = text(allocation.order_id);
      if (!orderId || seen.has(`${orderId}:${text(allocation.invoice_number)}`)) continue;
      seen.add(`${orderId}:${text(allocation.invoice_number)}`);
      const order = ordersById.get(orderId);
      const invoiceNumber = text(allocation.invoice_number);
      const displayNumber = text(order?.external_ref);
      if (!displayNumber) continue;
      rows.push({
        order_id: orderId,
        user_id: text(allocation.user_id),
        display_number: displayNumber,
        external_ref: displayNumber,
        invoice_number: invoiceNumber,
        manual: !invoiceNumber,
        cancelled: Boolean(order && (order.status === "cancelled" || text(order.credit_note_number))),
        document_label: invoiceNumber || displayNumber,
        credits: num(allocation.credits),
        allocation_status: text(allocation.status),
      });
    }

    const invoices = new Map<string, {
      invoice_number: string;
      user_id: string;
      credits: number;
      remaining: number;
      spent: number;
      has_lot: boolean;
      order_ids: Set<string>;
    }>();
    const ensureInvoice = (invoiceNumber: string, userId: string, credits: number) => {
      const current = invoices.get(invoiceNumber) ?? {
        invoice_number: invoiceNumber,
        user_id: userId,
        credits: 0,
        remaining: 0,
        spent: 0,
        has_lot: false,
        order_ids: new Set<string>(),
      };
      if (!current.user_id) current.user_id = userId;
      if (credits > 0 && current.credits === 0) current.credits = credits;
      invoices.set(invoiceNumber, current);
      return current;
    };
    for (const topup of topups.data ?? []) {
      const invoiceNumber = text(topup.invoice_number);
      if (!invoiceNumber) continue;
      ensureInvoice(invoiceNumber, text(topup.user_id), num(topup.credits) || num(topup.amount));
    }
    for (const lot of lots.data ?? []) {
      const invoiceNumber = text(lot.invoice_number);
      if (!invoiceNumber) continue;
      const current = ensureInvoice(invoiceNumber, text(lot.user_id), 0);
      current.has_lot = true;
      current.credits = Math.round((current.credits + (current.credits === 0 ? num(lot.credits) : 0)) * 100) / 100;
      current.remaining = Math.round((current.remaining + num(lot.remaining)) * 100) / 100;
    }
    for (const allocation of allocations.data ?? []) {
      const invoiceNumber = text(allocation.invoice_number);
      const current = invoices.get(invoiceNumber);
      if (!current || text(allocation.status) !== "spent") continue;
      current.spent = Math.round((current.spent + num(allocation.credits)) * 100) / 100;
      if (text(allocation.order_id)) current.order_ids.add(text(allocation.order_id));
    }
    for (const order of orders.data ?? []) {
      const invoiceNumber = text(order.credit_document_ref);
      if (!/^[0-9]{8}$/.test(invoiceNumber)) continue;
      const current = invoices.get(invoiceNumber);
      if (!current) continue;
      current.order_ids.add(String(order.id));
    }
    for (const current of invoices.values()) {
      if (!current.has_lot) current.remaining = 0;
    }

    return json({
      ok: true,
      rows,
      invoices: [...invoices.values()].map((row) => ({
        invoice_number: row.invoice_number,
        user_id: row.user_id,
        credits: row.credits,
        remaining: row.remaining,
        spent: row.spent,
        order_count: [...row.order_ids].filter((orderId) => !orderCancelled(ordersById.get(orderId))).length,
        orders: [
          ...[...row.order_ids].map((orderId) => {
            const order = ordersById.get(orderId);
            const cancelled = orderCancelled(order);
            const allocated = (allocations.data ?? [])
              .filter((allocation) => text(allocation.order_id) === orderId && text(allocation.invoice_number) === row.invoice_number && text(allocation.status) === "spent")
              .reduce((sum, allocation) => sum + num(allocation.credits), 0);
            return {
              order_id: orderId,
              display_number: text(order?.external_ref),
              status: text(order?.status),
              cancelled,
              manual: false,
              credits: cancelled ? 0 : allocated,
            };
          }),
          ...(allocations.data ?? [])
            .filter((allocation) => text(allocation.invoice_number) === row.invoice_number && text(allocation.status) === "spent" && !text(allocation.order_id))
            .map((allocation) => ({
              order_id: `manual:${text(allocation.id)}`,
              display_number: "",
              status: "manual",
              cancelled: false,
              manual: true,
              credits: num(allocation.credits),
            })),
        ],
      })),
    });
  } catch (error) {
    console.error("[list-credit-order-links]", error);
    return json({ ok: false }, 500);
  }
});
