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

export type CreditInvoiceAllocationOrder = {
  orderId: string;
  displayNumber: string;
  status: string;
  cancelled: boolean;
  manual: boolean;
  credits: number;
};

export type CreditInvoiceAllocation = {
  invoiceNumber: string;
  credits: number;
  remaining: number;
  spent: number;
  orderCount: number;
  orders: CreditInvoiceAllocationOrder[];
};

const text = (value: unknown) => String(value ?? '').trim();

export const MANUAL_CREDIT_LABEL = 'Bez dokladu (manuálny kredit)';

const readLinksPayload = async (options?: { ownOnly?: boolean }) => {
  const { data, error } = await supabase.functions.invoke('list-credit-order-links', {
    body: options?.ownOnly ? { ownOnly: true } : {},
  });
  if (error) throw new Error(error.message);
  const payload = data as { ok?: boolean; rows?: Record<string, unknown>[]; invoices?: Record<string, unknown>[] } | null;
  if (!payload?.ok || !Array.isArray(payload.rows)) throw new Error('Väzby objednávok sa nepodarilo načítať.');
  return payload;
};

export const loadCreditOrderLinks = async (options?: { ownOnly?: boolean }): Promise<CreditOrderLink[]> => {
  const payload = await readLinksPayload(options);
  return (payload.rows ?? []).map((row) => ({
    orderId: text(row.order_id),
    displayNumber: text(row.display_number),
    externalRef: text(row.external_ref),
    invoiceNumber: text(row.invoice_number),
    manual: row.manual === true,
    cancelled: row.cancelled === true,
    documentLabel: text(row.document_label),
  })).filter((row) => row.orderId && row.displayNumber);
};

export const loadCreditInvoiceAllocations = async (options?: { ownOnly?: boolean }): Promise<CreditInvoiceAllocation[]> => {
  const payload = await readLinksPayload(options);
  if (!Array.isArray(payload.invoices)) {
    throw new Error('Čerpanie dokladov sa nepodarilo načítať.');
  }
  return payload.invoices.map((row) => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) {
      throw new Error('Čerpanie dokladov sa nepodarilo načítať.');
    }
    const invoiceNumber = text(row.invoice_number);
    if (!invoiceNumber) throw new Error('Čerpanie dokladov sa nepodarilo načítať.');
    return {
      invoiceNumber,
      credits: Number(row.credits) || 0,
      remaining: Number(row.remaining) || 0,
      spent: Number(row.spent) || 0,
      orderCount: Number(row.order_count) || 0,
      orders: Array.isArray(row.orders) ? row.orders.map((order) => {
        const item = order as Record<string, unknown>;
        const cancelled = item.cancelled === true;
        const manual = item.manual === true || text(item.status) === 'manual';
        return {
          orderId: text(item.order_id),
          displayNumber: text(item.display_number),
          status: text(item.status),
          cancelled,
          manual,
          credits: cancelled ? 0 : Number(item.credits) || 0,
        };
      }).filter((order) => order.orderId) : [],
    };
  });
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
