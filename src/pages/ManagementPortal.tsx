import { useState, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { 
  Download, Upload, Eye, CheckCircle, CalendarDays, ChevronLeft, ChevronRight,
  Search, Power, Save, RotateCcw, LogOut, FileText, Settings, X, Loader2
} from 'lucide-react';
import { DayPicker } from 'react-day-picker';
import { sk } from 'date-fns/locale';
import SystemStatus, { fetchSystemStatusFromDB, setSystemStatusInDB, isSystemOnline, SystemStatusMode } from '@/components/SystemStatus';
import NavLogo from '@/components/NavLogo';
import SmartTooltip from '@/components/SmartTooltip';
import InternalNoteModal from '@/components/InternalNoteModal';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useOnlineClients } from '@/lib/clientPresence';
import { fetchBlobWithProgress, lightFileRef, loadOrderFile, orderFileLocation, packOrderFile, resultDownloadName, unpackOrderFile, uploadOrderFile } from '@/lib/ecuFile';
import { canUseOpenPicker, discardUnfinishedSave, pickOpenOrderFile, pickSaveFile, rememberSavedFile, writeBlobToHandle } from '@/lib/adminFileLocation';
import { DuplicateDocumentNumber, downloadStoredInvoice, exportInvoiceArchive, nextCreditNoteNumber, previewInvoiceArchive, readCreditNoteMark, readInvoiceMark, rememberCreditNote, saveOrderCreditNote, withDocumentSeries, type InvoiceArchiveCounts } from '@/lib/orderInvoice';
import { rejectClosedSession } from '@/lib/accountAccess';
import { supabase, supabaseAnonKey, supabaseUrl } from '@/lib/supabase';
import { profileLanguage } from '@/lib/clientLanguage';
import { statusAfterResultDelivery } from '@/lib/orderStatus';
import { Order, ActivityLog } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { SERVICES } from '@/data/services';
import { loadBillingByUserId, loadClientBilling, loadClientLabels, orderDisplayName, refundOrderCredits, restoreClientCredits, settleClientCredits } from '@/lib/clientProfile';
import { downloadOrderCreditNote } from '@/lib/accountingDocument';
import { generateCreditNotePdf } from '@/utils/invoiceGenerator';
import { loadServiceCatalog, lookupServiceName } from '@/lib/serviceCatalog';
import { formatCreditUnits } from '@/lib/creditUnits';
import { vehiclePowerLine } from '@/lib/vehiclePower';
import { matchesYearFilter, portalCalendarYear, portalYearChoices, type YearFilter } from '@/lib/portalYear';
import ClientCredits from '@/components/ClientCredits';
import AdminServices from '@/components/AdminServices';
import OpeningHours from '@/components/OpeningHours';
import InvoiceSettingsPanel from '@/components/InvoiceSettings';
import { CREDIT_INVOICES_REFRESH_KEY, creditPackageInvoicesInRange } from '@/lib/creditPackageInvoices';
import { readStripeSettlement } from '@/lib/stripeSettlement';
import { downloadStripeSettlementPdf } from '@/lib/stripeSettlementPdf';
import { invoiceSupplierFooterLine } from '@/lib/invoiceSettings';
import { useInvoiceSettings } from '@/lib/useInvoiceSettings';
import CreditPackageInvoices from '@/components/CreditPackageInvoices';
import { creditOrderLinkMap, loadCreditOrderLinks } from '@/lib/creditOrderLinks';

type RevenueOrder = { status?: string; total_price?: number | string | null; created_at?: string | null };
type AdminSnapshot = { orders: Order[]; stats: { grossRevenue: number; todayRevenue: number } | null };
let adminSnapshot: AdminSnapshot | null = null;

const rememberAdmin = (patch: Partial<AdminSnapshot>) => {
  adminSnapshot = {
    orders: patch.orders ?? adminSnapshot?.orders ?? [],
    stats: patch.stats === undefined ? adminSnapshot?.stats ?? null : patch.stats,
  };
};

const pricedAmount = (order: RevenueOrder) => {
  if (order.status === 'cancelled') return 0;
  const rawPrice = typeof order.total_price === 'string'
    ? parseFloat(order.total_price)
    : Number(order.total_price || 0);
  if (!Number.isFinite(rawPrice) || rawPrice === 0) return 0;
  return Math.abs(rawPrice);
};

const orderRevenue = (rows: RevenueOrder[]) => rows.reduce((sum, order) => sum + pricedAmount(order), 0);

const isCreatedToday = (createdAt?: string | null, now = new Date()) => {
  if (!createdAt) return false;
  const created = new Date(createdAt);
  if (Number.isNaN(created.getTime())) return false;
  return created.getFullYear() === now.getFullYear()
    && created.getMonth() === now.getMonth()
    && created.getDate() === now.getDate();
};

const todayOrderRevenue = (rows: RevenueOrder[], now = new Date()) => (
  rows.reduce((sum, order) => sum + (isCreatedToday(order.created_at, now) ? pricedAmount(order) : 0), 0)
);

type BillableOrder = {
  id?: string;
  user_id?: string | null;
  total_price?: number | string | null;
  invoice_number?: string | null;
  result_file_url?: string | null;
  file_url?: string | null;
};

const repeatWorkCompletion = (order: BillableOrder, storedFileUrl?: string) => {
  const source = storedFileUrl ?? (order.file_url && order.file_url !== 'stored' ? order.file_url : '');
  if (unpackOrderFile(source).resultFile) return true;
  if (storedFileUrl !== undefined) return false;
  return order.result_file_url === 'stored' || Boolean(order.result_file_url && order.result_file_url !== 'stored');
};

const returnedCredit = (order: { status?: string | null; credit_note_number?: string | null }) =>
  order.status === 'cancelled' || Boolean(order.credit_note_number?.trim());

const isManualCreditDocumentLabel = (label: string) =>
  label === 'Bez dokladu (manuálny kredit)' || label.startsWith('RP-MAN-');

const CLOSED_ORDER_MESSAGE = 'Zrušená objednávka je uzavretá. Novú úpravu vytvorte ako novú objednávku.';

const STATUS_LABEL: Record<string, string> = {
  pending: 'Čakajúce',
  processing: 'V Procese',
  completed: 'Dokončené',
  cancelled: 'Zrušené',
  paid: 'Zaplatené',
};

const clientIdOf = (order: object | null | undefined) => {
  if (!order || !('user_id' in order)) return '';
  const id = String((order as { user_id?: string | null }).user_id || '').trim();
  return /^[0-9a-f-]{36}$/i.test(id) ? id : '';
};

const chargeRepeatCompletion = async (order: BillableOrder) => {
  const price = Math.round(Math.abs(Number(order.total_price) || 0) * 100) / 100;
  if (price <= 0) return { ok: true, charged: false, price: 0 };
  const settled = await settleClientCredits(clientIdOf(order), price, String(order.id || ''));
  if (settled.ok) return { ok: true, charged: settled.charged, price };
  toast.error(
    settled.code === 'insufficient'
      ? 'Na kredite klienta nie je dosť prostriedkov. Dokončenie bolo zastavené.'
      : 'Kredity sa nepodarilo strhnúť. Dokončenie bolo zastavené.',
  );
  return { ok: false, charged: false, price };
};

type StoredOrderRow = Partial<Order> & {
  id: string;
  user_id?: string | null;
  vehicle_brand?: string | null;
  vehicle_model?: string | null;
  vehicle_year?: number | string | null;
  engine?: string | null;
  ecu?: string | null;
  fuel?: string | null;
  services?: string[] | string | null;
  note?: string | null;
  external_ref?: string | null;
  credit_document_ref?: string | null;
};

const serviceList = (value: StoredOrderRow['services'] | Order['service_type'] | undefined) => {
  if (Array.isArray(value)) return value.map(String).filter(Boolean);
  if (typeof value !== 'string' || !value.trim()) return [];
  try {
    const parsed = JSON.parse(value);
    if (Array.isArray(parsed)) return parsed.map(String).filter(Boolean);
  } catch {
    return [value];
  }
  return [value];
};

const CRC_MARK = '[[rp-crc]]';
const IMPORTANT_MARK = '[[rp-important]]';

const splitAdminNote = (raw: string) => {
  const marked = readInvoiceMark(raw);
  const credit = readCreditNoteMark(raw);
  const source = marked.note;
  const crc = source.match(/\[\[rp-crc\]\]([^\n]*)/)?.[1]?.trim() ?? '';
  const important = source.match(/\[\[rp-important\]\]([\s\S]*)$/)?.[1]?.trim() ?? '';
  const visible = source
    .replace(/\n?\[\[rp-crc\]\][^\n]*/g, '')
    .replace(/\n?\[\[rp-important\]\][\s\S]*$/g, '')
    .trim();
  return {
    visible,
    crc,
    important,
    invoiceNumber: marked.invoice_number || '',
    invoiceUrl: marked.invoice_url || '',
    invoiceDate: marked.invoice_date || '',
    creditNumber: credit.credit_note_number || '',
    creditUrl: credit.credit_note_url || '',
    creditDate: credit.credit_note_date || '',
  };
};

const packAdminNote = (
  raw: string,
  field: 'checksum_crc' | 'important_note',
  value: string | null,
) => {
  const current = splitAdminNote(raw);
  const crc = field === 'checksum_crc' ? (value ?? '') : current.crc;
  const important = field === 'important_note' ? (value ?? '') : current.important;
  const invoice = current.invoiceNumber
    ? `[[rp-invoice]]${current.invoiceNumber}||${current.invoiceDate || ''}||${current.invoiceUrl || ''}`
    : '';
  const credit = current.creditNumber
    ? `[[rp-credit]]${current.creditNumber}||${current.creditDate || ''}||${current.creditUrl || ''}`
    : '';
  return [current.visible, crc ? `${CRC_MARK}${crc}` : '', important ? `${IMPORTANT_MARK}${important}` : '', invoice, credit]
    .filter(Boolean)
    .join('\n');
};

const normalizeOrder = (row: StoredOrderRow, owner?: { name: string; email: string }): Order => {
  const packed = splitAdminNote(String(row.note ?? ''));
  const note = packed.visible;
  const lines = note.split('\n');
  const taggedNumber = lines[0]?.startsWith('RP-') ? lines[0].trim() : '';
  const engine = String(row.engine ?? '').trim();
  const model = String(row.car_model || row.vehicle_model || '').trim();
  const services = serviceList(row.service_type?.length ? row.service_type : row.services);
  return {
    ...(row as Order),
    id: row.id,
    order_number: row.order_number || taggedNumber || null,
    customer_name: row.customer_name || owner?.name || '',
    customer_email: row.customer_email || owner?.email || '',
    car_brand: row.car_brand || row.vehicle_brand || '',
    car_model: engine && !model.includes(engine) ? [model, engine].filter(Boolean).join(' ') : model,
    fuel_type: row.fuel_type || row.fuel || '',
    year: Number(row.year || row.vehicle_year || 0),
    ecu_type: row.ecu_type || row.ecu || '',
    service_type: services,
    total_price: Number(row.total_price || 0),
    status: row.status || 'pending',
    file_url: lightFileRef(row.client_file_path, row.client_file_name)
      ?? lightFileRef(row.file_url, row.file_url ? 'file' : null),
    result_file_url: lightFileRef(row.result_file_path, row.result_file_name)
      ?? lightFileRef(row.result_file_url, row.result_file_url ? 'file' : null),
    client_file_name: row.client_file_name ?? null,
    client_file_path: row.client_file_path ?? null,
    result_file_name: row.result_file_name ?? null,
    result_file_path: row.result_file_path ?? null,
    customer_note: row.customer_note || (taggedNumber ? lines.slice(1).join('\n').trim() : note.trim()) || null,
    checksum_crc: row.checksum_crc || packed.crc || null,
    important_note: row.important_note || packed.important || null,
    client_instruction: typeof row.client_instruction === 'string' && row.client_instruction.trim() ? row.client_instruction : null,
    invoice_number: row.invoice_number || packed.invoiceNumber || null,
    invoice_url: row.invoice_url || packed.invoiceUrl || null,
    credit_note_number: row.credit_note_number || packed.creditNumber || null,
    credit_note_pdf: row.credit_note_pdf || packed.creditUrl || null,
    created_at: row.created_at || new Date().toISOString(),
    language: typeof row.language === 'string' ? row.language : null,
    legal_consent: row.legal_consent ?? true,
    legal_consent_at: row.legal_consent_at || null,
    legal_consent_known: typeof row.legal_consent === 'boolean',
    emission_offroad_consent: row.emission_offroad_consent === true,
    emission_offroad_consent_at: row.emission_offroad_consent_at || null,
    consent_summary: typeof row.consent_summary === 'string' ? row.consent_summary : null,
  };
};

const blobFromDataUrl = (dataUrl: string) => {
  const comma = dataUrl.indexOf(',');
  if (comma < 0) return null;
  const mime = /data:([^;,]+)/.exec(dataUrl.slice(0, comma))?.[1] || 'application/octet-stream';
  const binary = atob(dataUrl.slice(comma + 1));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return new Blob([bytes], { type: mime });
};

const DIRECT_ORDER_PAYLOAD = 1_500_000;

const saveOrderResult = async (orderId: string, storedResult: string, nextStatus: string) => {
  const { error } = await supabase.rpc('attach_order_result', {
    p_order_id: orderId,
    p_result: storedResult,
    p_status: nextStatus,
  });
  if (!error) return;
  const missing = error.code === 'PGRST202'
    || error.code === '42883'
    || /attach_order_result|could not find the function/i.test(error.message || '');
  if (!missing) throw new Error(error.message || 'Hotový súbor sa nepodarilo zapísať k objednávke');
  const current = await supabase.from('orders').select('file_url').eq('id', orderId).maybeSingle();
  if (current.error) throw current.error;
  const packed = packOrderFile(unpackOrderFile(current.data?.file_url || '').clientFile, storedResult);
  if (packed.length > DIRECT_ORDER_PAYLOAD) {
    throw new Error('Hotový súbor je uložený v úložisku, ale objednávku sa nepodarilo prepojiť.');
  }
  const updated = await supabase.from('orders').update({
    file_url: packed,
    status: nextStatus,
  }).eq('id', orderId);
  if (updated.error) throw updated.error;
};

const saveBlob = (blob: Blob, filename: string) => {
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename || 'ecu.bin';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => window.URL.revokeObjectURL(url), 60000);
};

const inlineDownload = (stored: string, fallbackName: string) => {
  if (stored.startsWith('data:')) return { href: stored, filename: fallbackName };
  if (!stored.startsWith('inline:')) return null;
  const rest = stored.slice('inline:'.length);
  const split = rest.indexOf(':');
  const filename = split >= 0 ? decodeURIComponent(rest.slice(0, split)) : fallbackName;
  const href = split >= 0 ? rest.slice(split + 1) : '';
  return href.startsWith('data:') ? { href, filename: filename || fallbackName } : null;
};

const stripForbiddenFileChars = (value: string) =>
  value.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').replace(/[ \t]{2,}/g, ' ').trim();

const clientFileExtension = (name: string) => {
  const base = name.split(/[\\/]/).pop() || '';
  const dot = base.lastIndexOf('.');
  if (dot <= 0) return '';
  const ext = base.slice(dot);
  return /^\.[A-Za-z0-9]{1,8}$/.test(ext) ? ext : '';
};

const storedClientDownloadName = (order: Order) => {
  const fallback = `client-${order.order_number || order.id.slice(0, 8)}`;
  const hinted = [order.client_file_path, order.file_url]
    .map((value) => String(value ?? '').trim())
    .find((value) => value && value !== 'stored');
  if (!hinted) return String(order.client_file_name ?? '').trim() || fallback;
  const inline = inlineDownload(hinted, String(order.client_file_name ?? '').trim() || fallback);
  if (inline?.filename) return inline.filename;
  const located = orderFileLocation(hinted);
  if (located && 'href' in located) return located.filename || fallback;
  if (located && 'path' in located && located.path) return located.path.split('/').pop() || fallback;
  return String(order.client_file_name ?? '').trim() || fallback;
};

const orderVehicleFileLabel = (order: Order) => {
  const year = Number(order.year);
  return stripForbiddenFileChars(vehiclePowerLine([
    order.car_brand,
    order.car_model,
    order.ecu_type,
    year > 0 ? String(year) : '',
  ]));
};

const suggestedClientDownloadName = (order: Order) => {
  const ext = clientFileExtension(storedClientDownloadName(order)) || '.bin';
  const id = stripForbiddenFileChars(order.order_number || order.id.slice(0, 8)) || 'objednavka';
  const vehicle = orderVehicleFileLabel(order);
  return vehicle ? `${vehicle}_${id}${ext}` : `${id}${ext}`;
};

