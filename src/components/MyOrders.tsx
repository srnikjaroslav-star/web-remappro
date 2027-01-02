import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, FileText, Search } from 'lucide-react';
import { toast } from 'sonner';
import { useLanguage } from '@/i18n/LanguageContext';
import { vehiclePowerLine } from '@/lib/vehiclePower';
import type { TranslationKey } from '@/i18n/translations';
import { SERVICES } from '@/data/services';
import { loadServiceCatalog, lookupServiceName } from '@/lib/serviceCatalog';
import { fetchBlobWithProgress, lightFileRef, loadOrderFile, orderFileLocation, resultDownloadName } from '@/lib/ecuFile';
import { readCreditNoteMark, readInvoiceMark } from '@/lib/orderInvoice';
import { supabase } from '@/lib/supabase';
import { creditOrderLinkMap, loadCreditOrderLinks } from '@/lib/creditOrderLinks';
import { TelegramSupportDialog } from '@/components/TelegramSupportDialog';
import { TELEGRAM_SUPPORT_WEB, isTelegramSupportModalHidden, openTelegramSupport } from '@/lib/telegramSupport';
import { matchesYearFilter, portalCalendarYear, portalYearChoices, yearFilterForTimestamp, type YearFilter } from '@/lib/portalYear';

type ClientOrder = {
  id: string;
  order_number: string | null;
  credit_document_label?: string | null;
  credit_spend_cancelled?: boolean;
  external_ref?: string | null;
  created_at: string;
  car_brand: string | null;
  car_model: string | null;
  fuel_type: string | null;
  year: string | number | null;
  ecu_type: string | null;
  service_type: string | string[] | null;
  total_price: number | string | null;
  status: string;
  result_file_url: string | null;
  result_file_name?: string | null;
  spec_model?: string | null;
  spec_engine?: string | null;
  spec_crc?: string | null;
  invoice_number: string | null;
  invoice_url: string | null;
  credit_note_number: string | null;
  credit_note_url: string | null;
  customer_note: string | null;
  customer_email: string | null;
  client_instruction: string | null;
};

const formatOrderDateTime = (value: string) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const hour = String(date.getHours()).padStart(2, '0');
  const minute = String(date.getMinutes()).padStart(2, '0');
  return `${day}.${month}.${date.getFullYear()} ${hour}:${minute}`;
};

const STATUS_KEY: Record<string, TranslationKey> = {
  pending: 'statusPending',
  processing: 'statusProcessing',
  completed: 'statusDone',
  cancelled: 'statusCancelled',
  paid: 'statusPaid',
};

const STATUS_CLASS: Record<string, string> = {
  pending: 'text-yellow-400',
  processing: 'text-cyan-300',
  completed: 'text-green-400',
  cancelled: 'text-red-400',
  paid: 'text-cyan-300',
};

const STATUS_SEAM = 'shadow-[inset_0_2px_0_#070d16,inset_0_-2px_0_#070d16]';

const STATUS_BOX: Record<string, string> = {
  pending: `bg-yellow-500/20 ${STATUS_SEAM}`,
  processing: `bg-cyan-500/20 ${STATUS_SEAM}`,
  completed: `bg-green-500/20 ${STATUS_SEAM}`,
  cancelled: `bg-red-500/25 ${STATUS_SEAM}`,
  paid: `bg-cyan-400/20 ${STATUS_SEAM}`,
};

const STATUS_FILTERS = ['all', 'pending', 'processing', 'completed', 'cancelled'] as const;
type StatusFilter = (typeof STATUS_FILTERS)[number];

const FILTER_COLOR: Record<StatusFilter, string> = {
  all: '#67e8f9',
  pending: '#fcd34d',
  processing: '#7dd3fc',
  completed: '#6ee7b7',
  cancelled: '#fda4af',
};

const fold = (value: string) =>
  value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const orderLabel = (order: ClientOrder) => order.order_number || order.id.slice(0, 8).toUpperCase();

const isManualCreditDocumentLabel = (label: string) =>
  label === 'Bez dokladu (manuálny kredit)' || label.startsWith('RP-MAN-');

