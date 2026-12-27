import Stripe from "https://esm.sh/stripe@17.7.0?target=deno";
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { applyCreditTopUpSession, isCreditTopUpSession } from "../_shared/creditTopup.ts";
import { dispatchTelegram, notifyOrderById } from "../_shared/telegramOrder.ts";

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

const USER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ORDER_NUMBER = /^RP-[A-Z0-9]+$/i;

const parseServices = (raw: string | undefined): string[] => {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map((item) => String(item)) : [String(parsed)];
  } catch {
    return raw.split(",").map((item) => item.trim()).filter(Boolean);
  }
};

const orderNumberFromNote = (note: unknown) => {
  const first = String(note ?? "")
    .split("\n")
    .map((line) => line.trim())
    .find(Boolean) ?? "";
  return ORDER_NUMBER.test(first) ? first.toUpperCase() : "";
};

const presentOrder = (row: Record<string, unknown>, customerEmail: string) => {
  const externalRef = String(row.external_ref ?? "").trim();
  return {
    id: row.id ?? null,
    external_ref: externalRef || null,
    order_number: externalRef || orderNumberFromNote(row.note) || null,
    customer_email: customerEmail || null,
    status: row.status ?? "pending",
    vehicle_brand: row.vehicle_brand ?? "",
    vehicle_model: row.vehicle_model ?? "",
    note: row.note ?? "",
  };
};

const storedNote = (orderNumber: string, customerNote: string) => {
  let engine: string | null = null;
  const kept: string[] = [];
  for (const line of customerNote.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (engine === null && /^Motor:\s*\S/i.test(trimmed)) {
      engine = trimmed.replace(/^Motor:\s*/i, "").trim() || null;
      continue;
    }
    if (ORDER_NUMBER.test(trimmed)) continue;
    kept.push(trimmed);
  }
  return {
    engine,
    note: kept.length > 0 ? `${orderNumber}\n${kept.join("\n")}` : orderNumber,
  };
};

