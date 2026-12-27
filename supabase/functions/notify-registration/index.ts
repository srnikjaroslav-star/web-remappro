import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { notifyNewRegistration } from "../_shared/telegramOrder.ts";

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

const skipped = (reason: string, loud = true) => {
  if (loud) console.error("[notify-registration] skipped", reason);
  return json({ ok: true, skipped: true, reason });
};

const USER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FRESH_MS = 15 * 60 * 1000;

const clean = (value: unknown) => String(value ?? "").replace(/\s+/g, " ").trim();

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 200, headers: corsHeaders });
  if (req.method !== "POST") return skipped("method_not_post");

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceKey) return skipped("missing_supabase_env");

    const body = await req.json().catch(() => ({}));
    const payload = body as { userId?: unknown; email?: unknown };
    const userId = clean(payload.userId);
    if (!USER_ID.test(userId)) return skipped("invalid_user_id");

    const admin = createClient(supabaseUrl, serviceKey);
    const loaded = await admin.auth.admin.getUserById(userId);
    const user = loaded.data.user;
    if (!user) return skipped("user_not_found");

    const createdAt = Date.parse(user.created_at);
    if (!Number.isFinite(createdAt) || Date.now() - createdAt > FRESH_MS) {
      return skipped("account_older_than_15_minutes", false);
    }

    const accountEmail = clean(user.email).toLowerCase();
    const suppliedEmail = clean(payload.email).toLowerCase();
    if (!accountEmail || (suppliedEmail && suppliedEmail !== accountEmail)) {
      return skipped("email_mismatch");
    }

    const profile = await admin
      .from("client_profiles")
      .select("id, company_name, registration_notified_at")
      .eq("id", user.id)
      .maybeSingle();
    if (profile.error) {
      console.error("[notify-registration] profile lookup failed", profile.error.message);
      return skipped("profile_lookup_failed");
    }
    if (!profile.data) return skipped("profile_missing");

    const notifiedAt = clean((profile.data as { registration_notified_at?: unknown }).registration_notified_at);
    if (notifiedAt) return skipped("already_notified", false);

    const claimed = await admin.rpc("claim_registration_notice", { p_user_id: user.id });
    if (claimed.error) {
      console.error("[notify-registration] claim failed", claimed.error.message);
      return skipped("claim_failed");
    }
    if (claimed.data !== true) return skipped("claim_rejected");

    const meta = user.user_metadata ?? {};
    const row = profile.data as { company_name?: unknown };
    const company = clean(meta.company) || clean(meta.company_name) || clean(meta.firma) || clean(row.company_name);
    const first = clean(meta.first_name);
    const last = clean(meta.last_name);
    const person = [first, last].filter(Boolean).join(" ") || clean(meta.full_name) || clean(meta.name);
    const name = person || company;

    const sent = await notifyNewRegistration({
      name,
      email: clean(user.email),
      registeredAt: user.created_at,
    });
    if (!sent) {
      console.error("[notify-registration] telegram send failed after claim", user.id);
      return json({ ok: false, sent: false, reason: "telegram_send_failed" });
    }
    return json({ ok: true, sent: true });
  } catch (error) {
    console.error("[notify-registration]", error instanceof Error ? error.message : error);
    return json({ ok: false, sent: false, reason: "unexpected_error" });
  }
});
