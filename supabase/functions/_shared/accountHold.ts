export type AccountHold = { orders: boolean; credits: boolean };

const clean = (value: unknown) => String(value ?? "").trim();

export const holdFromFields = (row: {
  moderation_status?: unknown;
  moderation_until?: unknown;
  moderation_scope?: unknown;
} | null | undefined): AccountHold => {
  const status = clean(row?.moderation_status);
  if (status === "closed") return { orders: true, credits: true };
  if (status !== "limited") return { orders: false, credits: false };
  const until = Date.parse(clean(row?.moderation_until));
  if (!Number.isFinite(until) || until <= Date.now()) return { orders: false, credits: false };
  const scope = clean(row?.moderation_scope);
  if (scope === "orders_credits") return { orders: true, credits: true };
  if (scope === "orders") return { orders: true, credits: false };
  return { orders: false, credits: false };
};

type ProfileQuery = {
  from: (table: string) => {
    select: (columns: string) => {
      eq: (column: string, value: string) => {
        maybeSingle: () => Promise<{
          data: {
            moderation_status?: unknown;
            moderation_until?: unknown;
            moderation_scope?: unknown;
          } | null;
          error: { message?: string } | null;
        }>;
      };
    };
  };
};

export const accountHold = async (
  admin: ProfileQuery,
  user: { id: string; app_metadata?: Record<string, unknown> | null; banned_until?: string | null },
): Promise<AccountHold> => {
  const closedAt = clean(user.app_metadata?.account_closed_at);
  const bannedUntil = Date.parse(String(user.banned_until ?? ""));
  if (closedAt || (Number.isFinite(bannedUntil) && bannedUntil > Date.now())) {
    return { orders: true, credits: true };
  }
  const loaded = await admin
    .from("client_profiles")
    .select("moderation_status, moderation_until, moderation_scope")
    .eq("id", user.id)
    .maybeSingle();
  if (loaded.error || !loaded.data) return { orders: false, credits: false };
  return holdFromFields(loaded.data);
};
