import { supabase } from '@/lib/supabase';

export type CreditOrderLink = {
  orderId: string;
  displayNumber: string;
  externalRef: string;
  invoiceNumber: string;
  manual: boolean;
  cancelled: boolean;
  documentLabel: string;
};

const text = (value: unknown) => String(value ?? '').trim();

export const MANUAL_CREDIT_LABEL = 'Bez dokladu (manuálny kredit)';

export const loadCreditOrderLinks = async (options?: { ownOnly?: boolean }): Promise<CreditOrderLink[]> => {
  const { data, error } = await supabase.functions.invoke('list-credit-order-links', {
    body: options?.ownOnly ? { ownOnly: true } : {},
  });
  if (error) throw new Error(error.message);
  const payload = data as { ok?: boolean; rows?: Record<string, unknown>[] } | null;
  if (!payload?.ok || !Array.isArray(payload.rows)) throw new Error('Väzby objednávok sa nepodarilo načítať.');
  return payload.rows.map((row) => ({
    orderId: text(row.order_id),
    displayNumber: text(row.display_number),
    externalRef: text(row.external_ref),
    invoiceNumber: text(row.invoice_number),
    manual: row.manual === true,
    cancelled: row.cancelled === true,
    documentLabel: text(row.document_label),
  })).filter((row) => row.orderId && row.displayNumber);
};

export const creditOrderLinkMap = (rows: CreditOrderLink[]) => {
  const map = new Map<string, CreditOrderLink>();
  for (const row of rows) map.set(row.orderId, row);
  return map;
};

export const creditLinksByInvoice = (rows: CreditOrderLink[]) => {
  const map = new Map<string, CreditOrderLink[]>();
  for (const row of rows) {
    if (!row.invoiceNumber) continue;
    const list = map.get(row.invoiceNumber) ?? [];
    list.push(row);
    map.set(row.invoiceNumber, list);
  }
  for (const list of map.values()) {
    list.sort((left, right) => left.displayNumber.localeCompare(right.displayNumber, 'en'));
  }
  return map;
};
