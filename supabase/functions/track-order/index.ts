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

const ORDER_NUMBER = /^(RP[0-9]{8}-[0-9]+|RP-MAN-[0-9]{4}-[0-9]+|RP-[A-Z0-9]+)$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const firstNoteLine = (note: unknown) =>
  String(note ?? "")
    .split("\n")
    .map((line) => line.trim())
    .find(Boolean) ?? "";

const publicOrderNumber = (row: { external_ref?: unknown; note?: unknown }, fallback: string) => {
  const external = String(row.external_ref ?? "").trim().toUpperCase();
  if (external) return external;
  const tagged = firstNoteLine(row.note).toUpperCase();
  return /^RP-[A-Z0-9]+$/.test(tagged) ? tagged : fallback;
};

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
    const byExternal = await admin
      .from("orders")
      .select("user_id, status, vehicle_brand, vehicle_model, note, external_ref")
      .eq("external_ref", orderNumber)
      .limit(2);

    if (byExternal.error) {
      console.error("[track-order] lookup failed");
      return json({ error: "Tracking failed" }, 500);
    }

    let match = (byExternal.data ?? [])[0] ?? null;
    if (!match) {
      const byNote = await admin
        .from("orders")
        .select("user_id, status, vehicle_brand, vehicle_model, note, external_ref")
        .like("note", `${orderNumber}%`)
        .limit(20);
      if (byNote.error) {
        console.error("[track-order] lookup failed");
        return json({ error: "Tracking failed" }, 500);
      }
      match = (byNote.data ?? []).find((row) => firstNoteLine(row.note).toUpperCase() === orderNumber) ?? null;
    }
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
      order_number: publicOrderNumber(match, orderNumber),
      status: match.status ?? "pending",
      vehicle_brand: match.vehicle_brand ?? "",
      vehicle_model: match.vehicle_model ?? "",
    });
  } catch (error) {
    console.error("[track-order] error", error instanceof Error ? error.message : "unknown");
    return json({ error: "Tracking failed" }, 500);
  }
});
