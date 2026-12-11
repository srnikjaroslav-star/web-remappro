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

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const STRIPE_API_VERSION = "2026-11-18.endive";

const euros = (cents: number) => Math.round(cents) / 100;

const dayStamp = (value: string, end: boolean) => {
  const stamp = Date.parse(`${value}T${end ? "23:59:59" : "00:00:00"}Z`);
  return Number.isFinite(stamp) ? Math.floor(stamp / 1000) : 0;
};

const ymdFromUnix = (unix: number) => {
  const date = new Date(unix * 1000);
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

type Payout = { id: string; amount: number; currency: string; arrival_date: number; status: string };
type BalanceSource = {
  id?: string;
  payment_intent?: string | { id?: string } | null;
};
type BalanceTx = {
  id: string;
  amount: number;
  fee: number;
  net: number;
  type: string;
  source?: string | BalanceSource | null;
};
type StripeClient = {
  payouts: {
    list: (params: { arrival_date: { gte: number; lte: number }; limit: number; starting_after?: string }) => Promise<{ data: Payout[]; has_more: boolean }>;
  };
  balanceTransactions: {
    list: (params: { payout: string; limit: number; starting_after?: string; expand?: string[] }) => Promise<{ data: BalanceTx[]; has_more: boolean }>;
  };
};

const paymentIntentOf = (source: BalanceTx["source"]) => {
  if (!source || typeof source === "string") return "";
  const intent = source.payment_intent;
  if (typeof intent === "string") return intent.trim();
  if (intent && typeof intent.id === "string") return intent.id.trim();
  return "";
};

const openStripe = async (secretKey: string): Promise<StripeClient> => {
  const { default: Stripe } = await import("npm:stripe@17.7.0");
  return new Stripe(secretKey, { apiVersion: STRIPE_API_VERSION }) as StripeClient;
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 200, headers: corsHeaders });

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const stripeKey = Deno.env.get("STRIPE_SECRET_KEY");
    if (!supabaseUrl || !anonKey) return json({ ok: false, code: "NOT_CONFIGURED" }, 500);
    if (!stripeKey) return json({ ok: false, code: "NOT_CONFIGURED" }, 500);

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
    });
    const { data: userData, error: userError } = await userClient.auth.getUser();
    const user = userData.user;
    if (userError || !user || !isDatabaseAdmin(user)) return json({ ok: false, code: "FORBIDDEN" }, 403);

    const body = await req.json().catch(() => ({})) as { from?: unknown; to?: unknown };
    const from = String(body.from ?? "").trim();
    const to = String(body.to ?? "").trim();
    if (!DAY.test(from) || !DAY.test(to) || from > to) return json({ ok: false, code: "INVALID_RANGE" }, 400);

    const stripe = await openStripe(stripeKey);
    const payouts: Payout[] = [];
    let startingAfter = "";
    while (payouts.length < 40) {
      const page = await stripe.payouts.list({
        arrival_date: { gte: dayStamp(from, false), lte: dayStamp(to, true) },
        limit: 100,
        ...(startingAfter ? { starting_after: startingAfter } : {}),
      });
      payouts.push(...page.data);
      if (!page.has_more || page.data.length === 0) break;
      startingAfter = page.data[page.data.length - 1]?.id ?? "";
      if (!startingAfter) break;
    }

    const rows = [];
    const chargeFees = new Map<string, { feeCents: number; netCents: number }>();
    for (const payout of payouts.slice(0, 40)) {
      let grossCents = 0;
      let feeCents = 0;
      let netCents = 0;
      let cursor = "";
      for (let page = 0; page < 8; page += 1) {
        const listed = await stripe.balanceTransactions.list({
          payout: payout.id,
          limit: 100,
          expand: ["data.source"],
          ...(cursor ? { starting_after: cursor } : {}),
        });
        for (const item of listed.data) {
          if (item.type === "payout") continue;
          grossCents += item.amount;
          feeCents += item.fee;
          netCents += item.net;
          const intent = paymentIntentOf(item.source);
          if (intent && item.amount > 0 && item.type !== "refund") {
            const current = chargeFees.get(intent) ?? { feeCents: 0, netCents: 0 };
            current.feeCents += item.fee;
            current.netCents += item.net;
            chargeFees.set(intent, current);
          }
        }
        if (!listed.has_more || listed.data.length === 0) break;
        cursor = listed.data[listed.data.length - 1]?.id ?? "";
        if (!cursor) break;
      }
      const bankCents = payout.amount;
      rows.push({
        id: payout.id,
        arrivalDate: ymdFromUnix(payout.arrival_date),
        status: payout.status,
        currency: String(payout.currency || "eur").toLowerCase(),
        gross: euros(grossCents),
        fee: euros(feeCents),
        net: euros(bankCents || netCents),
      });
    }

    const gross = euros(rows.reduce((sum, row) => sum + Math.round(row.gross * 100), 0));
    const fee = euros(rows.reduce((sum, row) => sum + Math.round(row.fee * 100), 0));
    const net = euros(rows.reduce((sum, row) => sum + Math.round(row.net * 100), 0));
    const documentFees: { invoiceNumber: string; fee: number; net: number }[] = [];
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (serviceKey && chargeFees.size > 0) {
      const admin = createClient(supabaseUrl, serviceKey);
      const linked = await admin
        .from("credit_topups")
        .select("invoice_number, payment_intent_id")
        .not("invoice_number", "is", null);
      if (!linked.error) {
        for (const row of linked.data ?? []) {
          const invoiceNumber = String((row as { invoice_number?: string | null }).invoice_number ?? "").trim();
          const intent = String((row as { payment_intent_id?: string | null }).payment_intent_id ?? "").trim();
          const charge = intent ? chargeFees.get(intent) : undefined;
          if (!invoiceNumber || !charge) continue;
          documentFees.push({
            invoiceNumber,
            fee: euros(charge.feeCents),
            net: euros(charge.netCents),
          });
        }
      }
    }
    return json({ ok: true, payouts: rows, gross, fee, net, documentFees });
  } catch (error) {
    console.error("[list-stripe-payouts]", error);
    return json({ ok: false, code: "STRIPE_FAILED" }, 500);
  }
});
