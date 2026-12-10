import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { dispatchTelegram, notifyAccountClosed } from "../_shared/telegramOrder.ts";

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

const clean = (value: unknown) => String(value ?? "").replace(/\s+/g, " ").trim();

const packedName = (address: unknown) => {
  const raw = String(address ?? "");
  if (!raw.startsWith("rp1:")) return { person: "", company: "" };
  try {
    const parsed = JSON.parse(raw.slice(4)) as Record<string, unknown>;
    const person = [parsed.firstName, parsed.lastName].map(clean).filter(Boolean).join(" ");
    return { person, company: clean(parsed.company) };
  } catch {
    return { person: "", company: "" };
  }
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 200, headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, code: "METHOD" }, 405);

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !anonKey || !serviceKey) return json({ ok: false, code: "SERVER" }, 500);

    const authorization = req.headers.get("Authorization") ?? "";
    const callerJwt = authorization.replace(/^Bearer\s+/i, "").trim();
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authorization } },
    });
    const { data: userData, error: userError } = await userClient.auth.getUser();
    const user = userData.user;
    if (userError || !user) {
      if (/banned/i.test(userError?.message ?? "")) return json({ ok: true, code: "CLOSED" });
      return json({ ok: false, code: "NOT_AUTHENTICATED" }, 401);
    }

    const body = await req.json().catch(() => ({}));
    const password = String((body as { password?: unknown }).password ?? "");
    const email = clean(user.email);
    if (!email || !password) return json({ ok: false, code: "WRONG_PASSWORD" }, 401);

    const checker = createClient(supabaseUrl, anonKey);
    const signed = await checker.auth.signInWithPassword({ email, password });
    if (signed.error || !signed.data.user || signed.data.user.id !== user.id) {
      return json({ ok: false, code: "WRONG_PASSWORD" }, 401);
    }

    const admin = createClient(supabaseUrl, serviceKey);
    const appMeta = user.app_metadata ?? {};
    const closedAt = clean(appMeta.account_closed_at) || new Date().toISOString();
    const alreadyNotified = Boolean(clean(appMeta.account_closed_notified_at));
    const notifiedAt = clean(appMeta.account_closed_notified_at) || new Date().toISOString();
    const updated = await admin.auth.admin.updateUserById(user.id, {
      ban_duration: "876000h",
      app_metadata: {
        account_closed_at: closedAt,
        account_closed_notified_at: notifiedAt,
      },
    });
    if (updated.error) {
      console.error("[close-account] ban", updated.error.message);
      return json({ ok: false, code: "SERVER" }, 500);
    }

    try {
      const tokens = [signed.data.session?.access_token, callerJwt].map(clean).filter(Boolean);
      for (const token of new Set(tokens)) {
        const ended = await admin.auth.admin.signOut(token, "global");
        if (ended.error) console.error("[close-account] signOut", ended.error.message);
      }

      if (!alreadyNotified) {
        const profile = await admin
          .from("client_profiles")
          .select("company_name, address")
          .eq("id", user.id)
          .maybeSingle();
        const row = (profile.data ?? {}) as { company_name?: unknown; address?: unknown };
        const packed = packedName(row.address);
        const meta = user.user_metadata ?? {};
        const metaPerson = [meta.first_name, meta.last_name].map(clean).filter(Boolean).join(" ")
          || clean(meta.full_name)
          || clean(meta.name);
        const company = clean(row.company_name) || packed.company || clean(meta.company) || clean(meta.company_name);
        const account = await admin.from("credit_accounts").select("balance").eq("user_id", user.id).maybeSingle();
        const balance = Number((account.data as { balance?: unknown } | null)?.balance ?? 0);
        dispatchTelegram(notifyAccountClosed({
          customer: packed.person || metaPerson || company,
          email,
          credits: Number.isFinite(balance) ? balance : 0,
          closedAt,
        }));
      }
    } catch (error) {
      console.error("[close-account] notify", error instanceof Error ? error.message : error);
    }

    return json({ ok: true });
  } catch (error) {
    console.error("[close-account]", error instanceof Error ? error.message : error);
    return json({ ok: false, code: "SERVER" }, 500);
  }
});