const findUserIdByEmail = async (admin: SupabaseClient, email: string) => {
  const wanted = email.trim().toLowerCase();
  if (!wanted) return null;
  for (let page = 1; page <= 10; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) return null;
    const match = data.users.find((user) => String(user.email ?? "").trim().toLowerCase() === wanted);
    if (match?.id) return match.id;
    if (data.users.length < 200) break;
  }
  return null;
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const { sessionId } = await req.json();
    if (!sessionId || typeof sessionId !== "string" || !sessionId.startsWith("cs_")) {
      return json({ error: "A valid Stripe session id is required" }, 400);
    }

    const stripeKey = Deno.env.get("STRIPE_SECRET_KEY");
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!stripeKey || !supabaseUrl || !serviceKey) {
      return json({ error: "Payment confirmation is not configured" }, 500);
    }

    const stripe = new Stripe(stripeKey);
    const session = await stripe.checkout.sessions.retrieve(sessionId);

    if (session.payment_status !== "paid" && session.status !== "complete") {
      return json({ error: "Payment is not completed" }, 409);
    }

    const supabase = createClient(supabaseUrl, serviceKey);
    const customerEmail = String(session.customer_details?.email || session.customer_email || "").trim().toLowerCase();

    if (isCreditTopUpSession(session)) {
      const applied = await applyCreditTopUpSession(supabase, session);
      if (!applied.ok) {
        return json({ error: "Credit top-up was not applied", code: applied.code }, applied.code === "SERVER" ? 500 : 409);
      }
      return json({ credited: applied.credited, balance: applied.balance, order: null, created: false });
    }

    const { data: existing, error: existingError } = await supabase
      .from("orders")
      .select("id, user_id, vehicle_brand, vehicle_model, status, note, stripe_session_id, external_ref")
      .eq("stripe_session_id", sessionId)
      .maybeSingle();

    if (existingError) {
      console.error("[confirm-checkout] Lookup failed:", JSON.stringify({
        message: existingError.message,
        code: existingError.code,
        details: existingError.details,
        hint: existingError.hint,
      }));
      return json({
        error: existingError.message,
        code: existingError.code,
        details: existingError.details,
        hint: existingError.hint,
      }, 500);
    }

    if (existing) {
      return json({ order: presentOrder(existing, customerEmail), created: false });
    }

    const metadata = session.metadata || {};
    const amountTotal = session.amount_total ? session.amount_total / 100 : 0;
    const fuelRaw = metadata.fuel_type || "";
    const fuelType = fuelRaw === "Diesel" || fuelRaw === "Petrol" ? fuelRaw : "";
    const yearRaw = metadata.year ? String(metadata.year).trim() : "";
    const parsedYear = parseInt(yearRaw, 10);
    const year = !isNaN(parsedYear) && parsedYear >= 1900 && parsedYear <= 2100
      ? String(parsedYear)
      : null;

    let fileUrl: string | null = null;
    const fileUrlRaw = metadata.file_url || "";
    if (fileUrlRaw.trim()) {
      fileUrl = fileUrlRaw.includes("/")
        ? fileUrlRaw.split("/").pop()?.split("?")[0] || null
        : fileUrlRaw.trim();
    }

    const metadataUserId = String(metadata.user_id ?? "").trim();
    const userId = USER_ID.test(metadataUserId)
      ? metadataUserId
      : await findUserIdByEmail(supabase, customerEmail);
    if (!userId) {
      return json({ error: "Customer account was not found" }, 409);
    }

    const timestamp = Date.now().toString(36).toUpperCase();
    const randomSuffix = Math.random().toString(36).substring(2, 5).toUpperCase();
    const orderNumber = `RP-${timestamp}${randomSuffix}`;
    const packed = storedNote(orderNumber, String(metadata.customer_note || ""));
    const serviceTypes = parseServices(metadata.services);

    const orderData = {
      user_id: userId,
      vehicle_brand: metadata.brand || null,
      vehicle_model: metadata.model || null,
      vehicle_year: year,
      engine: packed.engine,
      ecu: metadata.ecu_type || null,
      fuel: fuelType || null,
      services: serviceTypes,
      total_price: Number(amountTotal.toFixed(2)),
      status: "pending",
      file_url: fileUrl,
      note: packed.note,
      stripe_session_id: sessionId,
      legal_consent: metadata.legal_consent === "true",
    };

    const { data: created, error: insertError } = await supabase
      .from("orders")
      .insert([orderData])
      .select("id, user_id, vehicle_brand, vehicle_model, status, note, stripe_session_id, external_ref")
      .single();

    if (insertError || !created) {
      const { data: raced } = await supabase
        .from("orders")
        .select("id, user_id, vehicle_brand, vehicle_model, status, note, stripe_session_id, external_ref")
        .eq("stripe_session_id", sessionId)
        .maybeSingle();

      if (raced) return json({ order: presentOrder(raced, customerEmail), created: false });

      console.error("[confirm-checkout] Insert failed:", JSON.stringify({
        message: insertError?.message,
        code: insertError?.code,
        details: insertError?.details,
        hint: insertError?.hint,
      }));
      return json({
        error: insertError?.message || "Failed to save the order",
        code: insertError?.code || null,
        details: insertError?.details || null,
        hint: insertError?.hint || null,
      }, 500);
    }

    if (created.id) {
      try {
        dispatchTelegram(notifyOrderById(supabase, String(created.id)));
      } catch (telegramError) {
        console.error("[confirm-checkout] telegram", telegramError);
      }
    }

    return json({ order: presentOrder(created, customerEmail), created: true });
  } catch (error) {
    console.error("[confirm-checkout] Error:", error);
    const message = error instanceof Error ? error.message : "Failed to confirm payment";
    return json({ error: message }, 500);
  }
});