const matchesQuery = (order: ClientOrder, query: string) => {
  const needle = fold(query.trim().replace(/^#/, ''));
  if (!needle) return true;
  const brand = order.car_brand?.trim() ?? '';
  const model = order.car_model?.trim() ?? '';
  const haystack = fold([orderLabel(order), order.external_ref || '', order.credit_document_label || '', order.id, brand, model, `${brand} ${model}`].join(' '));
  return haystack.includes(needle);
};

const serviceLabel = (id: string) =>
  lookupServiceName(id) || SERVICES.find((service) => service.id === id)?.name || id;

const serviceNames = (value: ClientOrder['service_type']) => {
  if (!value) return '';
  if (Array.isArray(value)) return value.map(serviceLabel).filter(Boolean).join(', ');
  try {
    const parsed = JSON.parse(value);
    if (Array.isArray(parsed)) return parsed.map((id) => serviceLabel(String(id))).filter(Boolean).join(', ');
  } catch {
    return value;
  }
  return value;
};

type StoredClientOrder = ClientOrder & {
  user_id?: string | null;
  vehicle_brand?: string | null;
  vehicle_model?: string | null;
  vehicle_year?: string | number | null;
  engine?: string | null;
  ecu?: string | null;
  fuel?: string | null;
  services?: string[] | string | null;
  note?: string | null;
  external_ref?: string | null;
  credit_document_ref?: string | null;
  client_file_name?: string | null;
  client_file_path?: string | null;
  result_file_name?: string | null;
  result_file_path?: string | null;
};

const toClientOrder = (row: StoredClientOrder): ClientOrder => {
  const rawNote = String(row.note ?? '');
  const marked = readInvoiceMark(rawNote);
  const credit = readCreditNoteMark(rawNote);
  const note = marked.note;
  const lines = note.split('\n');
  const tagged = lines[0]?.startsWith('RP-') ? lines[0].trim() : '';
  const engine = String(row.engine ?? '').trim();
  const model = String(row.car_model || row.vehicle_model || '').trim();
  const services = row.service_type ?? row.services ?? null;
  return {
    id: row.id,
    order_number: row.order_number || tagged || null,
    created_at: row.created_at,
    car_brand: row.car_brand || row.vehicle_brand || null,
    car_model: engine && !model.includes(engine) ? [model, engine].filter(Boolean).join(' ') : model || null,
    fuel_type: row.fuel_type || row.fuel || null,
    year: row.year || row.vehicle_year || null,
    ecu_type: row.ecu_type || row.ecu || null,
    service_type: services,
    total_price: row.total_price ?? null,
    status: row.status || 'pending',
    result_file_url: lightFileRef(row.result_file_path, row.result_file_name)
      ?? lightFileRef(row.result_file_url, row.result_file_url ? 'file' : null),
    result_file_name: row.result_file_name ?? null,
    spec_model: model || null,
    spec_engine: engine || null,
    spec_crc: rawNote.match(/\[\[rp-crc\]\]([^\n]*)/)?.[1]?.trim() || null,
    invoice_number: row.invoice_number || marked.invoice_number || null,
    invoice_url: row.invoice_url || marked.invoice_url || null,
    credit_note_number: credit.credit_note_number,
    credit_note_url: credit.credit_note_url,
    customer_note: row.customer_note || (tagged ? lines.slice(1).join('\n').trim() : note.trim()) || null,
    customer_email: row.customer_email ?? null,
    client_instruction: typeof row.client_instruction === 'string' && row.client_instruction.trim() ? row.client_instruction : null,
  };
};

const engineLine = (note: string | null) => {
  const line = String(note ?? '').split('\n').map((part) => part.trim()).find(Boolean) ?? '';
  return line.startsWith('Motor:') ? line : '';
};

const telegramSegment = (value: unknown) => {
  const text = String(value ?? '').trim();
  return text && !/^_+$/.test(text) ? text : '';
};

const telegramYear = (value: ClientOrder['year']) => {
  const text = telegramSegment(value);
  if (!text || text === '0') return '';
  return text;
};

const telegramEngine = (order: ClientOrder) => {
  const stored = telegramSegment(order.spec_engine);
  if (stored) return stored;
  const line = engineLine(order.customer_note);
  return telegramSegment(line.replace(/^Motor:\s*/i, ''));
};

const telegramSupportUrl = (order: ClientOrder | null | undefined, language: 'sk' | 'en') => {
  if (!order) return TELEGRAM_SUPPORT_WEB;
  const vehicle = [order.car_brand, order.spec_model].map(telegramSegment).filter(Boolean).join(' ');
  const details = [vehicle, telegramEngine(order), telegramSegment(order.ecu_type), telegramYear(order.year), telegramSegment(order.spec_crc)].filter(Boolean);
  const label = orderLabel(order);
  const intro = language === 'en'
    ? `Hello, I have a question about order ${label}.`
    : `Ahoj, mám otázku k objednávke ${label}.`;
  const text = details.length
    ? `${intro} ${language === 'en' ? 'Vehicle/ECU' : 'Vozidlo/ECU'}: ${details.join('_')}.`
    : intro;
  return `${TELEGRAM_SUPPORT_WEB}?text=${encodeURIComponent(text)}`;
};

const matchesFocus = (order: ClientOrder, focus: string) => {
  const key = focus.trim().toLowerCase();
  if (!key) return false;
  const label = orderLabel(order).toLowerCase();
  const id = order.id.toLowerCase();
  return label === key || id === key || id.startsWith(key);
};

const LetterIcon = () => (
  <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="M3 7l9 6 9-6" />
  </svg>
);

const TelegramIcon = () => (
  <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor" aria-hidden="true">
    <path d="M21.5 4.4 2.9 11.6c-1.3.5-1.3 1.2-.2 1.6l4.8 1.5 1.8 5.5c.2.7.4.9.9.9.5 0 .8-.3 1.1-.6l2.6-2.5 5.1 3.8c.9.5 1.6.2 1.8-.9L22.9 5.8c.3-1.2-.5-1.8-1.4-1.4zM9.7 14.6l8.9-5.6c.4-.3.8 0 .5.3l-7.3 6.6-.3 3.2-1.8-4.5z" />
  </svg>
);

const ordersCache = new Map<string, ClientOrder[]>();

const MyOrders = ({ email, focusOrder = '' }: { email: string; focusOrder?: string }) => {
  const { language, t } = useLanguage();
  const cachedOrders = ordersCache.get(email);
  const [orders, setOrders] = useState<ClientOrder[]>(cachedOrders ?? []);
  const [loading, setLoading] = useState(cachedOrders === undefined);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState('');
  const currentYear = portalCalendarYear();
  const yearChoices = useMemo(() => portalYearChoices(currentYear), [currentYear]);
  const [yearFilter, setYearFilter] = useState<YearFilter>(currentYear);
  const [yearMenuOpen, setYearMenuOpen] = useState(false);
  const yearMenuRef = useRef<HTMLDivElement>(null);
  const yearMenuPanelRef = useRef<HTMLDivElement>(null);
  const yearFilterButtonRef = useRef<HTMLButtonElement>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [statusMenuOpen, setStatusMenuOpen] = useState(false);
  const [statusHighlight, setStatusHighlight] = useState<StatusFilter>('all');
  const statusMenuRef = useRef<HTMLDivElement>(null);
  const statusMenuPanelRef = useRef<HTMLDivElement>(null);
  const statusFilterButtonRef = useRef<HTMLButtonElement>(null);
  const statusMenuOpenRef = useRef(false);
  const statusHighlightRef = useRef<StatusFilter>('all');
  statusMenuOpenRef.current = statusMenuOpen;
  statusHighlightRef.current = statusHighlight;
  const moveStatusHighlight = (direction: 1 | -1) => {
    const base = statusMenuOpenRef.current ? statusHighlightRef.current : statusFilter;
    const index = Math.max(0, STATUS_FILTERS.indexOf(base));
    const next = STATUS_FILTERS[(index + direction + STATUS_FILTERS.length) % STATUS_FILTERS.length];
    statusHighlightRef.current = next;
    statusMenuOpenRef.current = true;
    setStatusHighlight(next);
    setStatusMenuOpen(true);
  };
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [instructionText, setInstructionText] = useState<string | null>(null);
  const [supportUrl, setSupportUrl] = useState<string | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<Record<string, number>>({});
  const busy = useRef(false);
  const focusedKey = useRef('');
  const rowRefs = useRef<Record<string, HTMLTableRowElement | null>>({});
  const downloadGen = useRef<Record<string, number>>({});
  const downloadLock = useRef(new Set<string>());
  const downloadResult = async (order: ClientOrder) => {
    if (downloadLock.current.has(order.id)) return;
    downloadLock.current.add(order.id);
    const generation = (downloadGen.current[order.id] ?? 0) + 1;
    downloadGen.current[order.id] = generation;
    const report = (percent: number) => {
      if (downloadGen.current[order.id] !== generation) return;
      setDownloadProgress((current) => ({ ...current, [order.id]: percent }));
    };
    setDownloadProgress((current) => ({ ...current, [order.id]: 0 }));
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 600000);
    try {
      const stored = await loadOrderFile(order.id, 'result', order.result_file_url);
      const located = stored ? orderFileLocation(stored) : null;
      const vehicle = [order.car_brand, order.car_model].map((part) => String(part ?? '').trim()).filter(Boolean).join(' ');
      const filename = resultDownloadName(vehicle, orderLabel(order));
      let href = located && 'href' in located ? located.href : '';
      if (!href && located && 'bucket' in located && located.bucket && located.path) {
        const signed = await supabase.storage.from(located.bucket).createSignedUrl(located.path, 180);
        href = signed.data?.signedUrl
          || supabase.storage.from(located.bucket).getPublicUrl(located.path).data.publicUrl;
      }
      if (!href) throw new Error('missing file');
      const blob = await fetchBlobWithProgress(href, report, controller.signal);
      const url = window.URL.createObjectURL(new Blob([blob], { type: 'application/octet-stream' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => window.URL.revokeObjectURL(url), 60000);
    } catch (error) {
      console.error('Result download error:', error);
      toast.error(t('fileDownloadFailed'));
    } finally {
      window.clearTimeout(timer);
      downloadLock.current.delete(order.id);
      if (downloadGen.current[order.id] === generation) {
        setDownloadProgress((current) => {
          const next = { ...current };
          delete next[order.id];
          return next;
        });
      }
    }
  };

  const visibleOrders = orders.filter((order) =>
    matchesYearFilter(order.created_at, yearFilter)
    && (statusFilter === 'all' || order.status === statusFilter)
    && matchesQuery(order, query),
  );

  useEffect(() => {
    let active = true;
    const load = async () => {
      if (busy.current) return;
      busy.current = true;
      try {
        const { data: { session } } = await supabase.auth.getSession();
        const user = session?.user;
        if (!active) return;
        if (!user) {
          setOrders([]);
          setFailed(false);
          setLoading(false);
          return;
        }
        const listBase = 'id, user_id, created_at, vehicle_brand, vehicle_model, vehicle_year, engine, ecu, fuel, services, total_price, status, note, client_instruction, external_ref, credit_document_ref';
        const [listed] = await Promise.all([
          supabase.from('orders').select(listBase).eq('user_id', user.id).order('created_at', { ascending: false }),
          loadServiceCatalog().catch(() => undefined),
        ]);
        if (!active) return;
        if (listed.error) {
          console.error('My orders load error:', listed.error);
          if (!ordersCache.has(email)) setOrders([]);
          setFailed(false);
          setLoading(false);
          return;
        }
        const links = creditOrderLinkMap(await loadCreditOrderLinks({ ownOnly: true }).catch(() => []));
        const own = ((listed.data ?? []) as StoredClientOrder[])
          .filter((order) => !order.user_id || order.user_id === user.id)
          .map((row) => {
            const order = toClientOrder({
              ...row,
              result_file_url: row.status === 'completed' ? 'stored' : null,
            });
            const storedNumber = String(row.external_ref || '').trim();
            const link = links.get(order.id);
            if (!link && !storedNumber) return order;
            return {
              ...order,
              external_ref: storedNumber || link?.externalRef || order.order_number,
              order_number: storedNumber || link?.displayNumber || order.order_number,
              credit_document_label: link?.documentLabel || String(row.credit_document_ref || '').trim() || null,
              credit_spend_cancelled: link?.cancelled ?? order.status === 'cancelled',
            };
          });
        ordersCache.set(email, own);
        setFailed(false);
        setOrders(own);
        setLoading(false);
      } finally {
        busy.current = false;
      }
    };
    if (!ordersCache.has(email)) setLoading(true);
    else {
      setOrders(ordersCache.get(email) ?? []);
      setLoading(false);
    }
    load();
    const timer = window.setInterval(load, 5000);
    const channel = supabase
      .channel(`my-orders-${email || 'session'}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, () => {
        load();
      })
      .subscribe();
    return () => {
      active = false;
      window.clearInterval(timer);
      supabase.removeChannel(channel);
    };
  }, [email]);

  useEffect(() => {
    const key = focusOrder.trim();
    if (!key || loading || focusedKey.current === key) return;
    const match = orders.find((order) => matchesFocus(order, key));
    if (!match) return;
    if (!matchesYearFilter(match.created_at, yearFilter)) {
      setYearFilter(yearFilterForTimestamp(match.created_at, yearChoices));
      return;
    }
    focusedKey.current = key;
    setStatusFilter('all');
    setQuery(orderLabel(match));
    setSelectedId(match.id);
    window.requestAnimationFrame(() => {
      rowRefs.current[match.id]?.scrollIntoView({ block: 'center' });
    });
  }, [focusOrder, orders, loading, yearChoices, yearFilter]);

  const statusMenuContains = (node: Node | null) =>
    Boolean(node && (statusMenuRef.current?.contains(node) || statusMenuPanelRef.current?.contains(node)));
  const yearMenuContains = (node: Node | null) =>
    Boolean(node && (yearMenuRef.current?.contains(node) || yearMenuPanelRef.current?.contains(node)));

  useLayoutEffect(() => {
    if (!yearMenuOpen) return;
    const place = () => {
      const button = yearFilterButtonRef.current;
      const menu = yearMenuPanelRef.current;
      if (!button || !menu) return;
      const rect = button.getBoundingClientRect();
      const width = Math.max(rect.width, 144);
      const height = menu.offsetHeight || 160;
      const gap = 4;
      let top = rect.bottom + gap;
      if (top + height > window.innerHeight - 8) {
        const above = rect.top - gap - height;
        top = above >= 8 ? above : Math.max(8, window.innerHeight - height - 8);
      }
      let left = rect.left;
      if (left + width > window.innerWidth - 8) left = Math.max(8, window.innerWidth - width - 8);
      menu.style.top = `${top}px`;
      menu.style.left = `${left}px`;
      menu.style.width = `${width}px`;
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [yearMenuOpen]);

  useEffect(() => {
    if (!yearMenuOpen) return;
    const close = (event: MouseEvent) => {
      const target = event.target;
      if (target instanceof Node && yearMenuContains(target)) return;
      setYearMenuOpen(false);
    };
    document.addEventListener('mousedown', close, true);
    return () => document.removeEventListener('mousedown', close, true);
  }, [yearMenuOpen]);

  useLayoutEffect(() => {
    if (!statusMenuOpen) return;
    const place = () => {
      const button = statusFilterButtonRef.current;
      const menu = statusMenuPanelRef.current;
      if (!button || !menu) return;
      const rect = button.getBoundingClientRect();
      const gap = 6;
      const height = menu.offsetHeight;
      const width = rect.width;
      let top = rect.bottom + gap;
      if (top + height > window.innerHeight - 8) {
        const above = rect.top - gap - height;
        top = above >= 8 ? above : Math.max(8, window.innerHeight - height - 8);
      }
      let left = rect.left;
      if (left + width > window.innerWidth - 8) left = Math.max(8, window.innerWidth - width - 8);
      menu.style.top = `${top}px`;
      menu.style.left = `${left}px`;
      menu.style.width = `${width}px`;
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [statusMenuOpen]);

  useEffect(() => {
    if (!statusMenuOpen) return;
    statusMenuPanelRef.current?.querySelector<HTMLElement>(`[data-status="${statusHighlight}"]`)?.focus({ preventScroll: true });
    const close = (event: MouseEvent) => {
      const target = event.target;
      if (target instanceof Node && statusMenuContains(target)) return;
      setStatusMenuOpen(false);
    };
    document.addEventListener('mousedown', close, true);
    return () => document.removeEventListener('mousedown', close, true);
  }, [statusMenuOpen, statusHighlight]);

  const focusedOrder = orders.find((order) => order.id === selectedId && matchesFocus(order, focusOrder)) || null;

  return (
    <div className="flex max-h-[calc(100vh-12.5625rem)] min-h-0 flex-col overflow-hidden rounded-xl border border-primary/25 bg-black/45 shadow-[0_0_30px_hsl(185_100%_50%/0.08)] backdrop-blur-xl">
      <div className="flex shrink-0 flex-col gap-3 border-b border-primary/30 bg-[#0a192f] px-4 py-3 sm:flex-row sm:items-center sm:justify-end">
        <label className="group relative block w-full min-w-0 max-w-[19.5rem] sm:w-[19.5rem] sm:max-w-[19.5rem] sm:basis-[19.5rem] sm:shrink-0">
          <span className="sr-only">{t('myOrdersSearch')}</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8fdfff]/65 transition-[color,filter] duration-200 group-focus-within:text-[#e7fbff] group-focus-within:drop-shadow-[0_0_6px_rgba(0,242,255,0.75)] group-[&:has(input:not(:placeholder-shown))]:text-[#e7fbff] group-[&:has(input:not(:placeholder-shown))]:drop-shadow-[0_0_6px_rgba(0,242,255,0.75)]" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('myOrdersSearch')}
            className="h-[42px] w-full rounded-md border border-primary/70 bg-transparent py-2 pl-9 pr-4 text-base leading-6 text-foreground shadow-[0_0_16px_rgba(0,242,255,0.28)] placeholder:text-muted-foreground transition-shadow hover:border-primary hover:shadow-[0_0_16px_rgba(0,242,255,0.45)] focus:border-primary focus:outline-none focus:shadow-[0_0_16px_rgba(0,242,255,0.45)]"
          />
        </label>
        <div
          ref={yearMenuRef}
          className={`relative w-36 shrink-0 ${yearMenuOpen ? 'z-40' : ''}`}
        >
          <button
            ref={yearFilterButtonRef}
            type="button"
            aria-haspopup="listbox"
            aria-expanded={yearMenuOpen}
            aria-label={yearFilter === 'all' ? t('myOrdersYearAll') : t('myOrdersYearOption', { year: yearFilter })}
            onClick={() => {
              setStatusMenuOpen(false);
              setYearMenuOpen((open) => !open);
            }}
            className="inline-flex h-[42px] w-full items-center justify-between rounded-lg border border-[#f5b731]/70 bg-transparent px-4 py-2 text-left text-base font-semibold text-[#ffe082] shadow-[0_0_16px_rgba(245,183,49,0.22)] transition-shadow hover:border-[#f5b731] hover:shadow-[0_0_18px_rgba(245,183,49,0.35)] focus:outline-none"
          >
            <span className="tabular-nums">{yearFilter === 'all' ? t('myOrdersYearAll') : t('myOrdersYearOption', { year: yearFilter })}</span>
            <svg
              viewBox="0 0 12 12"
              aria-hidden="true"
              className={`h-3 w-3 shrink-0 text-[#ffe082] transition-transform duration-200 ${yearMenuOpen ? 'rotate-180' : ''}`}
            >
              <path d="M2.2 4.2 L6 8.2 L9.8 4.2" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          {yearMenuOpen
            ? createPortal(
                <div
                  ref={yearMenuPanelRef}
                  role="listbox"
                  aria-label={t('myOrdersYear')}
                  className="fixed z-[60] rounded-xl border border-[#f5b731]/45 bg-[#071018] py-1.5 shadow-[0_12px_32px_rgba(0,0,0,0.55)]"
                >
                  {yearChoices.map((year) => (
                    <button
                      key={year}
                      type="button"
                      role="option"
                      aria-selected={yearFilter === year}
                      onClick={() => {
                        setYearFilter(year);
                        setYearMenuOpen(false);
                        yearFilterButtonRef.current?.focus();
                      }}
                      className={`block w-full px-4 py-2 text-left text-base font-semibold ${yearFilter === year ? 'bg-[#f5b731]/20 text-[#ffe082]' : 'text-[#ffe082]/80 hover:bg-[#ffe082]/12 hover:text-[#ffe082]'}`}
                    >
                      {t('myOrdersYearOption', { year })}
                    </button>
                  ))}
                  <button
                    type="button"
                    role="option"
                    aria-selected={yearFilter === 'all'}
                    onClick={() => {
                      setYearFilter('all');
                      setYearMenuOpen(false);
                      yearFilterButtonRef.current?.focus();
                    }}
                    className={`block w-full px-4 py-2 text-left text-base font-semibold ${yearFilter === 'all' ? 'bg-[#f5b731]/20 text-[#ffe082]' : 'text-[#ffe082]/80 hover:bg-[#ffe082]/12 hover:text-[#ffe082]'}`}
                  >
                    {t('myOrdersYearAll')}
                  </button>
                </div>,
                document.body,
              )
            : null}
        </div>
        <div
          ref={statusMenuRef}
          className={`relative w-44 shrink-0 ${statusMenuOpen ? 'z-40' : ''}`}
          onFocusOut={(event) => {
            const next = event.relatedTarget;
            if (next instanceof Node && statusMenuContains(next)) return;
            window.setTimeout(() => {
              const active = document.activeElement;
              if (active instanceof Node && statusMenuContains(active)) return;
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
            aria-label={t('myOrdersStatus')}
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
            data-status={statusFilter}
            className="my-orders-status-face inline-flex h-[42px] w-full items-center justify-start rounded-lg bg-[length:0.8rem] bg-[position:right_0.4rem_center] bg-no-repeat px-4 py-2 text-left text-base font-semibold transition-shadow focus:outline-none"
            style={{
              color: FILTER_COLOR[statusFilter],
              backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='${encodeURIComponent(FILTER_COLOR[statusFilter])}' stroke-width='2.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M6 9l6 6 6-6'/%3E%3C/svg%3E")`,
            }}
          >
            {statusFilter === 'all' ? t('myOrdersFilterAll') : t(STATUS_KEY[statusFilter])}
          </button>
          {statusMenuOpen
            ? createPortal(
                <div
                  ref={statusMenuPanelRef}
                  role="listbox"
                  aria-label={t('myOrdersStatus')}
                  className="my-orders-status-menu fixed z-[60] rounded-xl py-1.5"
                  onKeyDown={(event) => {
                    if (event.key === 'Tab') {
                      setStatusMenuOpen(false);
                      return;
                    }
                    if (event.key === 'Escape') {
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
                  {STATUS_FILTERS.map((filter) => (
                    <button
                      key={filter}
                      type="button"
                      role="option"
                      data-status={filter}
                      aria-selected={statusHighlight === filter}
                      onClick={() => {
                        setStatusFilter(filter);
                        setStatusMenuOpen(false);
                        statusFilterButtonRef.current?.focus();
                      }}
                      className="block w-full px-4 py-2 text-left text-base font-semibold"
                    >
                      {filter === 'all' ? t('myOrdersFilterAll') : t(STATUS_KEY[filter])}
                    </button>
                  ))}
                </div>,
                document.body,
              )
            : null}
        </div>
      </div>
      {focusedOrder?.status === 'completed' && focusedOrder.result_file_url ? (
        <div className="flex shrink-0 flex-col gap-3 border-b border-primary/30 bg-[#071820] px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="font-mono text-lg font-bold text-cyan-300">{orderLabel(focusedOrder)}</p>
          <button
            type="button"
            disabled={downloadProgress[focusedOrder.id] !== undefined}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={downloadProgress[focusedOrder.id]}
            onClick={() => void downloadResult(focusedOrder)}
            className={`relative inline-flex h-11 items-center justify-center gap-2 overflow-hidden rounded-md border border-primary bg-primary/20 px-4 text-sm font-bold uppercase tracking-wide text-primary shadow-[0_0_16px_rgba(0,242,255,0.35)] hover:bg-primary/30 ${downloadProgress[focusedOrder.id] !== undefined ? 'cursor-wait' : ''}`}
          >
            {downloadProgress[focusedOrder.id] !== undefined && (
              <span
                className="absolute inset-y-0 left-0 bg-primary/30 transition-[width] duration-150"
                style={{ width: `${downloadProgress[focusedOrder.id]}%` }}
              />
            )}
            <span className="relative inline-flex items-center gap-2 tabular-nums">
              {downloadProgress[focusedOrder.id] !== undefined ? `${downloadProgress[focusedOrder.id]}%` : (
                <>
                  <Download className="h-4 w-4" />
                  {t('downloadFile')}
                </>
              )}
            </span>
          </button>
        </div>
      ) : null}
      <div className="min-h-0 min-w-0 max-h-[calc(100vh-16.75rem)] flex-1 overflow-auto">
        <table className="w-full min-w-[93.5rem] table-fixed border-separate border-spacing-0 text-base">
          <colgroup>
            <col className="w-[10.1%]" />
            <col className="w-[9.7%]" />
            <col className="w-[27.2%]" />
            <col className="w-[21.3%]" />
            <col className="w-[6.2%]" />
            <col className="w-[14.5%]" />
            <col className="w-[11%]" />
          </colgroup>
          <thead>
            <tr className="border-b border-primary/30 bg-[#0a192f]">
              {[t('myOrdersDate'), t('myOrdersId'), t('myOrdersSpec'), t('myOrdersServices'), t('myOrdersPrice'), t('myOrdersStatus'), t('myOrdersFile')].map((label) => (
                <th key={label} className={`sticky top-0 z-20 h-[34px] border-r border-slate-500 bg-[#0a192f] px-2.5 py-0 align-middle text-sm font-bold uppercase tracking-wide text-white whitespace-nowrap ${label === t('myOrdersFile') ? 'text-center' : 'text-left'}`}>
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={7} className="py-12 text-center text-muted-foreground">{t('myOrdersLoading')}</td>
              </tr>
            ) : failed ? (
              <tr>
                <td colSpan={7} className="py-12 text-center text-red-400">{t('myOrdersError')}</td>
              </tr>
            ) : orders.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-12 text-center text-muted-foreground">{t('myOrdersEmpty')}</td>
              </tr>
            ) : visibleOrders.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-12 text-center text-muted-foreground">{t('myOrdersNoMatch')}</td>
              </tr>
            ) : visibleOrders.map((order) => {
              const vehicleYear = Number(order.year);
              const vehicleTitle = vehiclePowerLine([order.car_brand, order.car_model, order.ecu_type, vehicleYear > 0 ? String(vehicleYear) : '']);
              const services = serviceNames(order.service_type);
              const creditAmount = Number(order.total_price ?? 0);
              const creditValue = Number.isFinite(creditAmount) ? creditAmount : 0;
              const creditLabel = `${Number.isInteger(creditValue) ? String(creditValue) : creditValue.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')}${language === 'en' ? 'CR' : 'KR'}`;
              const selected = selectedId === order.id;
              const picked = selected ? 'border-primary/45 bg-[#0b2430] shadow-[inset_0_0_18px_rgba(0,242,255,0.16)]' : '';
              const glow = `h-[34px] px-1.5 py-0 align-middle transition-[background-color,box-shadow,border-color] duration-200 ${picked}`;
              const cell = `border-r border-slate-500 ${glow}`;
              const action = 'inline-flex h-[26px] shrink-0 items-center gap-2 rounded-md px-3 text-sm font-bold uppercase tracking-wide transition-colors';
              const instruction = (order.client_instruction || '').trim();
              return (
                <tr
                  key={order.id}
                  ref={(node) => {
                    rowRefs.current[order.id] = node;
                  }}
                  onClick={() => setSelectedId(order.id)}
                  aria-selected={selected}
                  className={`min-h-[34px] cursor-pointer border-b border-slate-500 align-middle ${selected ? 'border-primary/50' : ''}`}
                >
                  <td className={`${cell} whitespace-nowrap text-sm text-white`}>
                    {formatOrderDateTime(order.created_at)}
                  </td>
                  <td className={`${cell} whitespace-nowrap font-mono text-lg font-bold leading-none text-cyan-300`}>
                    <div>
                      <div>{order.order_number || order.id.slice(0, 8).toUpperCase()}</div>
                      {order.credit_document_label ? (
                        <div
                          className="font-sans text-[11px] font-semibold leading-tight text-slate-300"
                          title={`${isManualCreditDocumentLabel(order.credit_document_label) ? t('creditOrderManual') : order.credit_document_label}${order.credit_spend_cancelled ? ` · ${t('creditOrderCancelled')}` : ''}`}
                        >
                          {isManualCreditDocumentLabel(order.credit_document_label)
                            ? t('creditOrderManualShort')
                            : order.credit_spend_cancelled
                              ? t('creditOrderCancelledShort')
                              : order.credit_document_label}
                        </div>
                      ) : null}
                    </div>
                  </td>
                  <td className={`${cell} overflow-hidden`}>
                    <p className="truncate whitespace-nowrap text-base font-bold leading-none text-cyan-400" title={vehicleTitle || '—'}>
                      {vehicleTitle || '—'}
                    </p>
                  </td>
                  <td className={`${cell} truncate whitespace-nowrap text-xs leading-snug text-primary/80`} title={services || undefined}>
                    {services || <span className="text-slate-500">—</span>}
                  </td>
                  <td className={`${cell} whitespace-nowrap text-center`}>
                    <p className="whitespace-nowrap text-xl font-bold leading-none text-primary">{creditLabel}</p>
                  </td>
                  <td className={`${cell} overflow-hidden`}>
                    <div className="flex h-full items-center gap-1.5 whitespace-nowrap">
                      <span className={`inline-flex h-full w-[7.75rem] shrink-0 items-center justify-center whitespace-nowrap px-2 text-sm font-bold uppercase tracking-wide ${STATUS_CLASS[order.status] || 'text-white'} ${STATUS_BOX[order.status] || 'bg-white/10'}`}>
                        {STATUS_KEY[order.status] ? t(STATUS_KEY[order.status]) : order.status}
                      </span>
                      {instruction ? (
                        <button
                          type="button"
                          aria-label={language === 'en' ? 'Important' : 'Dôležité'}
                          title={language === 'en' ? 'Important' : 'Dôležité'}
                          onClick={(event) => {
                            event.stopPropagation();
                            setInstructionText(instruction);
                          }}
                          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-amber-300/70 bg-amber-400/15 text-amber-200 hover:border-amber-200 hover:bg-amber-400/25"
                        >
                          <LetterIcon />
                        </button>
                      ) : null}
                      <button
                        type="button"
                        aria-label={t('orderSupport')}
                        title={t('orderSupport')}
                        onClick={(event) => {
                          event.stopPropagation();
                          const url = telegramSupportUrl(order, language);
                          if (isTelegramSupportModalHidden()) {
                            openTelegramSupport(url);
                            return;
                          }
                          setSupportUrl(url);
                        }}
                        className="ml-auto inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-sky-400/70 bg-sky-500/15 text-sky-300 transition-colors hover:border-sky-300 hover:bg-sky-500/25 hover:shadow-[0_0_12px_rgba(56,189,248,0.35)]"
                      >
                        <TelegramIcon />
                      </button>
                    </div>
                  </td>
                  <td className={`${glow} text-center`}>
                    {order.status === 'completed' && order.result_file_url ? (
                      <button
                        type="button"
                        disabled={downloadProgress[order.id] !== undefined}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={downloadProgress[order.id]}
                        title={downloadProgress[order.id] !== undefined ? `${downloadProgress[order.id]} %` : order.result_file_name || t('downloadFile')}
                        onClick={(event) => {
                          event.stopPropagation();
                          void downloadResult(order);
                        }}
                        className={`${action} relative overflow-hidden whitespace-nowrap border border-primary/40 bg-primary/10 text-primary hover:bg-primary/20 ${downloadProgress[order.id] !== undefined ? 'cursor-wait' : ''}`}
                      >
                        <span className={`inline-flex items-center gap-2 ${downloadProgress[order.id] !== undefined ? 'invisible' : ''}`}>
                          <Download className="h-4 w-4" />
                          {t('downloadFile')}
                        </span>
                        {downloadProgress[order.id] !== undefined && (
                          <>
                            <span
                              className="pointer-events-none absolute inset-y-0 left-0 max-w-full bg-primary/30 transition-[width] duration-150"
                              style={{ width: `${downloadProgress[order.id]}%` }}
                            />
                            <span className="pointer-events-none absolute inset-0 flex items-center justify-center tabular-nums">
                              {downloadProgress[order.id]}%
                            </span>
                          </>
                        )}
                      </button>
                    ) : (
                      <span className="text-xs text-slate-500">
                        {order.status === 'completed' ? t('filePending') : '—'}
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <TelegramSupportDialog url={supportUrl} onClose={() => setSupportUrl(null)} />
      {instructionText ? createPortal(
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="client-instruction-title"
            className="w-full max-w-lg rounded-xl border border-amber-300/45 bg-[#070d16] p-4 shadow-[0_0_24px_rgba(252,211,77,0.16)]"
          >
            <h2 id="client-instruction-title" className="text-sm font-bold uppercase tracking-wide text-amber-200">
              {language === 'en' ? 'Important' : 'Dôležité'}
            </h2>
            <p className="mt-3 whitespace-pre-wrap text-sm text-white">{instructionText}</p>
            <div className="mt-4 flex justify-end">
              <button
                type="button"
                onClick={() => setInstructionText(null)}
                className="inline-flex h-10 items-center rounded-md border border-amber-300/70 bg-amber-400/15 px-4 text-sm font-bold text-amber-200"
              >
                {language === 'en' ? 'Close' : 'Zavrieť'}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      ) : null}
    </div>
  );
};

export default MyOrders;
