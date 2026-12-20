import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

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

const ORDER_NUMBER = /^RP-[A-Z0-9]+$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const firstNoteLine = (note: unknown) =>
  String(note ?? "")
    .split("\n")
    .map((line) => line.trim())
    .find(Boolean) ?? "";

const notFound = () => json({ error: "Order not found" }, 404);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceKey) {
      return json({ error: "Tracking is not configured" }, 500);
    }

    const body = await req.json().catch(() => ({}));
    const orderNumber = String((body as { orderNumber?: unknown }).orderNumber ?? "").trim().toUpperCase();
    const email = String((body as { email?: unknown }).email ?? "").trim().toLowerCase();

    if (!ORDER_NUMBER.test(orderNumber) || !EMAIL.test(email)) {
      return notFound();
    }

    const admin = createClient(supabaseUrl, serviceKey);
    const { data: rows, error } = await admin
      .from("orders")
      .select("user_id, status, vehicle_brand, vehicle_model, note")
      .like("note", `${orderNumber}%`)
      .limit(20);

    if (error) {
      console.error("[track-order] lookup failed");
      return json({ error: "Tracking failed" }, 500);
    }

    const match = (rows ?? []).find((row) => firstNoteLine(row.note).toUpperCase() === orderNumber);
    const userId = String(match?.user_id ?? "").trim();
    if (!match || !userId) {
      return notFound();
    }

    const { data: userData, error: userError } = await admin.auth.admin.getUserById(userId);
    const ownerEmail = String(userData?.user?.email ?? "").trim().toLowerCase();
    if (userError || !ownerEmail || ownerEmail !== email) {
      return notFound();
    }

    return json({
      order_number: orderNumber,
      status: match.status ?? "pending",
      vehicle_brand: match.vehicle_brand ?? "",
      vehicle_model: match.vehicle_model ?? "",
    });
  } catch (error) {
    console.error("[track-order] error", error instanceof Error ? error.message : "unknown");
    return json({ error: "Tracking failed" }, 500);
  }
});
