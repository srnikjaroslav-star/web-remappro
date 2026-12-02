import { PACKAGE_ITEM_DESCRIPTION } from '@/lib/creditPackages';
import { supabase } from '@/lib/supabase';

export type InvoiceSettings = {
  supplierName: string;
  supplierAddress: string;
  supplierIco: string;
  supplierDic: string;
  supplierRegister: string;
  vatNote: string;
  itemName: string;
  itemDescription: string;
  iban: string;
  swift: string;
  dueDays: number;
};

const CACHE_KEY = 'remappro-invoice-settings';
const INVOICE_SETTINGS_KEY = 'invoice';
const INVOICE_SETTINGS_EVENT = 'remappro-invoice-settings';

export const defaultInvoiceSettings = (): InvoiceSettings => ({
  supplierName: 'REMAPPRO',
  supplierAddress: 'J.Kráľa 2683/29, 990 01 Veľký Krtíš',
  supplierIco: '41281471',
  supplierDic: '1041196607',
  supplierRegister: 'Živnostenský register Okresného úradu Veľký Krtíš, č. ŽR: 660-5049',
  vatNote: 'Dodávateľ nie je platiteľom DPH.',
  itemName: 'Elektronická diagnostika a nastavenie systémov vozidla',
  itemDescription: PACKAGE_ITEM_DESCRIPTION,
  iban: 'SK46 7500 0000 0040 2556 6439',
  swift: 'CEKOSKBX',
  dueDays: 0,
});

export const normalizeInvoiceSettings = (value: unknown): InvoiceSettings => {
  const fallback = defaultInvoiceSettings();
  const record = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const text = (key: string, fallbackValue: string) => {
    const value = typeof record[key] === 'string' ? record[key].trim() : '';
    return value || fallbackValue;
  };
  return {
    supplierName: text('supplierName', fallback.supplierName),
    supplierAddress: text('supplierAddress', fallback.supplierAddress),
    supplierIco: text('supplierIco', fallback.supplierIco),
    supplierDic: text('supplierDic', fallback.supplierDic),
    supplierRegister: text('supplierRegister', fallback.supplierRegister),
    vatNote: text('vatNote', fallback.vatNote),
    itemName: text('itemName', fallback.itemName),
    itemDescription: text('itemDescription', fallback.itemDescription),
    iban: text('iban', fallback.iban),
    swift: text('swift', fallback.swift),
    dueDays: 0,
  };
};

type StoredInvoiceSettings = {
  settings: InvoiceSettings;
  savedAt: string;
};

const readCache = (): StoredInvoiceSettings | null => {
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (parsed && typeof parsed.settings === 'object' && parsed.settings) {
      return {
        settings: normalizeInvoiceSettings(parsed.settings),
        savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : '',
      };
    }
    return { settings: normalizeInvoiceSettings(parsed), savedAt: '' };
  } catch {
    return null;
  }
};

const writeCache = (settings: InvoiceSettings, savedAt: string): boolean => {
  try {
    const payload = JSON.stringify({ settings, savedAt } satisfies StoredInvoiceSettings);
    window.localStorage.setItem(CACHE_KEY, payload);
    return window.localStorage.getItem(CACHE_KEY) === payload;
  } catch {
    return false;
  }
};

export const peekInvoiceSettings = (): InvoiceSettings =>
  readCache()?.settings ?? defaultInvoiceSettings();

export const invoiceSupplierFooterLine = (settings: InvoiceSettings) =>
  [settings.supplierName, `IČO: ${settings.supplierIco}`, `DIČ: ${settings.supplierDic}`, settings.supplierAddress]
    .filter((part) => part.trim())
    .join(', ');

const publishInvoiceSettings = (settings: InvoiceSettings) => {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<InvoiceSettings>(INVOICE_SETTINGS_EVENT, { detail: settings }));
};

export const subscribeInvoiceSettings = (listener: (settings: InvoiceSettings) => void) => {
  const onEvent = (event: Event) => {
    const detail = (event as CustomEvent<InvoiceSettings>).detail;
    listener(detail ? normalizeInvoiceSettings(detail) : peekInvoiceSettings());
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key !== CACHE_KEY) return;
    listener(peekInvoiceSettings());
  };
  window.addEventListener(INVOICE_SETTINGS_EVENT, onEvent);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(INVOICE_SETTINGS_EVENT, onEvent);
    window.removeEventListener('storage', onStorage);
  };
};

const invoiceRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};

const readStoredSettings = async (): Promise<InvoiceSettings | null> => {
  const { data, error } = await supabase
    .from('system_settings')
    .select('value')
    .eq('key', INVOICE_SETTINGS_KEY)
    .maybeSingle();
  if (error) return null;
  const record = invoiceRecord(data?.value);
  const supplierName = typeof record.supplierName === 'string' ? record.supplierName.trim() : '';
  if (supplierName) return normalizeInvoiceSettings(record);
  const description = typeof record.itemDescription === 'string' ? record.itemDescription.trim() : '';
  if (!description) return null;
  return normalizeInvoiceSettings({ ...peekInvoiceSettings(), itemDescription: description });
};

const persistInvoiceSettings = async (settings: InvoiceSettings): Promise<boolean> => {
  const existing = await supabase
    .from('system_settings')
    .select('value')
    .eq('key', INVOICE_SETTINGS_KEY)
    .maybeSingle();
  if (existing.error) return false;
  const { error } = await supabase.from('system_settings').upsert({
    key: INVOICE_SETTINGS_KEY,
    value: { ...invoiceRecord(existing.data?.value), ...settings },
    updated_at: new Date().toISOString(),
  }, { onConflict: 'key' });
  return !error;
};

export const loadInvoiceSettings = async (): Promise<InvoiceSettings> => {
  const local = peekInvoiceSettings();
  try {
    const stored = await readStoredSettings();
    if (!stored) return local;
    writeCache(stored, new Date().toISOString());
    publishInvoiceSettings(stored);
    return stored;
  } catch {
    return local;
  }
};

export const saveInvoiceSettings = async (settings: InvoiceSettings): Promise<boolean> => {
  const next = normalizeInvoiceSettings(settings);
  try {
    if (!await persistInvoiceSettings(next)) return false;
  } catch {
    return false;
  }
  writeCache(next, new Date().toISOString());
  publishInvoiceSettings(next);
  return true;
};