const downloadOrderPart = async (
  orderId: string,
  part: 'client' | 'result',
  hint: string,
  fallbackName: string,
  onProgress?: (percent: number) => void,
  capture = false,
) => {
  const stored = await loadOrderFile(orderId, part, hint);
  if (!stored) {
    toast.error(part === 'result' ? 'Hotový súbor nie je k dispozícii' : 'Nepodarilo sa vytvoriť URL pre sťahovanie');
    return null;
  }
  const named = (blob: Blob | null, filename: string) => {
    if (part !== 'result') return { blob, filename };
    const bytes = blob ? new Blob([blob], { type: 'application/octet-stream' }) : blob;
    return { blob: bytes, filename: fallbackName };
  };
  const deliver = (blob: Blob, filename: string) => {
    if (!capture) saveBlob(blob, filename);
    return { blob, filename };
  };
  const finishLocal = (blob: Blob | null, filename: string) => {
    const output = named(blob, filename);
    if (!output.blob) throw new Error('Súbor sa nepodarilo prečítať');
    onProgress?.(100);
    return deliver(output.blob, output.filename);
  };
  const inline = inlineDownload(stored, fallbackName);
  if (inline) return finishLocal(blobFromDataUrl(inline.href), inline.filename);
  const located = orderFileLocation(stored);
  if (located && 'href' in located) return finishLocal(blobFromDataUrl(located.href), located.filename || fallbackName);
  if (!located?.bucket || !located.path) {
    toast.error('Nepodarilo sa vytvoriť URL pre sťahovanie');
    return null;
  }
  const filename = part === 'result' ? fallbackName : (located.path.split('/').pop() || fallbackName);
  const candidates: string[] = [];
  const signed = await supabase.storage.from(located.bucket).createSignedUrl(located.path, 180);
  if (signed.data?.signedUrl) candidates.push(signed.data.signedUrl);
  const pub = supabase.storage.from(located.bucket).getPublicUrl(located.path).data.publicUrl;
  if (pub) candidates.push(pub);
  if (stored.startsWith('http://') || stored.startsWith('https://')) candidates.unshift(stored);
  let lastError = null;
  for (const href of candidates) {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 600000);
    try {
      const blob = await fetchBlobWithProgress(href, onProgress, controller.signal);
      const output = named(blob, filename);
      return deliver(output.blob || blob, output.filename);
    } catch (error) {
      lastError = error;
    } finally {
      window.clearTimeout(timer);
    }
  }
  throw lastError || new Error('Súbor sa nepodarilo stiahnuť');
};

const ADMIN_SECTION_KEY = 'remappro-admin-section';

type AdminSection = 'orders' | 'clients' | 'services' | 'hours' | 'invoices';

const parseAdminSection = (value: string | null): AdminSection | null =>
  value === 'orders' || value === 'clients' || value === 'services' || value === 'hours' || value === 'invoices' ? value : null;

const readAdminSection = (): AdminSection => {
  const query = window.location.hash.split('?')[1] || '';
  return parseAdminSection(new URLSearchParams(query).get('tab'))
    || parseAdminSection(window.localStorage.getItem(ADMIN_SECTION_KEY))
    || 'orders';
};

const invoiceBuyerFor = async (order: Order) => {
  const billing = await loadBillingByUserId(clientIdOf(order), order.customer_email || '');
  const person = [billing.firstName, billing.lastName].map((part) => part.trim()).filter(Boolean).join(' ');
  return {
    name: billing.company.trim() || person || order.customer_name || 'Zákazník',
    contact: billing.company.trim() && person ? person : '',
    street: billing.street,
    postalCode: billing.postalCode,
    city: billing.city,
    email: billing.email || order.customer_email || '',
    phone: billing.phone,
    vatId: billing.vatId,
    taxId: billing.taxId,
  };
};

const numberAlreadyUsed = (error: unknown) =>
  error instanceof DuplicateDocumentNumber || (error instanceof Error && error.name === 'DuplicateDocumentNumber');

const issueCreditNote = (order: Order, invoiceNumber: string) => withDocumentSeries(async () => {
  const buyer = await invoiceBuyerFor(order);
  const price = -Math.abs(Number(order.total_price) || 0);
  const invoice = invoiceNumber.trim();
  const current = await supabase.from('orders').select('note').eq('id', order.id).maybeSingle();
  const existing = readCreditNoteMark(String(current.data?.note || '')).credit_note_number?.trim() || '';
  const target = {
    id: order.id,
    order_number: order.order_number,
    user_id: clientIdOf(order),
    customer_name: order.customer_name,
    customer_email: order.customer_email,
    total_price: order.total_price,
    invoice_number: invoice,
  };
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const creditNoteNumber = existing || await nextCreditNoteNumber();
    const file = await generateCreditNotePdf({
      creditNoteNumber,
      invoiceNumber: invoice,
      issuedAt: new Date(),
      buyer,
      price,
    });
    try {
      const saved = await saveOrderCreditNote(target, file, creditNoteNumber);
      if (saved.credit_note_number === creditNoteNumber) return saved;
      const kept = await generateCreditNotePdf({
        creditNoteNumber: saved.credit_note_number,
        invoiceNumber: invoice,
        issuedAt: new Date(),
        buyer,
        price,
      });
      return saveOrderCreditNote(target, kept, saved.credit_note_number);
    } catch (error) {
      if (existing || !numberAlreadyUsed(error) || attempt === 4) throw error;
    }
  }
  throw new Error('Dobropis sa nepodarilo zapísať k objednávke.');
});

const STATUS_FILTER_OPTIONS = [
  { value: 'all', label: 'Všetky' },
  { value: 'pending', label: 'Čakajúce' },
  { value: 'processing', label: 'V Procese' },
  { value: 'completed', label: 'Dokončené' },
  { value: 'cancelled', label: 'Zrušené' },
] as const;

