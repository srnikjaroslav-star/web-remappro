export type ModerationMode = 'active' | 'limited' | 'closed';
export type ModerationScope = 'orders' | 'orders_credits';

export type AccountHold = { orders: boolean; credits: boolean };

const clean = (value: unknown) => String(value ?? '').trim();

export const holdFromModeration = (row: {
  moderation_status?: unknown;
  moderation_until?: unknown;
  moderation_scope?: unknown;
} | null | undefined): AccountHold => {
  const status = clean(row?.moderation_status);
  if (status === 'closed') return { orders: true, credits: true };
  if (status !== 'limited') return { orders: false, credits: false };
  const until = Date.parse(clean(row?.moderation_until));
  if (!Number.isFinite(until) || until <= Date.now()) return { orders: false, credits: false };
  const scope = clean(row?.moderation_scope);
  if (scope === 'orders_credits') return { orders: true, credits: true };
  if (scope === 'orders') return { orders: true, credits: false };
  return { orders: false, credits: false };
};

export type ModerationMailLanguage = 'SK' | 'EN';

export const moderationMailLanguage = (value: unknown): ModerationMailLanguage => {
  const raw = String(value ?? '').trim().toUpperCase();
  if (raw === 'EN' || raw.startsWith('EN')) return 'EN';
  return 'SK';
};

export const formatModerationUntil = (value: string | null | undefined, language: ModerationMailLanguage = 'SK') => {
  const date = new Date(String(value ?? ''));
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString(language === 'EN' ? 'en-GB' : 'sk-SK', {
    timeZone: 'Europe/Bratislava',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

export const toDatetimeLocal = (value: string | null | undefined) => {
  const date = new Date(String(value ?? ''));
  if (Number.isNaN(date.getTime())) return '';
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

export const fromDatetimeLocal = (value: string) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
};

export const moderationMail = (input: {
  mode: ModerationMode;
  until: string | null;
  scope: ModerationScope | null;
  reason: string;
  language?: unknown;
}) => {
  const language = moderationMailLanguage(input.language);
  const reason = input.reason.trim();
  const until = formatModerationUntil(input.until, language);
  const ordersAndCredits = input.scope === 'orders_credits';
  let subject = 'Stav účtu REMAPPRO';
  let body = 'Váš účet REMAPPRO je aktívny. Objednávky aj kredity môžete používať bez obmedzenia.';
  let reasonLabel = 'Dôvod';
  if (language === 'EN') {
    subject = 'REMAPPRO account status';
    reasonLabel = 'Reason';
    body = 'Your REMAPPRO account is active. You can place orders and use credits without restriction.';
    if (input.mode === 'closed') {
      body = 'Your REMAPPRO account has been closed. Sign-in, new orders and the use of credits are no longer available.';
    } else if (input.mode === 'limited') {
      const limit = ordersAndCredits ? 'Limited orders and credits.' : 'Limited orders.';
      body = `Your REMAPPRO account is limited until ${until}. ${limit}`;
    }
  } else if (input.mode === 'closed') {
    body = 'Váš účet REMAPPRO bol zrušený. Prihlásenie, nové objednávky a používanie kreditov nie sú dostupné.';
  } else if (input.mode === 'limited') {
    const limit = ordersAndCredits ? 'Obmedzené objednávky a kredity.' : 'Obmedzené objednávky.';
    body = `Váš účet REMAPPRO má do ${until}. ${limit}`;
  }
  if (reason) body += `\n\n${reasonLabel}: ${reason}`;
  return { subject, body };
};
