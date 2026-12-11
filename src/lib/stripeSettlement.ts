import { supabase } from '@/lib/supabase';

export type StripePayoutRow = {
  id: string;
  arrivalDate: string;
  status: string;
  currency: string;
  gross: number;
  fee: number;
  net: number;
};

export type StripeDocumentFee = {
  invoiceNumber: string;
  fee: number;
  net: number;
};

export type StripeSettlement = {
  payouts: StripePayoutRow[];
  gross: number;
  fee: number;
  net: number;
  documentFees: StripeDocumentFee[];
};

const num = (value: unknown) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

const text = (value: unknown) => String(value ?? '').trim();

export const loadStripeSettlement = async (from: string, to: string): Promise<StripeSettlement> => {
  const { data, error } = await supabase.functions.invoke('list-stripe-payouts', {
    body: { from, to },
  });
  if (error) throw new Error(error.message);
  const payload = data as {
    ok?: boolean;
    code?: string;
    payouts?: Record<string, unknown>[];
    gross?: unknown;
    fee?: unknown;
    net?: unknown;
    documentFees?: Record<string, unknown>[];
  } | null;
  if (!payload?.ok || !Array.isArray(payload.payouts)) throw new Error(payload?.code || 'STRIPE_FAILED');
  const payouts = payload.payouts.map((row) => ({
    id: text(row.id),
    arrivalDate: text(row.arrivalDate),
    status: text(row.status),
    currency: text(row.currency) || 'eur',
    gross: num(row.gross),
    fee: num(row.fee),
    net: num(row.net),
  })).filter((row) => row.id);
  const documentFees = (Array.isArray(payload.documentFees) ? payload.documentFees : [])
    .map((row) => ({
      invoiceNumber: text(row.invoiceNumber),
      fee: num(row.fee),
      net: num(row.net),
    }))
    .filter((row) => row.invoiceNumber);
  return {
    payouts,
    gross: num(payload.gross),
    fee: num(payload.fee),
    net: num(payload.net),
    documentFees,
  };
};

export const readStripeSettlement = async (from: string, to: string): Promise<StripeSettlement | null> => {
  try {
    return await loadStripeSettlement(from, to);
  } catch (error) {
    console.error('[stripe-settlement]', error);
    return null;
  }
};