const ManagementPortal = () => {
  const navigate = useNavigate();
  const language = 'sk' as const;
  const supplierFooterLine = invoiceSupplierFooterLine(useInvoiceSettings());
  const [orders, setOrders] = useState<Order[]>(() => adminSnapshot?.orders ?? []);
  const [loading, setLoading] = useState(() => !adminSnapshot);
  const [searchTerm, setSearchTerm] = useState('');
  const currentOrderYear = portalCalendarYear();
  const orderYearChoices = useMemo(() => portalYearChoices(currentOrderYear), [currentOrderYear]);
  const [orderYear, setOrderYear] = useState<YearFilter>(currentOrderYear);
  const [yearMenuOpen, setYearMenuOpen] = useState(false);
  const yearMenuRef = useRef<HTMLDivElement>(null);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [statusMenuOpen, setStatusMenuOpen] = useState(false);
  const [statusHighlight, setStatusHighlight] = useState('all');
  const statusMenuRef = useRef<HTMLDivElement>(null);
  const statusFilterButtonRef = useRef<HTMLButtonElement>(null);
  const statusMenuOpenRef = useRef(false);
  const statusHighlightRef = useRef('all');
  statusMenuOpenRef.current = statusMenuOpen;
  statusHighlightRef.current = statusHighlight;
  const moveStatusHighlight = (direction: 1 | -1) => {
    const values = STATUS_FILTER_OPTIONS.map((option) => option.value);
    const base = statusMenuOpenRef.current ? statusHighlightRef.current : statusFilter;
    const index = Math.max(0, values.indexOf(base as (typeof values)[number]));
    const next = values[(index + direction + values.length) % values.length];
    statusHighlightRef.current = next;
    statusMenuOpenRef.current = true;
    setStatusHighlight(next);
    setStatusMenuOpen(true);
  };
  useEffect(() => {
    if (!statusMenuOpen) return;
    statusMenuRef.current?.querySelector<HTMLElement>(`[data-status="${statusHighlight}"]`)?.focus({ preventScroll: true });
    const close = (event: MouseEvent) => {
      const target = event.target;
      if (target instanceof Node && statusMenuRef.current?.contains(target)) return;
      setStatusMenuOpen(false);
    };
    document.addEventListener('mousedown', close, true);
    return () => document.removeEventListener('mousedown', close, true);
  }, [statusMenuOpen, statusHighlight]);
  useEffect(() => {
    if (!yearMenuOpen) return;
    const close = (event: MouseEvent) => {
      const target = event.target;
      if (target instanceof Node && yearMenuRef.current?.contains(target)) return;
      setYearMenuOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setYearMenuOpen(false);
    };
    document.addEventListener('mousedown', close, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', close, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [yearMenuOpen]);
  const [uploadingId, setUploadingId] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [clientDownloadProgress, setClientDownloadProgress] = useState<Record<string, number>>({});
  const [preparedClientFiles, setPreparedClientFiles] = useState<Record<string, true>>({});
  const clientDownloadGen = useRef<Record<string, number>>({});
  const clientDownloadLock = useRef(new Set<string>());
  const [accountingOpen, setAccountingOpen] = useState(false);
  const [invoiceSettingsOpen, setInvoiceSettingsOpen] = useState(false);
  const [exportFrom, setExportFrom] = useState('');
  const [exportTo, setExportTo] = useState('');
  const [exportPreset, setExportPreset] = useState<'month' | 'last' | 'year' | null>('month');
  const [exportCalendar, setExportCalendar] = useState<'from' | 'to' | null>(null);
  const [stripePdfBusy, setStripePdfBusy] = useState(false);
  const [invoiceDownloadBusy, setInvoiceDownloadBusy] = useState(false);
  const [exportCounts, setExportCounts] = useState<InvoiceArchiveCounts | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pendingUploadId = useRef<string | null>(null);
  const uploadLock = useRef<string | null>(null);
  const uploadGeneration = useRef(0);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [activeRowId, setActiveRowId] = useState<string | null>(null);
  const [editingFields, setEditingFields] = useState<Record<string, { checksum_crc: string; internal_note: string; important_note: string; client_instruction: string }>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [statusMode, setStatusMode] = useState<SystemStatusMode>('auto');
  const [statusLoading, setStatusLoading] = useState(false);
  const [noteModalOrder, setNoteModalOrder] = useState<Order | null>(null);
  const [detailOrder, setDetailOrder] = useState<Order | null>(null);
  const crcInputRef = useRef<HTMLInputElement>(null);
  const [crcInputWidth, setCrcInputWidth] = useState(76);
  useLayoutEffect(() => {
    const input = crcInputRef.current;
    if (!input) return;
    const style = getComputedStyle(input);
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) return;
    context.font = style.font;
    const chrome =
      parseFloat(style.paddingLeft) +
      parseFloat(style.paddingRight) +
      parseFloat(style.borderLeftWidth) +
      parseFloat(style.borderRightWidth);
    const slack = 6;
    const minText = context.measureText('0000').width;
    const text = context.measureText(input.value).width;
    const min = Math.ceil(minText + chrome + slack);
    const desired = Math.ceil(Math.max(minText, text) + chrome + slack);
    const parentEl = input.parentElement;
    const parentStyle = parentEl ? getComputedStyle(parentEl) : null;
    const parent = parentEl
      ? parentEl.clientWidth - parseFloat(parentStyle.paddingLeft) - parseFloat(parentStyle.paddingRight)
      : 0;
    const next = parent > min ? Math.min(Math.max(desired, min), parent) : Math.max(desired, min);
    setCrcInputWidth((current) => (current === next ? current : next));
  }, [detailOrder, editingFields]);
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [activityLogs, setActivityLogs] = useState<ActivityLog[]>([]);
  const [financialStats, setFinancialStats] = useState<{ grossRevenue: number; todayRevenue: number } | null>(() => adminSnapshot?.stats ?? null);
  const [searchParams, setSearchParams] = useSearchParams();
  const [section, setSectionState] = useState<AdminSection>(readAdminSection);
  const [visited, setVisited] = useState<AdminSection[]>(() => [readAdminSection()]);
  const [clientsReload, setClientsReload] = useState(0);
  const [invoicesReload, setInvoicesReload] = useState(0);
  const invoicesSectionRef = useRef(section);
  const setSection = (next: AdminSection) => {
    setSectionState(next);
    if (next === 'clients') setClientsReload((value) => value + 1);
    window.localStorage.setItem(ADMIN_SECTION_KEY, next);
    const params = new URLSearchParams(searchParams);
    if (next === 'orders') params.delete('tab');
    else params.set('tab', next);
    setSearchParams(params, { replace: true });
  };

  useEffect(() => {
    const fromUrl = parseAdminSection(searchParams.get('tab'));
    if (fromUrl) setSectionState(fromUrl);
  }, [searchParams]);
  useEffect(() => {
    setVisited((current) => (current.includes(section) ? current : [...current, section]));
  }, [section]);
  useEffect(() => {
    const entered = section === 'invoices' && invoicesSectionRef.current !== 'invoices';
    invoicesSectionRef.current = section;
    if (entered) setInvoicesReload((value) => value + 1);
  }, [section]);
  const onlineIds = useOnlineClients(!isCheckingAuth);
  const [cancelConfirmOrder, setCancelConfirmOrder] = useState<Order | null>(null);
  const [cancellingOrder, setCancellingOrder] = useState(false);
  const [issuingCreditId, setIssuingCreditId] = useState<string | null>(null);
  const pendingCreditNotes = useRef(new Map<string, { credit_note_number: string; credit_note_pdf: string }>());
  const ordersBusy = useRef(false);
  const ordersSeen = useRef(adminSnapshot !== null);

  // Check authentication on mount - only allow specific email
  useEffect(() => {
    const checkAuth = async () => {
      const { data: { session } } = await supabase.auth.getSession();
      
      if (!session) {
        navigate('/login');
        return;
      }

      if (await rejectClosedSession(session.user)) {
        navigate('/login');
        return;
      }

      // Check if user email matches allowed email
      const allowedEmail = import.meta.env.VITE_ADMIN_EMAIL || 'info@remappro.eu';
      const userEmail = session.user?.email?.toLowerCase();
      
      if (userEmail !== allowedEmail.toLowerCase()) {
        toast.error('Nemáte oprávnenie na prístup k tomuto portálu');
        await supabase.auth.signOut();
        navigate('/login');
        return;
      }

      setIsCheckingAuth(false);
    };

    checkAuth();

    // Listen for auth state changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (_event, session) => {
      if (!session) {
        navigate('/login');
        return;
      }
      window.setTimeout(() => {
        void rejectClosedSession(session.user).then((closed) => {
          if (closed) navigate('/login');
        });
      }, 0);

      // Re-check email on auth state change
      const allowedEmail = import.meta.env.VITE_ADMIN_EMAIL || 'info@remappro.eu';
      const userEmail = session.user?.email?.toLowerCase();
      
      if (userEmail !== allowedEmail.toLowerCase()) {
        toast.error('Nemáte oprávnenie na prístup k tomuto portálu');
        await supabase.auth.signOut();
        navigate('/login');
      }
    });

    return () => {
      subscription.unsubscribe();
    };
  }, [navigate]);

  // Load initial status from DB
  useEffect(() => {
    if (isCheckingAuth) return;
    
    const loadStatus = async () => {
      const mode = await fetchSystemStatusFromDB();
      setStatusMode(mode);
    };
    loadStatus();
  }, [isCheckingAuth]);

  useEffect(() => {
    const handleChange = (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail;
      const mode = typeof detail === 'string'
        ? detail
        : detail && typeof detail === 'object' && 'mode' in detail
          ? (detail as { mode?: string }).mode
          : null;
      if (mode === 'auto' || mode === 'online' || mode === 'offline') {
        setStatusMode((current) => (current === mode ? current : mode));
      }
    };
    window.addEventListener('systemStatusChange', handleChange);
    return () => window.removeEventListener('systemStatusChange', handleChange);
  }, []);

  const cycleStatusMode = async () => {
    // Cycle: auto -> online -> offline -> auto
    const nextMode: Record<SystemStatusMode, SystemStatusMode> = {
      'auto': 'online',
      'online': 'offline',
      'offline': 'auto'
    };
    const newMode = nextMode[statusMode];
    
    setStatusLoading(true);
    const success = await setSystemStatusInDB(newMode);
    setStatusLoading(false);
    
    if (success) {
      setStatusMode(newMode);
      const messages: Record<SystemStatusMode, string> = {
        'auto': 'System status set to AUTO (follows schedule 08:00-20:00)',
        'online': 'System forced ONLINE (visible to customers)',
        'offline': 'System forced OFFLINE (visible to customers)'
      };
      toast.success(messages[newMode]);
    } else {
      toast.error('Failed to update system status. Check RLS policies.');
    }
  };

  const fetchOrders = async (silent = false) => {
    if (silent && ordersBusy.current) return;
    ordersBusy.current = true;
    const showSpinner = !silent && !ordersSeen.current;
    if (showSpinner) setLoading(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const user = session?.user ?? null;
      if (!user) return;
      const listBase = 'id, user_id, created_at, vehicle_brand, vehicle_model, vehicle_year, engine, ecu, fuel, services, total_price, status, note, client_instruction, external_ref, credit_document_ref';
      const listWithConsent = `${listBase}, legal_consent, legal_consent_at, emission_offroad_consent, emission_offroad_consent_at, consent_summary`;
      const listWithLanguage = `${listWithConsent}, language`;
      const loadOrderList = (columns: string) => (
        supabase.from('orders').select(columns).order('created_at', { ascending: false })
      );
      const listedWithLanguage = await loadOrderList(listWithLanguage);
      const listedWithConsent = listedWithLanguage.error ? await loadOrderList(listWithConsent) : listedWithLanguage;
      const listed = listedWithConsent.error ? await loadOrderList(listBase) : listedWithConsent;
      const billing = await loadClientBilling(user);
      if (listed.error) throw listed.error;
      const labels = await loadClientLabels();
      const selfName = billing ? orderDisplayName(billing) : '';
      const selfEmail = billing?.email?.trim() || user.email || '';
      const links = creditOrderLinkMap(await loadCreditOrderLinks().catch(() => []));
      const next = ((listed.data || []) as StoredOrderRow[]).map((row) => {
        const clientId = String(row.user_id || '').trim();
        const label = labels.get(clientId);
        const owner = clientId
          ? {
              name: label?.name || (clientId === user.id ? selfName : ''),
              email: label?.email || (clientId === user.id ? selfEmail : ''),
            }
          : { name: '', email: '' };
        const order = normalizeOrder({
          ...row,
          file_url: 'stored',
          result_file_url: row.status === 'completed' ? 'stored' : null,
        }, owner);
        const storedNumber = String(row.external_ref || '').trim();
        const link = links.get(order.id);
        if (storedNumber || link) {
          const displayNumber = storedNumber || link?.displayNumber || order.order_number;
          order.credit_order_number = displayNumber;
          order.credit_document_label = link?.documentLabel || String(row.credit_document_ref || '').trim() || null;
          order.credit_spend_cancelled = link?.cancelled ?? order.status === 'cancelled';
          order.external_ref = storedNumber || link?.externalRef || order.order_number;
          order.order_number = displayNumber;
        }
        const pending = pendingCreditNotes.current.get(order.id);
        if (order.credit_note_number) {
          pendingCreditNotes.current.delete(order.id);
          return order;
        }
        if (!pending) return order;
        return {
          ...order,
          credit_note_number: pending.credit_note_number,
          credit_note_pdf: pending.credit_note_pdf,
        };
      });
      ordersSeen.current = true;
      setOrders(next);
      rememberAdmin({ orders: next });
    } catch (error) {
      console.error('Fetch error:', error);
      if (!silent) toast.error('Failed to fetch orders');
    } finally {
      ordersBusy.current = false;
      if (showSpinner) setLoading(false);
    }
  };

  useEffect(() => {
    if (isCheckingAuth) return;

    void Promise.all([fetchOrders(), calculateFinancialStats()]);

    const refresh = () => {
      fetchOrders(true);
    };
    const timer = window.setInterval(refresh, 8000);
    const onFocus = () => refresh();
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);

    const channel = supabase
      .channel('orders-realtime')
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'orders'
        },
        (payload) => {
          const row = payload.new as StoredOrderRow | undefined;
          if (payload.eventType === 'INSERT' && row?.id) {
            toast.info('New order received!');
          }
          refresh();
        }
      )
      .subscribe();

    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
      supabase.removeChannel(channel);
    };
  }, [isCheckingAuth]);

  useEffect(() => {
    setFinancialStats({
      grossRevenue: orderRevenue(orders),
      todayRevenue: todayOrderRevenue(orders),
    });
  }, [orders]);

  // Sync detailOrder with orders array when invoice or status changes
  useEffect(() => {
    if (detailOrder) {
      const updatedOrder = orders.find(o => o.id === detailOrder.id);
      if (updatedOrder && (
        updatedOrder.invoice_number !== detailOrder.invoice_number ||
        updatedOrder.invoice_url !== detailOrder.invoice_url ||
        updatedOrder.credit_note_number !== detailOrder.credit_note_number ||
        updatedOrder.credit_note_pdf !== detailOrder.credit_note_pdf ||
        updatedOrder.status !== detailOrder.status ||
        updatedOrder.result_file_url !== detailOrder.result_file_url ||
        updatedOrder.legal_consent_at !== detailOrder.legal_consent_at ||
        updatedOrder.emission_offroad_consent !== detailOrder.emission_offroad_consent ||
        updatedOrder.consent_summary !== detailOrder.consent_summary
      )) {
        setDetailOrder(updatedOrder);
        if (updatedOrder.id) {
          fetchActivityLogs(updatedOrder.id);
        }
      }
    }
  }, [orders, detailOrder]);

  const handleLogout = async () => {
    try {
      const { error } = await supabase.auth.signOut();
      if (error) {
        toast.error('Chyba pri odhlasovaní');
        return;
      }
      toast.success('Úspešne odhlásený');
      navigate('/login');
    } catch (error: any) {
      toast.error('Chyba pri odhlasovaní');
    }
  };

  const sendStatusEmail = async (order: Order, status: string, creditNoteNumber?: string) => {
    const orderId = order.order_number || order.id.slice(0, 8).toUpperCase();
    const clientUserId = clientIdOf(order);
    const orderLanguage = profileLanguage(order.language);
    const session = await supabase.auth.getSession();
    const accessToken = session.data.session?.access_token;
    if (!accessToken) throw new Error('Not authorized');
    const payload = {
      orderId: order.id,
      orderNumber: orderId,
      customerEmail: (order.customer_email || '').trim(),
      customerName: order.customer_name || '',
      carBrand: order.car_brand || '',
      carModel: order.car_model || '',
      year: order.year || 0,
      status,
      ...(clientUserId ? { clientUserId } : {}),
      ...(orderLanguage ? { language: orderLanguage } : {}),
      ...(creditNoteNumber?.trim() ? { creditNoteNumber: creditNoteNumber.trim() } : {}),
    };
    const postStatusEmail = async () => {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 20000);
      try {
        const response = await fetch(`${supabaseUrl}/functions/v1/status-email`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${accessToken}`,
            apikey: supabaseAnonKey,
          },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
        const responseData = await response.json().catch(() => ({}));
        if (!response.ok || responseData.success === false) {
          throw new Error(responseData.error || responseData.message || `HTTP ${response.status}`);
        }
        return responseData;
      } finally {
        window.clearTimeout(timer);
      }
    };
    try {
      return await postStatusEmail();
    } catch (error: any) {
      const network = error?.name === 'AbortError' || error instanceof TypeError || /Failed to fetch|NetworkError|aborted/i.test(String(error?.message || ''));
      if (network) {
        try {
          return await postStatusEmail();
        } catch (retryError: any) {
          console.error('[sendStatusEmail] Network error, credit note stays saved:', retryError);
          throw new Error('EMAIL_NETWORK');
        }
      }
      console.error('[sendStatusEmail]', error);
      throw new Error(error?.message || 'Email sa nepodarilo odoslať');
    }
  };

  const notifyStatusChange = (order: Order, status: string, creditNoteNumber?: string) => {
    window.setTimeout(() => {
      void sendStatusEmail(order, status, creditNoteNumber)
        .then(() => {
          toast.success('Email o zmene stavu bol odoslaný');
        })
        .catch((emailError: any) => {
          console.error('[notifyStatusChange] Email sending failed:', emailError);
          const errorMsg = emailError?.message || 'Neznáma chyba';
          if (errorMsg === 'EMAIL_NETWORK' || /Failed to fetch|NetworkError|timed out|aborted/i.test(errorMsg)) {
            toast.warning('Doklad je uložený. E-mail sa nepodarilo odoslať.');
            return;
          }
          if (errorMsg.includes('RESEND_API_KEY') || errorMsg.includes('API key')) {
            toast.error('Chyba: RESEND_API_KEY nie je nastavený alebo je neplatný');
          } else if (errorMsg.includes('domain') || errorMsg.includes('verified')) {
            toast.error('Chyba: Emailová doména nie je overená v Resend');
          } else {
            toast.error(`Chyba pri odosielaní emailu: ${errorMsg}`);
          }
        });
    }, 0);
  };

  // Log activity function
  const logActivity = async (_orderId: string, _action: string, _details: Record<string, any>, _adminId?: string) => {};

  const fetchActivityLogs = async (_orderId: string) => {
    setActivityLogs([]);
  };

  // Calculate financial statistics
  const calculateFinancialStats = async () => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const user = session?.user;
      if (!user) return;
      const result = await supabase.from('orders').select('total_price, status, created_at');
      const ordersData = result.data || [];
      const error = result.error;

      if (error) throw error;

      const next = {
        grossRevenue: orderRevenue(ordersData),
        todayRevenue: todayOrderRevenue(ordersData),
      };
      setFinancialStats(next);
      rememberAdmin({ stats: next });
    } catch (error) {
      console.error('[calculateFinancialStats] Error calculating stats:', error);
    }
  };

  const beginResultUpload = (orderId: string) => {
    pendingUploadId.current = orderId;
    setSelectedOrderId(orderId);
    if (!canUseOpenPicker()) {
      fileInputRef.current?.click();
      return;
    }
    void chooseResultFile(orderId);
  };

  const executeStatusChange = async (orderId: string, newStatus: string) => {
    const order = orders.find(o => o.id === orderId);
    if (!order || returnedCredit(order) || newStatus === 'cancelled') return;
    const live = await supabase.from('orders').select('status, credit_note_number').eq('id', orderId).maybeSingle();
    if (!live.error && (live.data?.status === 'cancelled' || String(live.data?.credit_note_number || '').trim())) {
      toast.error(CLOSED_ORDER_MESSAGE);
      void fetchOrders(true);
      return;
    }
    const previousStatus = order.status;
    const rebill = newStatus === 'completed'
      && previousStatus !== 'completed'
      && Boolean(order && repeatWorkCompletion(order));
    let chargedPrice = 0;
    if (rebill && order) {
      const charge = await chargeRepeatCompletion(order);
      if (!charge.ok) return;
      chargedPrice = charge.charged ? charge.price : 0;
    }
    
    // Optimistic UI update
    setOrders((prev) => prev.map((o) => (o.id === orderId ? { ...o, status: newStatus } : o)));

    try {
      const updateData: { status: string } = { status: newStatus };

      const { data, error } = await Promise.race([
        supabase.from('orders').update(updateData).eq('id', orderId).select('id'),
        new Promise<never>((_, reject) => {
          window.setTimeout(() => reject(new Error('Časový limit aktualizácie stavu')), 12000);
        }),
      ]);

      console.log('Update response:', { data, error });

      if (error) {
        console.error('Supabase update error:', error);
        throw error;
      }

      // DISCONNECTED: If cancelled, COMPLETELY STOP - NO automatic emails
      // Email is sent ONLY through Refund Wizard (openRefundModal -> issueCreditNote)
      if (newStatus === 'cancelled') {
        console.log('[executeStatusChange] Status is CANCELLED - NO automatic emails. Use Refund Wizard instead.');
        // Just update status, no emails
        return;
      }
      
      const statusLabels: Record<string, string> = {
        pending: 'Čakajúce',
        processing: 'V Procese',
        completed: 'Dokončené',
        paid: 'Zaplatené',
        cancelled: 'Zrušené',
      };
      toast.success(
        chargedPrice > 0
          ? `Stav zmenený na: ${statusLabels[newStatus] || newStatus}. Z kreditu bolo strhnutých ${formatCreditUnits(chargedPrice, language)}.`
          : `Stav zmenený na: ${statusLabels[newStatus] || newStatus}`,
      );
      if (newStatus !== previousStatus && order && (newStatus === 'processing' || newStatus === 'completed')) {
        notifyStatusChange(order, newStatus);
      }

      void fetchOrders(true);
    } catch (error: any) {
      console.error('Update error:', error);
      if (chargedPrice > 0 && clientIdOf(order)) {
        const restored = await restoreClientCredits(clientIdOf(order), chargedPrice, order?.id || '');
        if (!restored) toast.error('Stav sa nepodarilo uložiť a strhnuté kredity sa nepodarilo vrátiť.');
      }
      toast.error(`Chyba pri aktualizácii statusu: ${error.message || 'Neznáma chyba'}`);
      // Revert optimistic update
      if (order) {
        setOrders((prev) => prev.map((o) => (o.id === orderId ? { ...o, status: previousStatus || 'pending' } : o)));
      }
      await fetchOrders();
    }
  };

  const markOrderCancelled = (orderId: string) => {
    setOrders((prev) => prev.map((item) => (item.id === orderId ? { ...item, status: 'cancelled' } : item)));
    setDetailOrder((current) => (current?.id === orderId ? { ...current, status: 'cancelled' } : current));
  };

  const reportCreditError = (error: unknown) => {
    const message = error instanceof Error && error.message
      ? error.message
      : 'Dobropis sa nepodarilo vygenerovať.';
    console.error('[cancelOrderDirectly] Credit note error:', error);
    toast.error(message, { duration: 12000 });
  };

  const resolveInvoiceNumber = (source: Order, note: string) => {
    const marked = readInvoiceMark(note);
    const direct = (source.invoice_number || marked.invoice_number || '').trim();
    if (direct) return direct;
    const orderNumber = (source.order_number || '').trim();
    if ((marked.invoice_url || source.invoice_url) && /^RP-/i.test(orderNumber)) {
      return `INV-${orderNumber.replace(/^INV-/i, '').toUpperCase()}`;
    }
    return '';
  };

  const rememberIssuedCredit = (
    orderId: string,
    saved: { credit_note_number: string; credit_note_pdf: string },
  ) => {
    pendingCreditNotes.current.set(orderId, saved);
    setOrders((prev) => prev.map((item) => (item.id === orderId ? { ...item, ...saved } : item)));
    setDetailOrder((currentOrder) => (currentOrder?.id === orderId ? { ...currentOrder, ...saved } : currentOrder));
  };

  const cancelOrderDirectly = async (order: Order) => {
    const current = await supabase.from('orders').select('user_id,total_price,status,note').eq('id', order.id).maybeSingle();
    if (current.error || !current.data) {
      console.error('[cancelOrderDirectly] Load failed:', current.error);
      toast.error(current.error?.message || 'Objednávku sa nepodarilo načítať.');
      return;
    }
    const live = orders.find((item) => item.id === order.id) || order;
    const note = String(current.data.note || '');
    const existingCredit = readCreditNoteMark(note);
    const invoiceNumber = resolveInvoiceNumber(live, note);
    const alreadyCancelled = current.data.status === 'cancelled';
    if (!invoiceNumber && (live.invoice_number || note.includes('INV-'))) {
      console.error('[cancelOrderDirectly] Invoice was visible but its number could not be resolved', {
        orderId: order.id,
        orderNumber: live.order_number,
        invoiceNumber: live.invoice_number,
        note,
      });
      toast.error('Faktúra sa v objednávke nenašla, dobropis sa nevystavil.', { duration: 12000 });
    }

    let creditSaved: { credit_note_number: string; credit_note_pdf: string; credit_note_date: string } | null = null;
    if (invoiceNumber && !existingCredit.credit_note_number) {
      try {
        creditSaved = await issueCreditNote(
          { ...live, total_price: Number(current.data.total_price ?? live.total_price), invoice_number: invoiceNumber },
          invoiceNumber,
        );
        rememberIssuedCredit(order.id, creditSaved);
      } catch (creditError) {
        reportCreditError(creditError);
        if (alreadyCancelled) {
          setCancelConfirmOrder(null);
          return;
        }
      }
    }

    const refreshInvoiceUsage = () => {
      setInvoicesReload((value) => value + 1);
      try {
        localStorage.setItem(CREDIT_INVOICES_REFRESH_KEY, String(Date.now()));
      } catch {
        // Invoice usage reloads on the next invoices visit.
      }
    };

    const creditRefund = await refundOrderCredits(order.id);
    if (!creditRefund.ok) {
      setCancelConfirmOrder(null);
      toast.error(alreadyCancelled
        ? 'Objednávka je zrušená, ale kredity sa nepodarilo vrátiť.'
        : 'Kredity sa nepodarilo vrátiť. Stav objednávky ostal bez zmeny.');
      return;
    }

    if (alreadyCancelled) {
      setCancelConfirmOrder(null);
      if (creditSaved) {
        toast.success(creditRefund.refunded > 0
          ? 'Dobropis bol vystavený a kredity boli vrátené klientovi.'
          : 'Dobropis bol vystavený.');
        notifyStatusChange(order, 'cancelled', creditSaved.credit_note_number);
      } else if (creditRefund.refunded > 0) {
        toast.success('Kredity boli vrátené klientovi.');
      } else if (!invoiceNumber || existingCredit.credit_note_number) {
        toast.info('Objednávka je už zrušená.');
      }
      void fetchOrders(true);
      refreshInvoiceUsage();
      return;
    }

    const { data: updated, error: updateError } = await supabase
      .from('orders')
      .update({ status: 'cancelled' })
      .eq('id', order.id)
      .select('id, note');
    if (updateError || !updated?.length) {
      console.error('[cancelOrderDirectly] Status update failed:', updateError);
      setCancelConfirmOrder(null);
      void fetchOrders(true);
      refreshInvoiceUsage();
      toast.error(creditRefund.refunded > 0
        ? 'Kredity boli vrátené, ale stav objednávky sa nepodarilo zmeniť.'
        : (updateError?.message || 'Stav objednávky sa nepodarilo zmeniť.'));
      return;
    }
    if (creditSaved) {
      const after = readCreditNoteMark(String(updated[0].note || ''));
      if (after.credit_note_number !== creditSaved.credit_note_number) {
        console.error('[cancelOrderDirectly] Status update removed the credit note from the order note. Writing it again.');
        try {
          await rememberCreditNote(
            order.id,
            creditSaved.credit_note_number,
            creditSaved.credit_note_date,
            creditSaved.credit_note_pdf,
          );
        } catch (rewriteError) {
          reportCreditError(rewriteError);
        }
      }
    }

    markOrderCancelled(order.id);
    setCancelConfirmOrder(null);
    if (creditSaved) rememberIssuedCredit(order.id, creditSaved);

    void fetchOrders(true);
    refreshInvoiceUsage();
    notifyStatusChange(order, 'cancelled', creditSaved?.credit_note_number);
    const returned = creditRefund.refunded > 0;
    toast.success(
      creditSaved
        ? (returned
          ? 'Objednávka bola zrušená, kredity boli vrátené a bol vystavený dobropis.'
          : 'Objednávka bola zrušená a bol vystavený dobropis.')
        : (returned
          ? 'Objednávka bola zrušená a kredity boli vrátené klientovi.'
          : 'Objednávka bola zrušená.'),
    );
  };

  const confirmCancelOrder = async () => {
    const order = cancelConfirmOrder;
    if (!order || cancellingOrder) return;
    setCancellingOrder(true);
    try {
      await cancelOrderDirectly(order);
    } catch (error) {
      console.error('[confirmCancelOrder] Credit note error:', error);
      toast.error(error instanceof Error ? error.message : 'Objednávku sa nepodarilo zrušiť.', { duration: 12000 });
    } finally {
      setCancellingOrder(false);
    }
  };

  const generateMissingCreditNote = async (order: Order) => {
    if (issuingCreditId) return;
    setIssuingCreditId(order.id);
    try {
      await cancelOrderDirectly(order);
    } catch (error) {
      console.error('[generateMissingCreditNote] Credit note error:', error);
      toast.error(error instanceof Error ? error.message : 'Dobropis sa nepodarilo vygenerovať.', { duration: 12000 });
    } finally {
      setIssuingCreditId((current) => (current === order.id ? null : current));
    }
  };

  const handleFieldChange = (orderId: string, field: 'checksum_crc' | 'internal_note' | 'client_instruction', value: string) => {
    const order = orders.find(o => o.id === orderId);
    setEditingFields(prev => ({
      ...prev,
      [orderId]: {
        checksum_crc: prev[orderId]?.checksum_crc ?? order?.checksum_crc ?? '',
        internal_note: prev[orderId]?.internal_note ?? order?.internal_note ?? '',
        important_note: prev[orderId]?.important_note ?? order?.important_note ?? '',
        client_instruction: prev[orderId]?.client_instruction ?? order?.client_instruction ?? '',
        [field]: value
      }
    }));
  };

  const handleFieldBlur = async (orderId: string, field: 'checksum_crc' | 'internal_note') => {
    const order = orders.find(o => o.id === orderId);
    const editedValue = editingFields[orderId]?.[field];
    const originalValue = order?.[field] ?? '';
    
    // Only save if value actually changed
    if (editedValue === undefined || editedValue === originalValue) return;
    
    setSavingId(orderId);
    try {
      const { error } = await supabase
        .from('orders')
        .update({ [field]: editedValue || null })
        .eq('id', orderId);

      if (error) throw error;
      toast.success(`${field === 'checksum_crc' ? 'Checksum CRC' : 'Internal Note'} saved`);
      await fetchOrders();
      // Clear the editing state for this order
      setEditingFields(prev => {
        const newState = { ...prev };
        delete newState[orderId];
        return newState;
      });
    } catch (error) {
      console.error('Save error:', error);
      toast.error('Failed to save field');
    } finally {
      setSavingId(null);
    }
  };

  const persistOrderField = async (
    orderId: string,
    field: 'checksum_crc' | 'important_note',
    value: string | null,
  ) => {
    const existing = await supabase.from('orders').select('note').eq('id', orderId).maybeSingle();
    if (existing.error) throw existing.error;
    const note = packAdminNote(String(existing.data?.note ?? ''), field, value);
    const noteUpdate = await supabase.from('orders').update({ note }).eq('id', orderId).select('id');
    if (noteUpdate.error) throw noteUpdate.error;
  };

  const handleSaveFields = async (orderId: string, closeDetail = false) => {
    const order = orders.find((item) => item.id === orderId);
    const crc = (editingFields[orderId]?.checksum_crc ?? order?.checksum_crc ?? '').trim();
    const instruction = (editingFields[orderId]?.client_instruction ?? order?.client_instruction ?? '').trim() || null;

    setSavingId(orderId);
    try {
      const stored = crc || null;
      await persistOrderField(orderId, 'checksum_crc', stored);
      const instructionUpdate = await supabase.from('orders').update({ client_instruction: instruction }).eq('id', orderId);
      if (instructionUpdate.error) throw instructionUpdate.error;
      setOrders((prev) => prev.map((item) => (item.id === orderId ? { ...item, checksum_crc: stored, client_instruction: instruction } : item)));
      setEditingFields((prev) => {
        const next = { ...prev };
        delete next[orderId];
        return next;
      });
      if (closeDetail) {
        setDetailOrder((current) => (current?.id === orderId ? null : current));
      } else {
        setDetailOrder((current) => (current?.id === orderId ? { ...current, checksum_crc: stored, client_instruction: instruction } : current));
      }
      toast.success('Uložené');
      await fetchOrders(true);
    } catch (error) {
      console.error('Save error:', error);
      toast.error('Failed to save fields');
    } finally {
      setSavingId(null);
    }
  };

  const closeOrderDetail = () => {
    if (!detailOrder || savingId === detailOrder.id) return;
    const orderId = detailOrder.id;
    setEditingFields((prev) => {
      if (!prev[orderId]) return prev;
      const next = { ...prev };
      delete next[orderId];
      return next;
    });
    setDetailOrder(null);
  };

  const getEditableValue = (order: Order, field: 'checksum_crc' | 'internal_note' | 'client_instruction') => {
    if (editingFields[order.id]?.[field] !== undefined) {
      return editingFields[order.id][field];
    }
    return order[field] || '';
  };

  const handleResultUpload = async (source: React.ChangeEvent<HTMLInputElement> | File) => {
    const file = source instanceof File ? source : source.target.files?.[0];
    const input = source instanceof File ? null : source.target;
    const orderId = pendingUploadId.current || selectedOrderId;
    if (!file || !orderId) return;
    
    const order = orders.find(o => o.id === orderId);
    if (order && returnedCredit(order)) {
      toast.error(CLOSED_ORDER_MESSAGE);
      if (input) input.value = '';
      pendingUploadId.current = null;
      setSelectedOrderId(null);
      return;
    }
    
    if (uploadLock.current) return;

    const generation = ++uploadGeneration.current;
    uploadLock.current = orderId;
    setUploadingId(orderId);
    setUploadProgress(0);
    let chargedUpload: { userId: string; price: number; orderId: string } | null = null;
    let delivered = false;

    if (input) input.value = '';

    try {
      const currentOrder = orders.find(o => o.id === orderId);
      const existing = await supabase.from('orders').select('user_id, total_price, status, credit_note_number').eq('id', orderId).maybeSingle();
      if (existing.error) throw existing.error;
      const storedStatus = String(existing.data?.status || currentOrder?.status || '');
      const closedOnServer = storedStatus === 'cancelled' || Boolean(String(existing.data?.credit_note_number || '').trim());
      if (closedOnServer || (currentOrder && returnedCredit(currentOrder))) {
        toast.error(CLOSED_ORDER_MESSAGE);
        return;
      }

      const { data: { session } } = await supabase.auth.getSession();
      const storedResult = await uploadOrderFile(file, session?.user?.id || 'admin', {
        contentType: 'application/octet-stream',
        onProgress: (ratio) => {
          if (uploadGeneration.current !== generation) return;
          setUploadProgress(Math.min(99, Math.round(ratio * 100)));
        },
      });
      const billable: BillableOrder = {
        id: orderId,
        user_id: existing.data?.user_id || clientIdOf(currentOrder),
        total_price: existing.data?.total_price ?? currentOrder?.total_price,
        invoice_number: currentOrder?.invoice_number,
        result_file_url: currentOrder?.result_file_url,
        file_url: currentOrder?.file_url,
      };
      const rebill = storedStatus !== 'completed' && repeatWorkCompletion(billable);
      const charge = rebill ? await chargeRepeatCompletion(billable) : { ok: true, charged: false, price: 0 };
      if (charge.charged) chargedUpload = { userId: clientIdOf(billable), price: charge.price, orderId };
      if (!charge.ok || uploadGeneration.current !== generation) return;
      const nextStatus = statusAfterResultDelivery(currentOrder?.status ?? 'pending');
      await saveOrderResult(orderId, storedResult, nextStatus);
      if (uploadGeneration.current !== generation) return;

      setUploadProgress(100);
      setOrders(prev => prev.map(o => o.id === orderId ? { ...o, status: nextStatus, result_file_url: 'stored' } : o));
      setDetailOrder(current => current?.id === orderId ? { ...current, status: nextStatus, result_file_url: 'stored' } : current);
      toast.success(
        charge.charged
          ? `Stav zmenený na: Dokončené. Z kreditu bolo strhnutých ${formatCreditUnits(charge.price, language)}.`
          : 'Stav zmenený na: Dokončené',
      );
      if (currentOrder && nextStatus === 'completed') notifyStatusChange(currentOrder, 'completed');
      delivered = true;
    } catch (error) {
      console.error('[handleResultUpload] Upload error:', error);
      if (uploadGeneration.current !== generation) return;
      uploadLock.current = null;
      setUploadingId((current) => (current === orderId ? null : current));
      setUploadProgress(null);
      const detail = error instanceof Error ? error.message.replace(/\s+/g, ' ').trim().slice(0, 180) : '';
      toast.error(detail ? `Hotový súbor sa nepodarilo uložiť. ${detail}` : 'Hotový súbor sa nepodarilo uložiť');
      if (chargedUpload?.userId) {
        const restored = await restoreClientCredits(chargedUpload.userId, chargedUpload.price, chargedUpload.orderId);
        if (!restored) toast.error('Súbor sa nepodarilo uložiť a strhnuté kredity sa nepodarilo vrátiť.');
      }
    } finally {
      if (uploadGeneration.current !== generation) return;
      uploadLock.current = null;
      setUploadingId((current) => (current === orderId ? null : current));
      setUploadProgress(null);
      pendingUploadId.current = null;
      setSelectedOrderId(null);
    }

    if (delivered) void fetchOrders(true);
  };

  const chooseResultFile = async (orderId: string) => {
    const picked = await pickOpenOrderFile();
    if (pendingUploadId.current !== orderId) return;
    if (picked.kind === 'cancel') {
      pendingUploadId.current = null;
      setSelectedOrderId(null);
      return;
    }
    if (picked.kind === 'fallback') {
      fileInputRef.current?.click();
      return;
    }
    await handleResultUpload(picked.file);
  };

  const handleResultDownload = async (order: Order) => {
    try {
      const vehicle = [order.car_brand, order.car_model].map((part) => String(part ?? '').trim()).filter(Boolean).join(' ');
      await downloadOrderPart(
        order.id,
        'result',
        order.result_file_url || '',
        resultDownloadName(vehicle, order.order_number || order.id.slice(0, 8).toUpperCase()),
      );
    } catch (error) {
      console.error('Result download error:', error);
      toast.error('Hotový súbor sa nepodarilo stiahnuť');
    }
  };

  const handleClientFileDownload = async (order: Order) => {
    if (clientDownloadLock.current.has(order.id)) return;
    clientDownloadLock.current.add(order.id);
    const generation = (clientDownloadGen.current[order.id] ?? 0) + 1;
    clientDownloadGen.current[order.id] = generation;
    const report = (percent: number) => {
      if (clientDownloadGen.current[order.id] !== generation) return;
      setClientDownloadProgress((current) => ({ ...current, [order.id]: percent }));
    };
    const fallbackName = `client-${order.order_number || order.id.slice(0, 8)}`;
    const downloadName = suggestedClientDownloadName(order);
    let saveHandle: FileSystemFileHandle | null = null;
    let savedToDisk = false;
    try {
      const picked = await pickSaveFile(downloadName);
      if (picked.kind === 'handle') saveHandle = picked.handle;
      if (picked.kind === 'cancel' || clientDownloadGen.current[order.id] !== generation) return;
      setClientDownloadProgress((current) => ({ ...current, [order.id]: 0 }));
      const loaded = await downloadOrderPart(
        order.id,
        'client',
        order.file_url || '',
        fallbackName,
        report,
        true,
      );
      if (!loaded) return;
      if (saveHandle) {
        await writeBlobToHandle(saveHandle, loaded.blob);
        savedToDisk = true;
        await rememberSavedFile(saveHandle);
      } else {
        saveBlob(loaded.blob, downloadName);
        savedToDisk = true;
      }
      if (order.status === 'pending' && !returnedCredit(order)) {
        void executeStatusChange(order.id, 'processing');
      }
      setPreparedClientFiles((current) => ({ ...current, [order.id]: true }));
    } catch (error) {
      console.error('Client download error:', error);
      toast.error('Chyba pri sťahovaní súboru');
    } finally {
      if (saveHandle && !savedToDisk) await discardUnfinishedSave(saveHandle);
      clientDownloadLock.current.delete(order.id);
      if (clientDownloadGen.current[order.id] === generation) {
        setClientDownloadProgress((current) => {
          const next = { ...current };
          delete next[order.id];
          return next;
        });
      }
    }
  };

  const triggerUpload = (orderId: string) => {
    const order = orders.find((item) => item.id === orderId);
    const fileReady = Boolean(preparedClientFiles[orderId]);
    if (!order || returnedCredit(order) || !fileReady || (order.status !== 'pending' && order.status !== 'processing')) {
      if (order && returnedCredit(order)) toast.error(CLOSED_ORDER_MESSAGE);
      return;
    }
    beginResultUpload(orderId);
  };

  const openInvoice = async (order: Order) => {
    const stored = order.invoice_url?.trim() || '';
    const number = order.invoice_number?.trim() || '';
    if (!stored || !number) {
      toast.warning('K tejto objednávke nie je vystavená faktúra. Faktúra vzniká len pri nákupe kreditového balíka.');
      return;
    }
    try {
      await downloadStoredInvoice(stored, number);
    } catch (error) {
      console.error('Invoice download error:', error);
      toast.error('Faktúru sa nepodarilo stiahnuť');
    }
  };

  const openCreditNote = async (order: Order) => {
    if (!order.credit_note_pdf) {
      toast.warning('K tomuto dobropisu ešte nie je nahraté PDF.');
      return;
    }
    try {
      await downloadOrderCreditNote(order.id, {
        customerName: order.customer_name,
        customerEmail: order.customer_email,
      });
    } catch (error) {
      console.error('Credit note download error:', error);
      toast.error('Dobropis sa nepodarilo stiahnuť');
    }
  };

  const isoDate = (date: Date) => {
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${date.getFullYear()}-${month}-${day}`;
  };

  const applyExportPreset = (preset: 'month' | 'last' | 'year') => {
    const now = new Date();
    if (preset === 'month') {
      setExportFrom(isoDate(new Date(now.getFullYear(), now.getMonth(), 1)));
      setExportTo(isoDate(new Date(now.getFullYear(), now.getMonth() + 1, 0)));
    } else if (preset === 'last') {
      setExportFrom(isoDate(new Date(now.getFullYear(), now.getMonth() - 1, 1)));
      setExportTo(isoDate(new Date(now.getFullYear(), now.getMonth(), 0)));
    } else {
      setExportFrom(isoDate(new Date(now.getFullYear(), 0, 1)));
      setExportTo(isoDate(new Date(now.getFullYear(), 11, 31)));
    }
    setExportPreset(preset);
  };

  const openAccounting = () => {
    applyExportPreset('month');
    setExportCalendar(null);
    setAccountingOpen(true);
  };

  const closeAccounting = () => {
    setExportCalendar(null);
    setAccountingOpen(false);
  };

  useEffect(() => {
    if (section === 'invoices') return;
    setInvoiceSettingsOpen(false);
    setAccountingOpen(false);
  }, [section]);

  useEffect(() => {
    if (!exportCalendar) return;
    const onPointer = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest('[data-accounting-date]')) return;
      setExportCalendar(null);
    };
    window.addEventListener('pointerdown', onPointer);
    return () => window.removeEventListener('pointerdown', onPointer);
  }, [exportCalendar]);

  useEffect(() => {
    if (!accountingOpen) return;
    if (!exportFrom || !exportTo || exportFrom > exportTo) {
      setExportCounts({ invoices: 0, credits: 0, total: 0 });
      return;
    }
    let cancelled = false;
    setExportCounts(null);
    void previewInvoiceArchive(exportFrom, exportTo)
      .then((counts) => {
        if (!cancelled) setExportCounts(counts);
      })
      .catch((error: unknown) => {
        console.error('Invoice archive preview error:', error);
        if (!cancelled) setExportCounts({ invoices: 0, credits: 0, total: 0 });
      });
    return () => {
      cancelled = true;
    };
  }, [accountingOpen, exportFrom, exportTo]);

  const downloadStripePdf = async () => {
    if (stripePdfBusy || invoiceDownloadBusy) return;
    if (!exportFrom || !exportTo || exportFrom > exportTo) {
      toast.error('Vyberte platný dátum od a do.');
      return;
    }
    setStripePdfBusy(true);
    try {
      const invoices = await creditPackageInvoicesInRange(exportFrom, exportTo).catch((error: unknown) => {
        console.error('[stripe-pdf-documents]', error);
        return [];
      });
      const settlement = await readStripeSettlement(exportFrom, exportTo);
      const documentGross = invoices.reduce((sum, row) => sum + row.amount, 0);
      await downloadStripeSettlementPdf({
        from: exportFrom,
        to: exportTo,
        documents: invoices.map((row) => ({
          number: row.invoiceNumber,
          issuedAt: row.issuedAt,
          amount: row.amount,
        })),
        documentGross,
        settlement,
      });
      toast.success(settlement
        ? 'PDF prehľad Stripe je stiahnutý.'
        : 'PDF prehľad je stiahnutý. Live výplaty Stripe zatiaľ nie sú načítané.');
    } catch (error) {
      console.error('Stripe settlement PDF error:', error);
      toast.error('PDF prehľad Stripe sa nepodarilo vytvoriť.');
    } finally {
      setStripePdfBusy(false);
    }
  };

  const downloadAccountingZip = async () => {
    if (stripePdfBusy || invoiceDownloadBusy) return;
    if (!exportFrom || !exportTo || exportFrom > exportTo) {
      toast.error('Vyberte platný dátum od a do.');
      return;
    }
    setInvoiceDownloadBusy(true);
    try {
      const count = await exportInvoiceArchive(exportFrom, exportTo);
      if (!count) toast.warning('V tomto období nie je žiadny PDF doklad.');
      else toast.success(`Záloha obsahuje ${count} ${count === 1 ? 'doklad' : count < 5 ? 'doklady' : 'dokladov'}.`);
    } catch (error) {
      console.error('Invoice archive error:', error);
      toast.error(error instanceof Error ? error.message : 'Zálohu sa nepodarilo vytvoriť');
    } finally {
      setInvoiceDownloadBusy(false);
    }
  };

  const yearOrders = orders.filter((order) => matchesYearFilter(order.created_at, orderYear));
  const yearGrossRevenue = orderRevenue(yearOrders);
  const todayRevenue = todayOrderRevenue(orders);

  const filteredOrders = yearOrders.filter((order) => {
    const searchLower = searchTerm.toLowerCase();
    const matchesSearch = 
      (order.order_number || '').toLowerCase().includes(searchLower) ||
      (order.customer_name || '').toLowerCase().includes(searchLower) ||
      (order.customer_email || '').toLowerCase().includes(searchLower) ||
      (order.car_brand || '').toLowerCase().includes(searchLower) ||
      (order.car_model || '').toLowerCase().includes(searchLower) ||
      (order.checksum_crc || '').toLowerCase().includes(searchLower);
    
    const matchesStatus = statusFilter === 'all' || order.status === statusFilter;
    
    return matchesSearch && matchesStatus;
  });

  const STATUS_TEXT_COLOR: Record<string, string> = {
    all: '#00eaff',
    pending: '#facc15',
    processing: '#06b6d4',
    completed: '#22c55e',
    cancelled: '#ef4444',
  };

  const FILTER_FACE: Record<string, string> = {
    all: '!border-primary/70 !bg-[#000000] shadow-[0_0_18px_rgba(0,242,255,0.28)] hover:!border-primary hover:!bg-[#000000] hover:shadow-[0_0_22px_rgba(0,242,255,0.38)]',
    pending: '!border-yellow-400/80 !bg-yellow-500/25 shadow-[0_0_18px_rgba(250,204,21,0.55)] hover:!border-yellow-400 hover:!bg-yellow-500/35 hover:shadow-[0_0_22px_rgba(250,204,21,0.7)]',
    processing: '!border-cyan-300/80 !bg-cyan-500/25 shadow-[0_0_18px_rgba(34,211,238,0.55)] hover:!border-cyan-300 hover:!bg-cyan-500/35 hover:shadow-[0_0_22px_rgba(34,211,238,0.7)]',
    completed: '!border-green-400/80 !bg-green-500/25 shadow-[0_0_18px_rgba(74,222,128,0.55)] hover:!border-green-400 hover:!bg-green-500/35 hover:shadow-[0_0_22px_rgba(74,222,128,0.7)]',
    cancelled: '!border-red-400/70 !bg-red-500/25 shadow-[0_0_18px_rgba(248,113,113,0.55)] hover:!border-red-400 hover:!bg-red-500/35 hover:shadow-[0_0_22px_rgba(248,113,113,0.7)]',
  };

  const STATUS_CELL_CLASS: Record<string, string> = {
    pending: 'border-yellow-400/80 bg-yellow-500/10 text-yellow-400 shadow-[0_0_12px_rgba(250,204,21,0.28)]',
    processing: 'border-cyan-300/80 bg-cyan-500/10 text-cyan-300 shadow-[0_0_12px_rgba(34,211,238,0.28)]',
    completed: 'border-green-400/80 bg-green-500/10 text-green-400 shadow-[0_0_12px_rgba(74,222,128,0.28)]',
    paid: 'border-green-400/80 bg-green-500/10 text-green-400 shadow-[0_0_12px_rgba(74,222,128,0.28)]',
    cancelled: 'border-red-400/70 bg-red-500/10 text-red-400 shadow-[0_0_12px_rgba(248,113,113,0.28)]',
  };

  const getStatusClass = (status: string) => {
    switch (status) {
      case 'paid':
        return 'status-paid';
      case 'pending':
        return 'status-pending';
      case 'processing':
        return 'status-processing';
      case 'completed':
        return 'status-completed';
      case 'cancelled':
        return 'status-cancelled';
      default:
        return 'status-pending';
    }
  };

  const getDisplayAmount = (order: Order) => {
    const amount = parseFloat(order.total_price?.toString() || '0');
    return Math.abs(amount);
  };

  useEffect(() => {
    loadServiceCatalog()
      .then(() => setOrders((current) => [...current]))
      .catch(() => undefined);
  }, []);

