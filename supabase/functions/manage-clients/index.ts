import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { clientMailShell, loadEmailSupplierFooter, sendClientEmail } from "../_shared/clientNotice.ts";
import { isFunctionAdmin } from "../_shared/operatingStatus.ts";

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

const callerIsAdmin = (user: { email?: string | null; app_metadata?: Record<string, unknown> | null; user_metadata?: Record<string, unknown> | null }) => {
  if (isFunctionAdmin(user)) return true;
  const configured = (Deno.env.get("ADMIN_EMAIL") || "").trim().toLowerCase();
  const email = String(user.email ?? "").trim().toLowerCase();
  return Boolean(configured) && email === configured;
};

const mainAdminLocked = (
  account: { id?: string; email?: string | null },
  caller: { id?: string },
) => {
  if (account.id && caller.id && account.id === caller.id) return true;
  const email = String(account.email ?? "").trim().toLowerCase();
  if (email === "info@remappro.eu") return true;
  const configured = String(Deno.env.get("ADMIN_EMAIL") ?? "").trim().toLowerCase();
  return Boolean(configured) && email === configured;
};

const mailLanguage = (value: unknown): "SK" | "EN" | null => {
  const raw = String(value ?? "").trim().toUpperCase();
  if (!raw) return null;
  if (raw === "EN" || raw.startsWith("EN")) return "EN";
  if (raw === "SK" || raw.startsWith("SK")) return "SK";
  return null;
};

const accountMailLanguage = (metadata: unknown, profileLanguage: unknown): "SK" | "EN" =>
  mailLanguage((metadata as { language?: unknown } | null)?.language) || mailLanguage(profileLanguage) || "SK";

const moderationNotice = (input: {
  language: "SK" | "EN";
  status: "active" | "limited" | "closed";
  untilLabel: string;
  scope: string;
}) => {
  const ordersAndCredits = input.scope === "orders_credits";
  if (input.language === "EN") {
    let message = "Your REMAPPRO account is active. You can place orders and use credits without restriction.";
    if (input.status === "closed") {
      message = "Your REMAPPRO account has been closed. Sign-in, new orders and the use of credits are no longer available.";
    } else if (input.status === "limited") {
      const limit = ordersAndCredits ? "Limited orders and credits." : "Limited orders.";
      message = `Your REMAPPRO account is limited until ${input.untilLabel}. ${limit}`;
    }
    return { subject: "REMAPPRO account status", message, reasonLabel: "Reason" };
  }
  let message = "Váš účet REMAPPRO je aktívny. Objednávky aj kredity môžete používať bez obmedzenia.";
  if (input.status === "closed") {
    message = "Váš účet REMAPPRO bol zrušený. Prihlásenie, nové objednávky a používanie kreditov nie sú dostupné.";
  } else if (input.status === "limited") {
    const limit = ordersAndCredits ? "Obmedzené objednávky a kredity." : "Obmedzené objednávky.";
    message = `Váš účet REMAPPRO má do ${input.untilLabel}. ${limit}`;
  }
  return { subject: "Stav účtu REMAPPRO", message, reasonLabel: "Dôvod" };
};

const orderIdOf = (value: unknown) => {
  const orderId = String(value ?? "").trim();
  return /^[0-9a-f-]{36}$/i.test(orderId) ? orderId : null;
};

const realLabel = (value: unknown) => {
  const text = String(value ?? "").trim();
  if (!text || text.includes("@")) return "";
  return text;
};

