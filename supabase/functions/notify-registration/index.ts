import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { dispatchTelegram, notifyNewRegistration } from "../_shared/telegramOrder.ts";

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

const skipped = () => json({ ok: true, skipped: true });

const USER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FRESH_MS = 15 * 60 * 1000;

const clean = (value: unknown) => String(value ?? "").replace(/\s+/g, " ").trim();

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 200, headers: corsHeaders });
  if (req.method !== "POST") return skipped();

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceKey) return skipped();

    const body = await req.json().catch(() => ({}));
    const payload = body as { userId?: unknown; email?: unknown };
    const userId = clean(payload.userId);
    if (!USER_ID.test(userId)) return skipped();

    const admin = createClient(supabaseUrl, serviceKey);
    const loaded = await admin.auth.admin.getUserById(userId);
    const user = loaded.data.user;
    if (!user) return skipped();

    const createdAt = Date.parse(user.created_at);
    if (!Number.isFinite(createdAt) || Date.now() - createdAt > FRESH_MS) return skipped();

    const accountEmail = clean(user.email).toLowerCase();
    const suppliedEmail = clean(payload.email).toLowerCase();
    if (!accountEmail || (suppliedEmail && suppliedEmail !== accountEmail)) return skipped();

    const claimed = await admin.rpc("claim_registration_notice", { p_user_id: user.id });
    if (claimed.error || claimed.data !== true) {
      if (claimed.error) console.error("[notify-registration] claim", claimed.error.message);
      return skipped();
    }

    const meta = user.user_metadata ?? {};
    let company = clean(meta.company) || clean(meta.company_name) || clean(meta.firma);
    let first = clean(meta.first_name);
    let last = clean(meta.last_name);
    const profile = await admin
      .from("client_profiles")
      .select("company_name, first_name, last_name")
      .eq("id", user.id)
      .maybeSingle();
    if (!profile.error && profile.data) {
      const row = profile.data as { company_name?: unknown; first_name?: unknown; last_name?: unknown };
      company = company || clean(row.company_name);
      first = first || clean(row.first_name);
      last = last || clean(row.last_name);
    }
    const person = [first, last].filter(Boolean).join(" ") || clean(meta.full_name) || clean(meta.name);
    const name = person || company;

    dispatchTelegram(notifyNewRegistration({
      name,
      email: clean(user.email),
      registeredAt: user.created_at,
    }));
    return json({ ok: true });
  } catch (error) {
    console.error("[notify-registration]", error instanceof Error ? error.message : error);
    return json({ ok: true });
  }
});