const getServiceNames = (serviceIds: string[] | string | null) => {
    if (!serviceIds) return '';
    const label = (id: string) => lookupServiceName(id) || SERVICES.find((s) => s.id === id)?.name || id;
    if (Array.isArray(serviceIds)) {
      return serviceIds.map((id: string) => label(id)).filter(Boolean).join(', ');
    }
    // Try to parse as JSON, otherwise treat as plain text
    try {
      const ids = JSON.parse(serviceIds);
      return ids.map((id: string) => label(id)).filter(Boolean).join(', ');
    } catch {
      // Already a plain text service name(s), return as-is
      return serviceIds;
    }
  };

  const formatLocalDateTime = (utcDateString: string) => {
    const date = new Date(utcDateString);
    if (Number.isNaN(date.getTime())) return '—';
    const day = String(date.getDate()).padStart(2, '0');
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const hour = String(date.getHours()).padStart(2, '0');
    const minute = String(date.getMinutes()).padStart(2, '0');
    return `${day}.${month}.${date.getFullYear()} ${hour}:${minute}`;
  };

  // Fetch activity logs when detail order changes
  useEffect(() => {
    if (detailOrder?.id) {
      fetchActivityLogs(detailOrder.id);
    } else {
      setActivityLogs([]);
    }
  }, [detailOrder?.id]);

  // Show loading while checking auth
  if (isCheckingAuth) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="text-center">
          <div className="w-12 h-12 border-4 border-primary border-t-transparent rounded-full animate-spin mx-auto mb-4" />
          <p className="text-muted-foreground">Kontrola prístupu...</p>
        </div>
      </div>
    );
  }

  return (
    <>
      <input
        ref={fileInputRef}
        type="file"
        className="hidden"
        onChange={handleResultUpload}
        accept=".bin,.ori,.mod,.ecu"
      />

      <div className={`admin-portal mx-auto flex min-h-screen w-full min-w-0 max-w-[1600px] flex-col px-4 ${section === 'services' ? 'lg:h-dvh lg:max-h-dvh lg:overflow-hidden' : ''}`}>
      {/* Header */}
      <header className="sticky top-0 z-50 w-full border-b border-primary/25">
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-background/80 backdrop-blur-sm" />
        <div className="admin-header relative flex items-center justify-between gap-3 py-3">
          <div className="admin-header-brand flex shrink-0 items-center gap-6">
            <NavLogo />
            <SystemStatus showModeLabel />
          </div>
          <div className="admin-header-actions flex flex-nowrap items-center justify-end gap-3">
            <button
              onClick={cycleStatusMode}
              disabled={statusLoading}
              className={`flex items-center gap-2 rounded-lg border px-4 py-2 transition-all disabled:opacity-50 ${
                statusMode === 'online'
                  ? 'border-green-400 bg-green-500/25 text-green-300 shadow-[0_0_16px_rgba(74,222,128,0.55)] hover:bg-green-500/35 hover:shadow-[0_0_20px_rgba(74,222,128,0.7)]'
                  : statusMode === 'offline'
                    ? 'border-red-400 bg-red-500/25 text-red-300 shadow-[0_0_16px_rgba(248,113,113,0.55)] hover:bg-red-500/35 hover:shadow-[0_0_20px_rgba(248,113,113,0.7)]'
                    : 'border-primary/50 bg-primary/20 text-primary hover:bg-primary/30'
              }`}
            >
              <Power className={`w-4 h-4 ${statusLoading ? 'animate-spin' : ''}`} />
              {statusLoading ? 'Updating...' : statusMode === 'online' ? 'Force ONLINE' : statusMode === 'offline' ? 'Force OFFLINE' : 'Auto (Schedule)'}
            </button>
            <button
              onClick={handleLogout}
              className="flex h-[42px] items-center gap-2 rounded-lg border border-primary/50 bg-primary/20 px-4 text-base text-primary shadow-[0_0_16px_rgba(0,242,255,0.35)] transition-colors hover:border-primary hover:bg-primary/30 hover:shadow-[0_0_16px_rgba(0,242,255,0.5)]"
            >
              <LogOut className="w-4 h-4" />
              Odhlásiť sa
            </button>
          </div>
        </div>
      </header>

      <div className={`w-full flex-grow pt-3 ${section === 'services' ? 'lg:flex lg:min-h-0 lg:flex-1 lg:flex-col' : ''}`}>
        <div className="admin-tabbar mb-3 flex w-full flex-nowrap items-end gap-3">
        <div className="admin-nav inline-flex shrink-0 flex-wrap items-end rounded-lg border border-transparent bg-transparent p-0.5 text-base font-semibold">
          <button
            type="button"
            onClick={() => setSection('orders')}
            className={`inline-flex h-9 items-center border px-[11px] transition-[background-color,border-color,box-shadow,color] duration-200 ${section === 'orders' ? 'relative z-10 rounded-t-md rounded-b-none border-[#00d4ff] border-b-0 bg-[#00d4ff]/40 text-[#e7fbff] shadow-[inset_0_0_18px_rgba(0,212,255,0.65),0_0_16px_rgba(0,212,255,0.5)] after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-[14px] after:bg-gradient-to-b after:from-[rgba(0,212,255,0.75)] after:to-transparent' : 'rounded-md border-[#00d4ff]/75 bg-[#00d4ff]/[0.16] text-[#00d4ff] shadow-[0_0_12px_rgba(0,212,255,0.32)] hover:border-[#00d4ff] hover:bg-[#00d4ff]/[0.22] hover:shadow-[0_0_14px_rgba(0,212,255,0.42)]'}`}
          >
            Objednávky
          </button>
          <button
            type="button"
            onClick={() => setSection('clients')}
            className={`inline-flex h-9 items-center border px-[11px] transition-[background-color,border-color,box-shadow,color] duration-200 ${section === 'clients' ? 'relative z-10 rounded-t-md rounded-b-none border-[#22c55e] border-b-0 bg-[#22c55e]/40 text-[#e8ffe9] shadow-[inset_0_0_18px_rgba(34,197,94,0.65),0_0_16px_rgba(34,197,94,0.5)] after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-[14px] after:bg-gradient-to-b after:from-[rgba(34,197,94,0.75)] after:to-transparent' : 'rounded-md border-[#22c55e]/75 bg-[#22c55e]/[0.16] text-[#22c55e] shadow-[0_0_12px_rgba(34,197,94,0.32)] hover:border-[#22c55e] hover:bg-[#22c55e]/[0.22] hover:shadow-[0_0_14px_rgba(34,197,94,0.42)]'}`}
          >
            Klienti
          </button>
          <button
            type="button"
            onClick={() => setSection('services')}
            className={`inline-flex h-9 items-center border px-[11px] transition-[background-color,border-color,box-shadow,color] duration-200 ${section === 'services' ? 'relative z-10 rounded-t-md rounded-b-none border-[#f59e0b] border-b-0 bg-[#f59e0b]/40 text-[#fff4d4] shadow-[inset_0_0_18px_rgba(245,158,11,0.65),0_0_16px_rgba(245,158,11,0.5)] after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-[14px] after:bg-gradient-to-b after:from-[rgba(245,158,11,0.75)] after:to-transparent' : 'rounded-md border-[#f59e0b]/75 bg-[#f59e0b]/[0.16] text-[#f59e0b] shadow-[0_0_12px_rgba(245,158,11,0.32)] hover:border-[#f59e0b] hover:bg-[#f59e0b]/[0.22] hover:shadow-[0_0_14px_rgba(245,158,11,0.42)]'}`}
          >
            Služby
          </button>
          <button
            type="button"
            onClick={() => setSection('hours')}
            className={`inline-flex h-9 items-center border px-[11px] transition-[background-color,border-color,box-shadow,color] duration-200 ${section === 'hours' ? 'relative z-10 rounded-t-md rounded-b-none border-[#8B5CF6] border-b-0 bg-[#8B5CF6]/40 text-[#f3e8ff] shadow-[inset_0_0_18px_rgba(139,92,246,0.65),0_0_16px_rgba(139,92,246,0.5)] after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-[14px] after:bg-gradient-to-b after:from-[rgba(139,92,246,0.75)] after:to-transparent' : 'rounded-md border-[#8B5CF6]/75 bg-[#8B5CF6]/[0.16] text-[#a78bfa] shadow-[0_0_12px_rgba(139,92,246,0.32)] hover:border-[#8B5CF6] hover:bg-[#8B5CF6]/[0.22] hover:text-[#c4b5fd] hover:shadow-[0_0_14px_rgba(139,92,246,0.42)]'}`}
          >
            Otváracie hodiny
          </button>
          <button
            type="button"
            onClick={() => setSection('invoices')}
            className={`inline-flex h-9 items-center border px-[11px] transition-[background-color,border-color,box-shadow,color] duration-200 ${section === 'invoices' ? 'relative z-10 rounded-t-md rounded-b-none border-[#f472b6] border-b-0 bg-[#f472b6]/40 text-[#ffe4f1] shadow-[inset_0_0_18px_rgba(244,114,182,0.65),0_0_16px_rgba(244,114,182,0.5)] after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-[14px] after:bg-gradient-to-b after:from-[rgba(244,114,182,0.75)] after:to-transparent' : 'rounded-md border-[#f472b6]/75 bg-[#f472b6]/[0.16] text-[#f472b6] shadow-[0_0_12px_rgba(244,114,182,0.32)] hover:border-[#f472b6] hover:bg-[#f472b6]/[0.22] hover:shadow-[0_0_14px_rgba(244,114,182,0.42)]'}`}
          >
            Faktúry
          </button>
        </div>
        </div>
        <div hidden={section !== 'clients'}>
          {visited.includes('clients') || section === 'clients' ? <ClientCredits onlineIds={onlineIds} reloadKey={clientsReload} active={section === 'clients'} /> : null}
        </div>
        <div hidden={section !== 'services'} className={section === 'services' ? 'lg:flex lg:min-h-0 lg:flex-1 lg:flex-col lg:overflow-hidden' : undefined}>
          {visited.includes('services') || section === 'services' ? <AdminServices /> : null}
        </div>
        <div hidden={section !== 'hours'}>
          {visited.includes('hours') || section === 'hours' ? <OpeningHours /> : null}
        </div>
        <div hidden={section !== 'invoices'}>
          {visited.includes('invoices') || section === 'invoices' ? (
            <div className="min-w-0 max-w-full">
              <CreditPackageInvoices
                scope="admin"
                reloadKey={invoicesReload}
                headerAction={(
                  <>
                    <button
                      type="button"
                      onClick={() => setInvoiceSettingsOpen(true)}
                      title="Nastavenia faktúry"
                      aria-label="Nastavenia faktúry"
                      className="inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded-lg border border-[#eab308] bg-[rgba(234,179,8,0.14)] px-2 text-[#fde047] shadow-[0_0_16px_rgba(234,179,8,0.32)] transition-all duration-200 hover:border-[#facc15] hover:bg-[rgba(234,179,8,0.24)] hover:shadow-[0_0_24px_rgba(250,204,21,0.45)]"
                    >
                      <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                      <Settings className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={openAccounting}
                      className="inline-flex h-[42px] shrink-0 items-center gap-2 rounded-lg border border-[#06b6d4] bg-[rgba(6,182,212,0.14)] px-3 text-sm font-semibold text-[#00eaff] shadow-[0_0_16px_rgba(6,182,212,0.38)] transition-all duration-200 hover:border-[#00eaff] hover:bg-[rgba(6,182,212,0.24)] hover:shadow-[0_0_24px_rgba(0,242,255,0.62)]"
                    >
                      <FileText className="h-4 w-4" />
                      Účtovníctvo / Export
                    </button>
                  </>
                )}
              />
              {invoiceSettingsOpen ? <InvoiceSettingsPanel onClose={() => setInvoiceSettingsOpen(false)} /> : null}
            </div>
          ) : null}
        </div>
        <div hidden={section !== 'orders'}>
        <>
        <div className="admin-stats mb-3 grid w-full grid-cols-6 gap-2">
          <div className="min-w-0 rounded-none border-t-4 border-t-white bg-[#0f172a] px-2.5 py-2 shadow-[inset_0_0_28px_rgba(255,255,255,0.2)]">
            <p className="truncate text-xs font-extrabold uppercase tracking-wide text-white">Celkové tržby</p>
            <p className="mt-1 whitespace-nowrap text-lg font-black leading-none tabular-nums text-cyan-400">
              {formatCreditUnits(yearGrossRevenue, language)}
            </p>
          </div>
          <div className="min-w-0 rounded-none border-t-4 border-t-[#8B5CF6] bg-[#0f172a] px-2.5 py-2 shadow-[inset_0_0_28px_rgba(139,92,246,0.2)]">
            <p className="truncate text-xs font-extrabold uppercase tracking-wide text-white">Dnešné tržby</p>
            <p className="mt-1 whitespace-nowrap text-lg font-black leading-none tabular-nums text-sky-400">
              {formatCreditUnits(todayRevenue, language)}
            </p>
          </div>
          <div className="min-w-0 rounded-none border-t-4 border-t-[#eab308] bg-[#0f172a] px-2.5 py-2 shadow-[inset_0_0_28px_rgba(234,179,8,0.16)]">
            <p className="truncate text-xs font-extrabold uppercase tracking-wide text-white">Čakajúce</p>
            <p className="mt-1 truncate text-2xl font-black leading-none text-[#facc15]">
              {yearOrders.filter((order) => order.status === 'pending').length}
            </p>
          </div>
          <div className="min-w-0 rounded-none border-t-4 border-t-[#06b6d4] bg-[#0f172a] px-2.5 py-2 shadow-[inset_0_0_28px_rgba(6,182,212,0.16)]">
            <p className="truncate text-xs font-extrabold uppercase tracking-wide text-white">V procese</p>
            <p className="mt-1 truncate text-2xl font-black leading-none text-[#06b6d4]">
              {yearOrders.filter((order) => order.status === 'processing').length}
            </p>
          </div>
          <div className="min-w-0 rounded-none border-t-4 border-t-[#22c55e] bg-[#0f172a] px-2.5 py-2 shadow-[inset_0_0_28px_rgba(34,197,94,0.16)]">
            <p className="truncate text-xs font-extrabold uppercase tracking-wide text-white">Dokončené</p>
            <p className="mt-1 truncate text-2xl font-black leading-none text-green-400">
              {yearOrders.filter((order) => order.status === 'completed').length}
            </p>
          </div>
          <div className="min-w-0 rounded-none border-t-4 border-t-[#ef4444] bg-[#0f172a] px-2.5 py-2 shadow-[inset_0_0_28px_rgba(239,68,68,0.14)]">
            <p className="truncate text-xs font-extrabold uppercase tracking-wide text-white">Zrušené</p>
            <p className="mt-1 truncate text-2xl font-black leading-none text-[#ef4444]">
              {yearOrders.filter((order) => order.status === 'cancelled').length}
            </p>
          </div>
        </div>

        {/* Orders Table */}
        <div className="h-fit w-full min-w-0 shrink-0 rounded-xl bg-background/40 backdrop-blur-xl border border-primary/20 shadow-[0_0_30px_rgba(59,130,246,0.15)]">
          <div className="admin-orders-toolbar flex items-center justify-end gap-3 border-b border-primary/30 bg-[#0a192f] py-2.5 pl-4 pr-4">
            <div className="admin-orders-search relative w-72 shrink-0">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-primary" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Hľadať objednávky..."
                className="h-[42px] w-full rounded-lg border border-primary/60 bg-transparent py-2 pl-9 pr-4 text-base leading-6 text-foreground shadow-[0_0_14px_rgba(0,242,255,0.28)] placeholder:text-muted-foreground transition-shadow hover:border-primary hover:shadow-[0_0_16px_rgba(0,242,255,0.42)] focus:border-primary focus:outline-none focus:shadow-[0_0_18px_rgba(0,242,255,0.5)]"
              />
            </div>
            <div
              ref={yearMenuRef}
              className={`admin-orders-year relative w-36 shrink-0 ${yearMenuOpen ? 'z-30' : ''}`}
            >
              <button
                type="button"
                aria-haspopup="listbox"
                aria-expanded={yearMenuOpen}
                aria-label={orderYear === 'all' ? 'Rok Všetky' : `Rok ${orderYear}`}
                onClick={() => {
                  setStatusMenuOpen(false);
                  setYearMenuOpen((open) => !open);
                }}
                className="admin-filter-select inline-flex h-[42px] w-full shrink-0 items-center justify-between !rounded-lg !border !border-[#f5b731]/70 !bg-[#000000] px-4 py-2 text-left !text-base font-semibold text-[#ffe082] shadow-[0_0_18px_rgba(245,183,49,0.28)] transition-shadow hover:!border-[#f5b731] hover:shadow-[0_0_22px_rgba(245,183,49,0.38)] focus:outline-none"
              >
                <span className="tabular-nums">{orderYear === 'all' ? 'Všetky' : `Rok ${orderYear}`}</span>
                <svg
                  viewBox="0 0 12 12"
                  aria-hidden="true"
                  className={`h-3 w-3 shrink-0 text-[#ffe082] transition-transform duration-200 ${yearMenuOpen ? 'rotate-180' : ''}`}
                >
                  <path d="M2.2 4.2 L6 8.2 L9.8 4.2" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
              {yearMenuOpen ? (
                <div
                  role="listbox"
                  aria-label="Rok objednávok"
                  className="absolute right-0 top-[calc(100%+4px)] z-30 w-full overflow-hidden rounded-lg border border-[#f5b731]/45 bg-[#071018] py-1 shadow-[0_12px_32px_rgba(0,0,0,0.55)]"
                >
                  {orderYearChoices.map((year) => (
                    <button
                      key={year}
                      type="button"
                      role="option"
                      aria-selected={orderYear === year}
                      onClick={() => {
                        setOrderYear(year);
                        setYearMenuOpen(false);
                      }}
                      className={`block w-full px-4 py-2 text-left text-base font-semibold ${orderYear === year ? 'bg-[#f5b731]/20 text-[#ffe082]' : 'text-[#ffe082]/80 hover:bg-[#ffe082]/12 hover:text-[#ffe082]'}`}
                    >
                      Rok {year}
                    </button>
                  ))}
                  <button
                    type="button"
                    role="option"
                    aria-selected={orderYear === 'all'}
                    onClick={() => {
                      setOrderYear('all');
                      setYearMenuOpen(false);
                    }}
                    className={`block w-full px-4 py-2 text-left text-base font-semibold ${orderYear === 'all' ? 'bg-[#f5b731]/20 text-[#ffe082]' : 'text-[#ffe082]/80 hover:bg-[#ffe082]/12 hover:text-[#ffe082]'}`}
                  >
                    Všetky
                  </button>
                </div>
              ) : null}
            </div>
            <div
              ref={statusMenuRef}
              className={`admin-orders-status relative w-40 shrink-0 ${statusMenuOpen ? 'z-30' : ''}`}
              onFocusOut={(event) => {
                const next = event.relatedTarget;
                if (next instanceof Node && statusMenuRef.current?.contains(next)) return;
                window.setTimeout(() => {
                  const active = document.activeElement;
                  if (active instanceof Node && statusMenuRef.current?.contains(active)) return;
                  setStatusMenuOpen(false);
                }, 0);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Tab') {
                  setStatusMenuOpen(false);
                  return;
                }
                if (event.key === 'Escape') {
                  if (!statusMenuOpenRef.current) return;
                  event.preventDefault();
                  setStatusMenuOpen(false);
                  statusFilterButtonRef.current?.focus();
                  return;
                }
                if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
                event.preventDefault();
                moveStatusHighlight(event.key === 'ArrowDown' ? 1 : -1);
              }}
            >
              <button
                ref={statusFilterButtonRef}
                type="button"
                aria-haspopup="listbox"
                aria-expanded={statusMenuOpen}
                onClick={() => {
                  setYearMenuOpen(false);
                  if (statusMenuOpenRef.current) {
                    setStatusMenuOpen(false);
                    return;
                  }
                  statusHighlightRef.current = statusFilter;
                  statusMenuOpenRef.current = true;
                  setStatusHighlight(statusFilter);
                  setStatusMenuOpen(true);
                }}
                className={`admin-filter-select orders-status-filter inline-flex h-[42px] w-full shrink-0 items-center justify-start !rounded-lg !border bg-[length:0.8rem] bg-[position:right_0.4rem_center] bg-no-repeat px-4 py-2 text-left !text-base font-semibold transition-shadow focus:outline-none ${FILTER_FACE[statusFilter] || FILTER_FACE.all}`}
                style={{
                  color: STATUS_TEXT_COLOR[statusFilter] || STATUS_TEXT_COLOR.all,
                  colorScheme: 'dark',
                  backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='${encodeURIComponent(STATUS_TEXT_COLOR[statusFilter] || STATUS_TEXT_COLOR.all)}' stroke-width='2.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M6 9l6 6 6-6'/%3E%3C/svg%3E")`,
                }}
              >
                {STATUS_FILTER_OPTIONS.find((option) => option.value === statusFilter)?.label ?? 'Všetky'}
              </button>
              {statusMenuOpen ? (
                <div
                  role="listbox"
                  aria-label="Stav objednávok"
                  className="orders-status-menu absolute right-0 top-[calc(100%+4px)] z-30 w-full overflow-hidden rounded-lg border border-white/15 py-1 shadow-[0_12px_32px_rgba(0,0,0,0.55)]"
                >
                  {STATUS_FILTER_OPTIONS.map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      role="option"
                      data-status={option.value}
                      aria-selected={statusHighlight === option.value}
                      onClick={() => {
                        setStatusFilter(option.value);
                        setStatusMenuOpen(false);
                        statusFilterButtonRef.current?.focus();
                      }}
                      className="block w-full px-4 py-2 text-left text-base font-semibold"
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
          <div className="admin-orders-scroll max-h-[calc(100vh-23.25rem)] overflow-auto">
            <table className="w-full min-w-[95.25rem] table-fixed border-separate border-spacing-0 text-base">
              <colgroup>
                <col style={{ width: '11%' }} />
                <col style={{ width: '26.4%' }} />
                <col style={{ width: '4.8%' }} />
                <col style={{ width: '9.8%' }} />
                <col style={{ width: '24.5%' }} />
                <col style={{ width: '4.6%' }} />
                <col style={{ width: '7.9%' }} />
                <col style={{ width: '11%' }} />
              </colgroup>
              <thead className="sticky top-0 z-20">
                <tr className="bg-[#0a192f] shadow-md">
                  <th className="overflow-hidden border-b border-r border-primary/30 border-r-slate-500 bg-[#0a192f] px-2 py-2.5 text-left text-sm font-bold uppercase tracking-wide text-white">ID / Doklad</th>
                  <th className="overflow-hidden border-b border-r border-primary/30 border-r-slate-500 bg-[#0a192f] px-2 py-2.5 text-left text-sm font-bold uppercase tracking-wide text-white">Vozidlo</th>
                  <th className="overflow-hidden border-b border-r border-primary/30 border-r-slate-500 bg-[#0a192f] px-1.5 py-2.5 text-center text-sm font-bold uppercase tracking-wide text-white">CRC</th>
                  <th className="overflow-hidden whitespace-nowrap border-b border-r border-primary/30 border-r-slate-500 bg-[#0a192f] px-2 py-2.5 text-left text-sm font-bold uppercase tracking-wide text-white">Dátum</th>
                  <th className="overflow-hidden border-b border-r border-primary/30 border-r-slate-500 bg-[#0a192f] px-2 py-2.5 text-left text-sm font-bold uppercase tracking-wide text-white">Zákazník</th>
                  <th className="overflow-hidden whitespace-nowrap border-b border-r border-primary/30 border-r-slate-500 bg-[#0a192f] px-2 py-2.5 text-center text-sm font-bold uppercase tracking-wide text-white">Cena</th>
                  <th className="overflow-hidden border-b border-r border-primary/30 border-r-slate-500 bg-[#0a192f] px-2 py-2.5 text-center text-sm font-bold uppercase tracking-wide text-white">Stav</th>
                  <th className="overflow-hidden border-b border-primary/30 bg-[#0a192f] px-1 py-2.5 text-center text-sm font-bold uppercase tracking-wide text-white">Akcie</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={8} className="py-12 text-center text-muted-foreground">
                      Načítavam objednávky...
                    </td>
                  </tr>
                ) : filteredOrders.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-12 text-center text-muted-foreground">
                      Žiadne objednávky
                    </td>
                  </tr>
                ) : (
                  filteredOrders.map((order) => {
                    const active = activeRowId === order.id;
                    const picked = active ? 'bg-[#0b2430] shadow-[inset_0_0_18px_rgba(0,242,255,0.16)]' : '';
                    const flexCell = `overflow-hidden border-r border-slate-800/60 px-2 py-1 align-middle ${picked}`;
                    const pinBg = active ? 'bg-[#0b2430] shadow-[inset_0_0_18px_rgba(0,242,255,0.16)]' : 'bg-[#070d16]';
                    const actionCell = 'inline-flex h-full min-h-8 flex-1 basis-0 items-center justify-center rounded-none border border-current shadow-[0_0_12px_color-mix(in_srgb,currentColor_32%,transparent)] transition-colors duration-200 hover:shadow-[0_0_14px_color-mix(in_srgb,currentColor_45%,transparent)]';
                    const fileReady = Boolean(preparedClientFiles[order.id]);
                    const sendLocked = returnedCredit(order) || !fileReady || (order.status !== 'pending' && order.status !== 'processing');
                    const vehicleYear = Number(order.year);
                    const vehicle = vehiclePowerLine([order.car_brand, order.car_model, order.ecu_type, vehicleYear > 0 ? String(vehicleYear) : '']);
                    const amount = getDisplayAmount(order);
                    const creditValue = Number.isFinite(amount) ? amount : 0;
                    const priceLabel = `${Number.isInteger(creditValue) ? String(creditValue) : creditValue.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')}KR`;
                    const documents: { number: string; href: string; title: string }[] = [];
                    if (order.invoice_number) {
                      documents.push({ number: order.invoice_number, href: order.invoice_url || '', title: order.invoice_url ? 'Stiahnuť uloženú faktúru' : 'Faktúra nie je uložená' });
                    }
                    if (order.credit_note_number) {
                      documents.push({ number: order.credit_note_number, href: order.credit_note_pdf || '#', title: 'Stiahnuť dobropis' });
                    }
                    return (
                    <tr
                      key={order.id}
                      onClick={() => setActiveRowId(order.id)}
                      className="cursor-pointer border-b border-slate-800/60"
                    >
                      <td className={`overflow-hidden border-r border-slate-800/60 px-2 py-1 align-middle ${picked}`}>
                        <div className="flex flex-col items-start gap-0.5 overflow-visible">
                          {(!order.invoice_number || order.credit_order_number) && (
                            <span className="block whitespace-nowrap font-mono text-lg font-bold leading-none text-cyan-300">
                              {order.order_number || order.id.slice(0, 6).toUpperCase()}
                            </span>
                          )}
                          {order.credit_document_label ? (
                            <span
                              className="block whitespace-nowrap text-[11px] leading-tight text-slate-300"
                              title={`${isManualCreditDocumentLabel(order.credit_document_label) ? order.credit_document_label : `Doklad ${order.credit_document_label}`}${order.credit_spend_cancelled ? ' · stornované' : ''}`}
                            >
                              {isManualCreditDocumentLabel(order.credit_document_label)
                                ? 'Manuálny Kredit'
                                : order.credit_spend_cancelled
                                  ? 'Doklad - Stornované'
                                  : `Doklad ${order.credit_document_label}`}
                            </span>
                          ) : null}
                          {documents.map((doc) => (
                            <button
                              key={doc.number}
                              type="button"
                              onClick={(event) => {
                                event.stopPropagation();
                                if (doc.title === 'Stiahnuť dobropis') void openCreditNote(order);
                                else void openInvoice(order);
                              }}
                              className={`block whitespace-nowrap text-left font-mono font-bold leading-tight ${doc.title === 'Stiahnuť dobropis' ? 'text-xs text-red-500 hover:text-red-400' : 'text-base text-green-400 hover:text-green-300'}`}
                              title={doc.title}
                            >
                              {doc.number}
                            </button>
                          ))}
                          {order.status === 'cancelled' && order.invoice_number && !order.credit_note_number && (
                            <button
                              type="button"
                              disabled={issuingCreditId === order.id}
                              onClick={(event) => {
                                event.stopPropagation();
                                void generateMissingCreditNote(order);
                              }}
                              className="font-mono text-xs font-bold leading-tight text-red-400 underline hover:text-red-300 disabled:opacity-60"
                            >
                              {issuingCreditId === order.id ? 'DOB…' : '+ DOB'}
                            </button>
                          )}
                        </div>
                      </td>
                      <td className={flexCell}>
                        <p className="truncate text-base font-bold leading-none text-cyan-400" title={vehicle || '—'}>{vehicle || '—'}</p>
                      </td>
                      <td className={`overflow-hidden border-r border-slate-800/60 px-1 py-1 text-center align-middle ${picked}`}>
                        {order.checksum_crc?.trim() ? (
                          <span
                            className="flex h-6 w-full min-w-0 items-center justify-center truncate rounded border border-primary/60 bg-[#0a192f] px-1.5 text-base font-bold leading-none text-cyan-400"
                            title={order.checksum_crc.trim()}
                          >
                            {order.checksum_crc.trim()}
                          </span>
                        ) : (
                          <span className="flex h-6 w-full min-w-0 items-center justify-center rounded border border-slate-600 bg-[#0a192f] px-1.5 text-base font-bold leading-none text-slate-500">
                            —
                          </span>
                        )}
                      </td>
                      <td className={`${flexCell} whitespace-nowrap`}>
                        <p className="whitespace-nowrap text-base font-medium leading-none text-white" title={formatLocalDateTime(order.created_at)}>
                          {formatLocalDateTime(order.created_at)}
                        </p>
                      </td>
                      <td className={flexCell}>
                        <p className="truncate whitespace-nowrap text-lg font-bold leading-none text-cyan-400" title={order.customer_name}>{order.customer_name}</p>
                      </td>
                      <td className={`overflow-hidden whitespace-nowrap border-r border-slate-800/60 px-1 py-1 text-center align-middle ${pinBg}`}>
                        <p className={`whitespace-nowrap text-base font-bold leading-none tabular-nums ${
                          order.status === 'cancelled' 
                            ? 'text-red-500' 
                            : 'text-primary'
                        }`}>
                          {priceLabel}
                        </p>
                      </td>
                      <td className={`border-r border-slate-800/60 p-0 text-center align-middle ${pinBg}`}>
                        {returnedCredit(order) ? (
                          <span
                            className={`flex h-full min-h-8 w-full items-center justify-center whitespace-nowrap px-1 text-center text-lg font-bold leading-none ${STATUS_CELL_CLASS.cancelled}`}
                            title={CLOSED_ORDER_MESSAGE}
                          >
                            Zrušené
                          </span>
                        ) : (
                          <span
                            className={`flex h-full min-h-8 w-full items-center justify-center whitespace-nowrap px-1 text-center text-lg font-bold leading-none ${STATUS_CELL_CLASS[order.status] || STATUS_CELL_CLASS.pending}`}
                          >
                            {STATUS_LABEL[order.status] || order.status}
                          </span>
                        )}
                      </td>
                      <td className={`h-8 p-0 align-middle ${active ? picked : 'bg-[#070d16]'}`}>
                        <div className="flex h-full w-full flex-nowrap items-stretch gap-0 p-0">
                          {returnedCredit(order) ? (
                            <button
                              type="button"
                              disabled
                              className={`${actionCell} cursor-not-allowed bg-slate-800/40 text-slate-500 opacity-60`}
                              title={CLOSED_ORDER_MESSAGE}
                            >
                              <Download className="h-5 w-5" />
                            </button>
                          ) : order.file_url ? (
                            <button
                              onClick={() => void handleClientFileDownload(order)}
                              disabled={clientDownloadProgress[order.id] !== undefined}
                              aria-valuemin={0}
                              aria-valuemax={100}
                              aria-valuenow={clientDownloadProgress[order.id]}
                              className={`${actionCell} relative overflow-hidden ${
                                clientDownloadProgress[order.id] !== undefined
                                  ? 'cursor-wait bg-slate-800/40 text-yellow-300'
                                  : 'bg-yellow-400/10 text-yellow-400 hover:bg-yellow-400/20'
                              }`}
                              title={
                                clientDownloadProgress[order.id] !== undefined
                                  ? `Sťahujem ${clientDownloadProgress[order.id]} %`
                                  : order.client_file_name ? `Stiahnuť ${order.client_file_name}` : 'Stiahnuť súbor zákazníka'
                              }
                            >
                              {clientDownloadProgress[order.id] !== undefined && (
                                <span
                                  className="absolute inset-y-0 left-0 bg-yellow-400/30 transition-[width] duration-150"
                                  style={{ width: `${clientDownloadProgress[order.id]}%` }}
                                />
                              )}
                              <span className="relative text-xs font-bold tabular-nums">
                                {clientDownloadProgress[order.id] !== undefined
                                  ? `${clientDownloadProgress[order.id]}%`
                                  : <Download className="h-5 w-5" />}
                              </span>
                            </button>
                          ) : (
                            <span className={`${actionCell} cursor-not-allowed bg-slate-800/40 text-slate-500`} title="Súbor nie je k dispozícii">
                              <Download className="h-5 w-5" />
                            </span>
                          )}
                          {order.status === 'completed' && !returnedCredit(order) ? (
                            <span className={`${actionCell} bg-emerald-400/10 text-emerald-400`} title="Hotový súbor je nahraný">
                              <CheckCircle className="h-5 w-5" />
                            </span>
                          ) : (
                            <button
                              onClick={() => triggerUpload(order.id)}
                              disabled={uploadingId === order.id || sendLocked}
                              aria-valuemin={0}
                              aria-valuemax={100}
                              aria-valuenow={uploadingId === order.id ? uploadProgress ?? 0 : undefined}
                              className={`${actionCell} relative overflow-hidden ${
                                uploadingId === order.id
                                  ? 'cursor-wait bg-slate-800/40 text-emerald-300'
                                  : sendLocked
                                    ? 'cursor-not-allowed bg-slate-800/40 text-slate-500 opacity-60'
                                    : 'bg-emerald-400/10 text-emerald-400 hover:bg-emerald-400/20'
                              }`}
                              title={
                                uploadingId === order.id
                                  ? `Odosielam ${uploadProgress ?? 0} %`
                                  : returnedCredit(order)
                                    ? CLOSED_ORDER_MESSAGE
                                    : !fileReady
                                    ? 'Najprv stiahni súbor zákazníka'
                                    : 'Nahrať hotový súbor'
                              }
                            >
                              {uploadingId === order.id && (
                                <span
                                  className="absolute inset-y-0 left-0 bg-emerald-400/30 transition-[width] duration-150"
                                  style={{ width: `${uploadProgress ?? 0}%` }}
                                />
                              )}
                              <span className="relative text-xs font-bold tabular-nums">
                                {uploadingId === order.id ? `${uploadProgress ?? 0}%` : <Upload className="h-5 w-5" />}
                              </span>
                            </button>
                          )}
                          <button
                            onClick={() => setDetailOrder(order)}
                            className={`${actionCell} bg-cyan-400/10 text-cyan-400 hover:bg-cyan-400/20`}
                            title="Zobraziť detail objednávky"
                          >
                            <FileText className="h-5 w-5" />
                          </button>
                          <button
                            type="button"
                            disabled={returnedCredit(order)}
                            onClick={(event) => {
                              event.stopPropagation();
                              if (returnedCredit(order)) return;
                              setCancelConfirmOrder(order);
                            }}
                            className={`${actionCell} ${returnedCredit(order) ? 'cursor-not-allowed bg-slate-800/40 text-slate-500 opacity-60' : 'bg-red-500/10 text-red-400 hover:bg-red-500/20'}`}
                            title={returnedCredit(order) ? CLOSED_ORDER_MESSAGE : 'Zrušiť objednávku'}
                          >
                            <RotateCcw className="h-5 w-5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
        </>
        </div>

        {accountingOpen && (
          <div className="admin-accounting-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
            <div className="admin-accounting-dialog w-full max-w-lg rounded-xl border border-[rgba(0,242,255,0.4)] bg-[#070b10] p-5 shadow-[0_0_28px_rgba(0,242,255,0.16)]">
              <div className="mb-4 flex items-center justify-between gap-3">
                <h2 className="flex items-center gap-2 text-xl font-bold text-foreground">
                  <FileText className="h-6 w-6 text-primary" />
                  Účtovníctvo / Export
                </h2>
                <button
                  type="button"
                  onClick={closeAccounting}
                  className="shrink-0 rounded-none border border-red-400 bg-red-500/20 p-2 text-red-300 shadow-[0_0_16px_rgba(248,113,113,0.65),inset_0_0_12px_rgba(248,113,113,0.35)] transition-all duration-200 hover:border-red-200 hover:bg-red-500/35 hover:text-red-200 hover:shadow-[0_0_24px_rgba(254,202,202,0.95),inset_0_0_14px_rgba(248,113,113,0.5)]"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {([
                  ['from', 'Dátum od', exportFrom, 'left-0'],
                  ['to', 'Dátum do', exportTo, 'right-0'],
                ] as const).map(([key, label, value, align]) => (
                  <div key={key} className="relative" data-accounting-date>
                    <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</span>
                    <button
                      type="button"
                      onClick={() => setExportCalendar((current) => (current === key ? null : key))}
                      className="flex h-[42px] w-full items-center justify-between rounded-lg border border-primary/60 bg-transparent px-3 text-base text-foreground shadow-[0_0_14px_rgba(0,242,255,0.28)] focus:border-primary focus:outline-none"
                    >
                      <span>{value ? `${value.slice(8, 10)}. ${value.slice(5, 7)}. ${value.slice(0, 4)}` : 'Vyberte dátum'}</span>
                      <CalendarDays className="h-4 w-4 text-[#00eaff]" />
                    </button>
                    {exportCalendar === key && (
                      <div className={`absolute top-[calc(100%+6px)] z-30 ${align}`}>
                        <DayPicker
                          mode="single"
                          locale={sk}
                          weekStartsOn={1}
                          selected={value ? new Date(Number(value.slice(0, 4)), Number(value.slice(5, 7)) - 1, Number(value.slice(8, 10))) : undefined}
                          onSelect={(day) => {
                            if (!day) return;
                            const next = isoDate(day);
                            if (key === 'from') setExportFrom(next);
                            else setExportTo(next);
                            setExportPreset(null);
                            setExportCalendar(null);
                          }}
                          className="accounting-calendar rounded-lg border border-primary/40 bg-[#070b10] text-white shadow-[0_0_24px_rgba(0,242,255,0.18)]"
                          classNames={{
                            months: 'flex flex-col',
                            month: 'space-y-3',
                            caption: 'relative flex items-center justify-center pt-1',
                            caption_label: 'accounting-caption text-sm font-semibold',
                            nav: 'flex items-center',
                            nav_button: 'accounting-nav inline-flex h-8 w-8 items-center justify-center rounded-md border bg-transparent',
                            nav_button_previous: 'absolute left-1',
                            nav_button_next: 'absolute right-1',
                            table: 'w-full border-collapse',
                            head_row: 'flex',
                            head_cell: 'accounting-head w-9 text-[0.8rem] font-medium',
                            row: 'mt-1 flex w-full',
                            cell: 'relative h-9 w-9 p-0 text-center text-sm',
                            day: 'accounting-day inline-flex h-9 w-9 items-center justify-center rounded-md text-sm',
                            day_selected: 'accounting-day-selected',
                            day_today: 'accounting-day-today',
                            day_outside: 'accounting-day-outside',
                            day_disabled: 'accounting-day-disabled',
                            day_hidden: 'invisible',
                          }}
                          components={{
                            IconLeft: () => <ChevronLeft className="h-4 w-4" />,
                            IconRight: () => <ChevronRight className="h-4 w-4" />,
                          }}
                        />
                      </div>
                    )}
                  </div>
                ))}
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {([
                  ['month', 'Tento mesiac'],
                  ['last', 'Minulý mesiac'],
                  ['year', 'Celý rok'],
                ] as const).map(([preset, label]) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => applyExportPreset(preset)}
                    className={`inline-flex h-10 items-center rounded-lg border px-3 text-sm font-semibold transition-colors ${
                      exportPreset === preset
                        ? 'border-primary bg-primary/20 text-primary shadow-[0_0_16px_rgba(0,242,255,0.35)]'
                        : 'border-primary/40 bg-black text-foreground hover:border-primary hover:text-primary'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <p className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-semibold tracking-wide text-muted-foreground">
                <span>Faktúry: <span className="text-foreground">{exportCounts ? exportCounts.invoices : '…'}</span></span>
                <span>Dobropisy: <span className="text-foreground">{exportCounts ? exportCounts.credits : '…'}</span></span>
                <span>Spolu: <span className="text-primary">{exportCounts ? `${exportCounts.total} PDF` : '…'}</span></span>
              </p>
              <div className="admin-accounting-actions mt-3 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => void downloadAccountingZip()}
                  disabled={invoiceDownloadBusy || stripePdfBusy || !exportCounts || exportCounts.total === 0}
                  className={`inline-flex h-12 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-green-400 bg-green-500/20 px-3 text-base font-bold tracking-wide text-green-400 shadow-[0_0_18px_rgba(74,222,128,0.45)] transition-all duration-200 hover:border-green-300 hover:bg-green-500/30 hover:shadow-[0_0_26px_rgba(74,222,128,0.72)] disabled:opacity-60 ${invoiceDownloadBusy ? 'cursor-wait' : 'disabled:cursor-not-allowed'}`}
                >
                  {invoiceDownloadBusy
                    ? <Loader2 className="h-5 w-5 shrink-0 animate-spin" />
                    : <Download className="h-5 w-5 shrink-0" />}
                  {invoiceDownloadBusy ? 'Pripravujem...' : 'Stiahnuť faktúry'}
                </button>
                <button
                  type="button"
                  onClick={() => void downloadStripePdf()}
                  disabled={stripePdfBusy || invoiceDownloadBusy || !exportFrom || !exportTo || exportFrom > exportTo}
                  className={`inline-flex h-12 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-[#eab308] bg-[rgba(234,179,8,0.14)] px-3 text-sm font-bold text-[#fde047] shadow-[0_0_16px_rgba(234,179,8,0.32)] transition-all duration-200 hover:border-[#facc15] hover:bg-[rgba(234,179,8,0.24)] disabled:opacity-60 ${stripePdfBusy ? 'cursor-wait' : 'disabled:cursor-not-allowed'}`}
                >
                  {stripePdfBusy
                    ? <Loader2 className="h-5 w-5 shrink-0 animate-spin" />
                    : <FileText className="h-5 w-5 shrink-0" />}
                  {stripePdfBusy ? 'Príprava PDF' : 'Stripe PDF'}
                </button>
                <button
                  type="button"
                  onClick={closeAccounting}
                  className="inline-flex h-12 shrink-0 items-center justify-center whitespace-nowrap rounded-lg border border-primary bg-primary/20 px-3 text-sm font-semibold text-primary shadow-[0_0_18px_rgba(0,242,255,0.45)] transition-all duration-200 hover:border-[#00f2ff] hover:bg-primary/30 hover:shadow-[0_0_26px_rgba(0,242,255,0.72)]"
                >
                  Zavrieť
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Order Detail Modal */}
        {detailOrder && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
            <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-primary/40 bg-[#070d16] shadow-[0_0_30px_rgba(0,242,255,0.22)]">
              <div className="flex min-h-0 flex-1 flex-col p-2">
                <div className="mb-1.5 flex shrink-0 items-center justify-between">
                  <h2 className="flex items-center gap-2 text-xl font-bold text-foreground">
                    <FileText className="w-6 h-6 text-primary" />
                    Detail objednávky
                  </h2>
                  <button
                    type="button"
                    onClick={closeOrderDetail}
                    className="shrink-0 rounded-none border border-red-400/70 bg-red-500/10 p-2 text-red-400 shadow-[0_0_12px_rgba(248,113,113,0.32)] transition-colors duration-200 hover:bg-red-500/16 hover:text-red-400 hover:shadow-[0_0_16px_rgba(248,113,113,0.42)]"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
                <div className="grid min-w-0 grid-cols-1 items-start gap-1 lg:grid-cols-2">
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <section className="min-w-0 rounded-lg border border-primary/35 bg-[#0a192f] p-2 shadow-[inset_0_0_18px_rgba(0,242,255,0.08)]">
                      <h3 className="mb-1 border-b border-primary/30 pb-1 text-sm font-semibold text-primary">
                        Základné informácie
                      </h3>
                      <div className="grid grid-cols-2 gap-x-3 gap-y-1">
                        <div>
                          <p className="text-sm text-muted-foreground">ID objednávky</p>
                          <p className="break-all font-mono font-semibold text-primary">{detailOrder.order_number || detailOrder.id.slice(0, 8).toUpperCase()}</p>
                          {detailOrder.credit_document_label ? (
                            <p className="text-xs text-slate-300">
                              {isManualCreditDocumentLabel(detailOrder.credit_document_label) ? 'Manuálny Kredit' : `Doklad ${detailOrder.credit_document_label}`}
                              {detailOrder.credit_spend_cancelled ? ' · stornované' : ''}
                            </p>
                          ) : null}
                          {detailOrder.external_ref && detailOrder.external_ref !== detailOrder.order_number ? (
                            <p className="font-mono text-xs text-slate-400">{detailOrder.external_ref}</p>
                          ) : null}
                        </div>
                        <div>
                          <p className="text-sm text-muted-foreground">Dátum vytvorenia</p>
                          <p className="break-words text-foreground">{formatLocalDateTime(detailOrder.created_at)}</p>
                        </div>
                        <div>
                          <p className="text-sm text-muted-foreground">Stav</p>
                          <span className={`inline-flex items-center rounded-full px-3 py-1.5 text-sm font-semibold ${getStatusClass(returnedCredit(detailOrder) ? 'cancelled' : detailOrder.status)}`}>
                            {returnedCredit(detailOrder) ? 'Zrušené' : detailOrder.status === 'pending' ? 'Čakajúce' : detailOrder.status === 'processing' ? 'V Procese' : detailOrder.status === 'completed' ? 'Dokončené' : detailOrder.status === 'cancelled' ? 'Zrušené' : detailOrder.status === 'paid' ? 'Zaplatené' : detailOrder.status}
                          </span>
                        </div>
                        <div>
                          <p className="text-sm text-muted-foreground">Celková cena</p>
                          <p className={`whitespace-nowrap text-xl font-bold tabular-nums ${
                            returnedCredit(detailOrder) || detailOrder.status === 'cancelled'
                              ? 'text-red-500'
                              : 'text-primary'
                          }`}>
                            {formatCreditUnits(getDisplayAmount(detailOrder), language)}
                          </p>
                        </div>
                      </div>
                    </section>

                    <section className="min-w-0 rounded-lg border border-primary/35 bg-[#0a192f] p-2 shadow-[inset_0_0_18px_rgba(0,242,255,0.08)]">
                      <h3 className="mb-1 border-b border-primary/30 pb-1 text-sm font-semibold text-primary">
                        Služby
                      </h3>
                      <p className="break-words text-foreground">{getServiceNames(detailOrder.service_type) || '—'}</p>
                    </section>

                    <section className="min-w-0 rounded-lg border border-primary/35 bg-[#0a192f] p-2 shadow-[inset_0_0_18px_rgba(0,242,255,0.08)]">
                      <h3 className="mb-1 border-b border-primary/30 pb-1 text-sm font-semibold text-primary">
                        Inštrukcie pre klienta
                      </h3>
                      <textarea
                        rows={3}
                        value={getEditableValue(detailOrder, 'client_instruction')}
                        onChange={(event) => handleFieldChange(detailOrder.id, 'client_instruction', event.target.value)}
                        className="h-[4.5rem] w-full resize-none overflow-y-auto rounded border border-primary/60 bg-[#070d16] px-3 py-2 text-sm leading-5 text-foreground shadow-[0_0_12px_rgba(0,242,255,0.18)] focus:border-primary focus:outline-none focus:shadow-[0_0_16px_rgba(0,242,255,0.35)]"
                      />
                    </section>
                  </div>

                  <div className="flex min-w-0 flex-col gap-0.5">
                    <section className="min-w-0 rounded-lg border border-primary/35 bg-[#0a192f] p-2 shadow-[inset_0_0_18px_rgba(0,242,255,0.08)]">
                      <h3 className="mb-1 border-b border-primary/30 pb-1 text-sm font-semibold text-primary">
                        Zákazník
                      </h3>
                      <div className="grid min-w-0 grid-cols-1 gap-y-1">
                        <div className="min-w-0">
                          <p className="text-sm text-muted-foreground">Meno</p>
                          <p className="break-words font-medium text-foreground">{detailOrder.customer_name}</p>
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm text-muted-foreground">E-mail</p>
                          <p className="break-all text-foreground">{detailOrder.customer_email}</p>
                        </div>
                      </div>
                    </section>

                    <section className="min-w-0 rounded-lg border border-primary/35 bg-[#0a192f] p-2 shadow-[inset_0_0_18px_rgba(0,242,255,0.08)]">
                      <h3 className="mb-1 border-b border-primary/30 pb-1 text-sm font-semibold text-primary">
                        Poznámka zákazníka
                      </h3>
                      <p className="break-words whitespace-pre-wrap text-foreground">{detailOrder.customer_note || '—'}</p>
                    </section>

                    <section className="min-w-0 rounded-lg border border-primary/35 bg-[#0a192f] p-2 shadow-[inset_0_0_18px_rgba(0,242,255,0.08)]">
                      <h3 className="mb-1 border-b border-primary/30 pb-1 text-sm font-semibold text-primary">
                        CRC
                      </h3>
                      <input
                        ref={crcInputRef}
                        type="text"
                        value={getEditableValue(detailOrder, 'checksum_crc')}
                        onChange={(e) => handleFieldChange(detailOrder.id, 'checksum_crc', e.target.value)}
                        placeholder="CRC..."
                        style={{ width: crcInputWidth }}
                        className="h-9 min-w-[4.75rem] max-w-full rounded border border-primary/60 bg-[#070d16] px-3 py-2 font-mono text-xl leading-none text-cyan-400 shadow-[0_0_12px_rgba(0,242,255,0.18)] placeholder:text-primary/40 focus:border-primary focus:outline-none focus:shadow-[0_0_16px_rgba(0,242,255,0.35)]"
                      />
                    </section>
                  </div>
                </div>

                <section className="mt-1 min-w-0 rounded-lg border border-primary/35 bg-[#0a192f] p-2 shadow-[inset_0_0_18px_rgba(0,242,255,0.08)]">
                  <h3 className="mb-1 border-b border-primary/30 pb-1 text-sm font-semibold text-primary">
                    Právne súhlasy klienta
                  </h3>
                  <div className="space-y-1 text-sm">
                    <p className="break-words text-foreground">
                      <span className="text-muted-foreground">Obchodné podmienky: </span>
                      {detailOrder.legal_consent_at
                        ? `Potvrdené · ${formatLocalDateTime(detailOrder.legal_consent_at)}`
                        : detailOrder.legal_consent_known && detailOrder.legal_consent
                          ? 'Potvrdené'
                          : 'Nezaznamenané'}
                    </p>
                    <p className="break-words text-foreground">
                      <span className="text-muted-foreground">Vyhlásenie pre emisné/off-road úpravy: </span>
                      {detailOrder.emission_offroad_consent_at
                        ? `Potvrdené · ${formatLocalDateTime(detailOrder.emission_offroad_consent_at)}`
                        : detailOrder.emission_offroad_consent
                          ? 'Potvrdené'
                          : 'Nezaznamenané'}
                    </p>
                    <div>
                      <p className="text-muted-foreground">Znenie súhlasu</p>
                      <p className="max-h-14 overflow-y-auto break-words whitespace-pre-wrap text-foreground">
                        {detailOrder.consent_summary?.trim() || 'Nezaznamenané'}
                      </p>
                    </div>
                  </div>
                </section>

                {/* Interná poznámka */}
                {detailOrder.internal_note && (
                  <section className="mt-1 min-w-0 rounded-lg border border-primary/35 bg-[#0a192f] p-2 shadow-[inset_0_0_18px_rgba(0,242,255,0.08)]">
                    <h3 className="mb-1 border-b border-primary/30 pb-1 text-sm font-semibold text-primary">
                      Interná poznámka
                    </h3>
                    <p className="break-words whitespace-pre-wrap text-foreground">{detailOrder.internal_note}</p>
                  </section>
                )}

                {/* Activity Log */}
                {activityLogs.length > 0 && (
                  <section className="mt-1 min-w-0 rounded-lg border border-primary/35 bg-[#0a192f] p-2 shadow-[inset_0_0_18px_rgba(0,242,255,0.08)]">
                    <h3 className="mb-1 border-b border-primary/30 pb-1 text-sm font-semibold text-primary">
                      Časová os aktivít
                    </h3>
                    <div className="space-y-1.5">
                      {activityLogs.map((log, index) => {
                        const actionLabels: Record<string, string> = {
                          'INVOICE_GENERATED': 'Faktúra vystavená',
                          'CN_GENERATED': 'Dobropis vystavený',
                          'STATUS_CHANGED': 'Zmena statusu',
                          'FILE_UPLOADED': 'Súbor nahraný',
                        };
                        
                        const actionColors: Record<string, string> = {
                          'INVOICE_GENERATED': 'text-green-400',
                          'CN_GENERATED': 'text-red-400',
                          'STATUS_CHANGED': 'text-blue-400',
                          'FILE_UPLOADED': 'text-yellow-400',
                        };
                        
                        return (
                          <div key={log.id} className="flex items-start gap-3 pb-3 border-b border-primary/10 last:border-0">
                            <div className="flex-shrink-0 w-2 h-2 rounded-full bg-primary mt-2" />
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                                <span className={`break-words font-medium ${actionColors[log.action] || 'text-foreground'}`}>
                                  {actionLabels[log.action] || log.action}
                                </span>
                                <span className="shrink-0 text-xs text-muted-foreground">
                                  {formatLocalDateTime(log.created_at)}
                                </span>
                              </div>
                              {log.details && Object.keys(log.details).length > 0 && (
                                <div className="mt-1 break-words text-sm text-muted-foreground">
                                  {log.action === 'INVOICE_GENERATED' && log.details.invoice_number && (
                                    <span>Faktúra: {log.details.invoice_number}</span>
                                  )}
                                  {log.action === 'CN_GENERATED' && log.details.credit_note_number && (
                                    <span>Dobropis: {log.details.credit_note_number}</span>
                                  )}
                                  {log.action === 'STATUS_CHANGED' && (
                                    <span>{log.details.from} → {log.details.to}</span>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                )}

                </div>
                <div className="mt-1.5 flex shrink-0 items-center justify-end gap-3 border-t border-primary/30 pt-1.5">
                  <button
                    type="button"
                    onClick={closeOrderDetail}
                    disabled={savingId === detailOrder.id}
                    className="rounded-none border border-primary/80 bg-primary/10 px-4 py-2 text-primary shadow-[0_0_14px_rgba(0,242,255,0.32)] transition-colors hover:border-primary hover:bg-primary/16 hover:shadow-[0_0_16px_rgba(0,242,255,0.42)] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Zrušiť
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSaveFields(detailOrder.id, true)}
                    disabled={savingId === detailOrder.id}
                    className="flex items-center gap-2 rounded-none border border-emerald-400/80 bg-emerald-500/15 px-4 py-2 text-emerald-300 shadow-[0_0_14px_rgba(52,211,153,0.35)] transition-colors hover:border-emerald-300 hover:bg-emerald-500/25 hover:text-emerald-200 hover:shadow-[0_0_16px_rgba(52,211,153,0.5)] disabled:cursor-not-allowed disabled:opacity-50"
                    title="Uložiť"
                  >
                    <Save className={`w-4 h-4 ${savingId === detailOrder.id ? 'animate-pulse' : ''}`} />
                    Uložiť
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Internal Note Modal */}
        <InternalNoteModal
          isOpen={!!noteModalOrder}
          onClose={() => setNoteModalOrder(null)}
          orderId={noteModalOrder?.id || ''}
          orderNumber={noteModalOrder?.order_number || noteModalOrder?.id.slice(0, 8).toUpperCase() || ''}
          initialNote={noteModalOrder ? getEditableValue(noteModalOrder, 'internal_note') : ''}
          onSave={async (note) => {
            if (!noteModalOrder) return;
            handleFieldChange(noteModalOrder.id, 'internal_note', note);
            await handleSaveFields(noteModalOrder.id);
            setNoteModalOrder(null);
          }}
          isSaving={savingId === noteModalOrder?.id}
        />
      </div>

      <footer className="mt-8 w-full shrink-0 py-4 text-center text-xs text-gray-500">
        <p>{supplierFooterLine}</p>
      </footer>
      </div>

      <AlertDialog
        open={cancelConfirmOrder !== null}
        onOpenChange={(open) => {
          if (!open && !cancellingOrder) setCancelConfirmOrder(null);
        }}
      >
        <AlertDialogContent className="border border-red-500/80 bg-[#1a0b0b] shadow-[0_0_32px_rgba(239,68,68,0.45)] sm:max-w-[560px]">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-xl font-black tracking-wide text-red-400">UPOZORNENIE</AlertDialogTitle>
            <AlertDialogDescription className="text-base leading-6 text-white">
              Naozaj chcete zrušiť túto objednávku? Ak už bola zaplatená, kredity budú automaticky vrátené na účet klienta.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              disabled={cancellingOrder}
              className="rounded-none border-slate-400/70 bg-white/5 text-white shadow-[0_0_12px_rgba(148,163,184,0.28)] hover:bg-white/10 hover:text-white hover:shadow-[0_0_16px_rgba(148,163,184,0.36)]"
            >
              Nie
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={cancellingOrder}
              onClick={(event) => {
                event.preventDefault();
                void confirmCancelOrder();
              }}
              className="rounded-none border border-red-500/80 bg-red-500/10 text-red-400 shadow-[0_0_14px_rgba(239,68,68,0.32)] hover:border-red-400 hover:bg-red-500/16 hover:text-red-400 hover:shadow-[0_0_16px_rgba(239,68,68,0.42)]"
            >
              Áno, zrušiť
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

    </>
  );
};

export default ManagementPortal;