const packedProfile = (address: unknown) => {
  const raw = String(address ?? "");
  if (!raw.startsWith("rp1:")) return {} as Record<string, unknown>;
  try {
    const parsed = JSON.parse(raw.slice(4));
    return parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !anonKey || !serviceKey) {
      return json({ ok: false, code: "SERVER" }, 500);
    }

    const authHeader = req.headers.get("Authorization") ?? "";
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userData, error: userError } = await userClient.auth.getUser();
    const caller = userData.user;
    if (userError || !caller || !callerIsAdmin(caller)) {
      return json({ ok: false, code: "FORBIDDEN" });
    }

    const body = await req.json().catch(() => ({}));
    const admin = createClient(supabaseUrl, serviceKey);

    if (body.action === "list") {
      const users: { id: string; email?: string; created_at?: string; banned_until?: string | null; user_metadata?: Record<string, unknown>; app_metadata?: Record<string, unknown> }[] = [];
      for (let page = 1; page <= 10; page += 1) {
        const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
        if (error) break;
        users.push(...data.users);
        if (data.users.length < 200) break;
      }

      const { data: accounts, error: accountError } = await admin
        .from("credit_accounts")
        .select("user_id, balance");
      if (accountError) return json({ ok: false, code: "SERVER" }, 500);

      const { data: profiles, error: profileError } = await admin
        .from("client_profiles")
        .select("id, company_name, address, language");
      if (profileError) return json({ ok: false, code: "SERVER" }, 500);

      const moderationById = new Map<string, {
        moderation_status?: string | null;
        moderation_until?: string | null;
        moderation_scope?: string | null;
        moderation_reason?: string | null;
      }>();
      const moderationRows = await admin
        .from("client_profiles")
        .select("id, moderation_status, moderation_until, moderation_scope, moderation_reason");
      if (!moderationRows.error) {
        for (const row of moderationRows.data ?? []) {
          const id = String((row as { id?: string }).id ?? "");
          if (id) moderationById.set(id, row as {
            moderation_status?: string | null;
            moderation_until?: string | null;
            moderation_scope?: string | null;
            moderation_reason?: string | null;
          });
        }
      }

      const balances = new Map(
        (accounts ?? []).map((account) => [account.user_id as string, Number(account.balance)]),
      );
      const usersById = new Map(users.map((user) => [user.id, user]));

      const clients = (profiles ?? [])
        .map((profile) => {
          const row = profile as { id?: string; company_name?: string; address?: string; language?: string | null };
          const id = String(row.id ?? "");
          const user = usersById.get(id);
          const meta = user?.user_metadata ?? {};
          const packed = packedProfile(row.address);
          const packedPerson = [packed.firstName, packed.lastName].map((part) => realLabel(part)).filter(Boolean).join(" ");
          const metaPerson = [meta.first_name, meta.last_name].map((part) => realLabel(part)).filter(Boolean).join(" ")
            || realLabel(meta.full_name || meta.name);
          const company = realLabel(row.company_name) || realLabel(meta.company || meta.company_name || meta.firma);
          const closedAt = String(user?.app_metadata?.account_closed_at ?? "").trim();
          const bannedUntil = Date.parse(String(user?.banned_until ?? ""));
          const moderation = moderationById.get(id);
          const moderationStatus = String(moderation?.moderation_status ?? "").trim();
          const closed = Boolean(closedAt)
            || (Number.isFinite(bannedUntil) && bannedUntil > Date.now())
            || moderationStatus === "closed";
          return {
            id,
            email: String(user?.email ?? packed.email ?? "").trim(),
            name: packedPerson || metaPerson,
            company,
            balance: balances.get(id) ?? 0,
            createdAt: user?.created_at ?? null,
            closed,
            moderationStatus: moderationStatus === "limited" || moderationStatus === "closed" ? moderationStatus : "active",
            moderationUntil: moderation?.moderation_until ?? null,
            moderationScope: moderation?.moderation_scope ?? null,
            moderationReason: String(moderation?.moderation_reason ?? ""),
            language: accountMailLanguage(meta, row.language),
          };
        })
        .filter((client) => /^[0-9a-f-]{36}$/i.test(client.id))
        .sort((a, b) => a.email.localeCompare(b.email, "sk"));

      return json({ ok: true, clients });
    }

    const ledgerCode = (message: string) => {
      if (message.includes("INSUFFICIENT_CREDITS")) return "INSUFFICIENT_CREDITS";
      if (message.includes("NO_ACCOUNT")) return "NO_ACCOUNT";
      if (message.includes("INVALID_ORDER")) return "INVALID_ORDER";
      if (message.includes("INVALID_AMOUNT")) return "INVALID_AMOUNT";
      return "SERVER";
    };

    if (body.action === "adjust" || body.action === "charge" || body.action === "restore") {
      const userId = String(body.userId ?? "");
      if (!/^[0-9a-f-]{36}$/i.test(userId)) {
        return json({ ok: false, code: "INVALID_AMOUNT" });
      }
      const amount = Math.round(Number(String(body.amount).replace(",", ".")) * 100) / 100;
      if (!Number.isFinite(amount) || amount <= 0 || amount > 100000) {
        return json({ ok: false, code: "INVALID_AMOUNT" });
      }
      const orderId = orderIdOf(body.orderId);
      let delta = 0;
      let note = "";
      if (body.action === "adjust") {
        const direction = body.direction === "subtract" ? "subtract" : body.direction === "add" ? "add" : "";
        if (!direction) return json({ ok: false, code: "INVALID_AMOUNT" });
        delta = direction === "subtract" ? -amount : amount;
        note = direction === "add" ? "Ručné pripísanie" : "Ručné odrátanie";
      } else if (body.action === "charge") {
        if (!orderId) return json({ ok: false, code: "INVALID_ORDER" });
        const { data, error } = await admin.rpc("charge_completion_once", {
          p_user_id: userId,
          p_amount: amount,
          p_order_id: orderId,
        });
        if (error) {
          const code = ledgerCode(error.message ?? "");
          return json({ ok: false, code }, code === "SERVER" ? 500 : 200);
        }
        return json({
          ok: true,
          balance: Number(data?.balance),
          charged: data?.charged === true,
          userId,
        });
      } else {
        if (!orderId) return json({ ok: false, code: "INVALID_ORDER" });
        delta = amount;
        note = "Vrátenie po neúspešnom dokončení";
      }

      const { data, error } = await admin.rpc("adjust_client_credits", {
        p_user_id: userId,
        p_delta: delta,
        p_note: note,
        p_order_id: orderId,
      });
      if (error) {
        const code = ledgerCode(error.message ?? "");
        return json({ ok: false, code }, code === "SERVER" ? 500 : 200);
      }
      return json({ ok: true, balance: Number(data?.balance), userId });
    }

    if (body.action === "refund-order" || body.action === "cancel-order") {
      const orderId = orderIdOf(body.orderId);
      if (!orderId) return json({ ok: false, code: "INVALID_ORDER" });

      let orderStatus = "";
      if (body.action === "cancel-order") {
        const { data: order, error: orderError } = await admin
          .from("orders")
          .select("id, status")
          .eq("id", orderId)
          .maybeSingle();
        if (orderError || !order) {
          return json({ ok: false, code: "NOT_FOUND", message: orderError?.message ?? "Order not found" });
        }
        orderStatus = String(order.status ?? "");
      }

      const { data, error } = await admin.rpc("refund_order_credits", { p_order_id: orderId });
      if (error) {
        const code = ledgerCode(error.message ?? "");
        return json({ ok: false, code, message: error.message }, code === "SERVER" ? 500 : 200);
      }

      if (body.action === "cancel-order" && orderStatus !== "cancelled") {
        const { error: updateError } = await admin
          .from("orders")
          .update({ status: "cancelled" })
          .eq("id", orderId);
        if (updateError) {
          return json({ ok: false, code: "SERVER", message: updateError.message }, 500);
        }
      }

      return json({
        ok: true,
        refunded: Number(data?.refunded) || 0,
        balance: data?.balance === null || data?.balance === undefined ? null : Number(data.balance),
        userId: data?.user_id ?? null,
      });
    }

    if (body.action === "set-moderation") {
      const userId = String(body.userId ?? "");
      if (!/^[0-9a-f-]{36}$/i.test(userId)) return json({ ok: false, code: "INVALID" }, 400);
      const status = body.status === "limited" || body.status === "closed" ? body.status : body.status === "active" ? "active" : "";
      if (!status) return json({ ok: false, code: "INVALID" }, 400);
      const scope = body.scope === "orders_credits" ? "orders_credits" : body.scope === "orders" ? "orders" : "";
      const untilRaw = String(body.until ?? "").trim();
      const untilMs = Date.parse(untilRaw);
      if (status === "limited") {
        if (!scope || !Number.isFinite(untilMs) || untilMs <= Date.now()) {
          return json({ ok: false, code: "INVALID" }, 400);
        }
      }
      const reason = String(body.reason ?? "").replace(/\s+/g, " ").trim().slice(0, 500);
      const target = await admin.auth.admin.getUserById(userId);
      const account = target.data.user;
      if (!account) return json({ ok: false, code: "NOT_FOUND" }, 404);
      if (status === "closed" && mainAdminLocked(account, caller)) {
        return json({
          ok: false,
          code: "ADMIN_PROTECTED",
          message: "Hlavný administrátorský účet nie je možné zrušiť.",
        }, 403);
      }
      const patch = {
        moderation_status: status,
        moderation_until: status === "limited" ? new Date(untilMs).toISOString() : null,
        moderation_scope: status === "limited" ? scope : null,
        moderation_reason: reason,
      };
      const saved = await admin.from("client_profiles").update(patch).eq("id", userId).select("id");
      if (saved.error || (saved.data?.length ?? 0) === 0) {
        console.error("[manage-clients] moderation", saved.error?.message ?? "no row");
        return json({ ok: false, code: saved.error ? "SERVER" : "NOT_FOUND" }, saved.error ? 500 : 404);
      }

      const previousClosed = String(account.app_metadata?.account_closed_at ?? "").trim();
      const authUpdate = await admin.auth.admin.updateUserById(userId, {
        ban_duration: status === "closed" ? "876000h" : "none",
        app_metadata: {
          account_closed_at: status === "closed" ? (previousClosed || new Date().toISOString()) : null,
        },
      });
      if (authUpdate.error) {
        console.error("[manage-clients] moderation auth", authUpdate.error.message);
        return json({ ok: false, code: "SERVER" }, 500);
      }

      let emailed = false;
      if (body.notify === true) {
        const recipient = String(account.email ?? "").trim();
        const storedLanguage = await admin.from("client_profiles").select("language").eq("id", userId).maybeSingle();
        const language = accountMailLanguage(account.user_metadata, storedLanguage.data?.language);
        const untilLabel = status === "limited"
          ? new Intl.DateTimeFormat(language === "EN" ? "en-GB" : "sk-SK", {
            timeZone: "Europe/Bratislava",
            day: "2-digit",
            month: "2-digit",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit",
          }).format(new Date(untilMs))
          : "";
        const notice = moderationNotice({ language, status, untilLabel, scope });
        const safeReason = reason
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;");
        const reasonHtml = safeReason ? `<p style="margin:16px 0 0;"><strong>${notice.reasonLabel}:</strong> ${safeReason}</p>` : "";
        const footer = await loadEmailSupplierFooter(admin);
        emailed = await sendClientEmail({
          to: recipient,
          subject: notice.subject,
          html: clientMailShell(
            notice.subject,
            `<p style="margin:0;">${notice.message}</p>${reasonHtml}`,
            language,
            footer,
          ),
        });
      }
      return json({ ok: true, emailed });
    }

    return json({ ok: false, code: "INVALID_AMOUNT" });
  } catch (error) {
    console.error("[manage-clients]", error);
    return json({ ok: false, code: "SERVER" }, 500);
  }
});
