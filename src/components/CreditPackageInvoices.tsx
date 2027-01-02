import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, Download, FileText, Search, X } from 'lucide-react';
import { DayPicker } from 'react-day-picker';
import { enGB, sk } from 'date-fns/locale';
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { toast } from 'sonner';
import { useLanguage } from '@/i18n/LanguageContext';
import { CLIENT_PROFILE_UPDATED_EVENT, CLIENT_PROFILE_UPDATED_KEY, loadBillingByUserId, orderDisplayName } from '@/lib/clientProfile';
import {
  CREDIT_INVOICES_REFRESH_KEY,
  creditPackageInvoiceFile,
  creditInvoiceIssuedDay,
  loadCreditPackageInvoices,
  type CreditPackageInvoice,
} from '@/lib/creditPackageInvoices';
import { loadStripeSettlement, type StripeSettlement } from '@/lib/stripeSettlement';
import { loadCreditInvoiceAllocations, type CreditInvoiceAllocation } from '@/lib/creditOrderLinks';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { exportOwnInvoiceArchive, previewOwnInvoiceArchive, type InvoiceArchiveCounts } from '@/lib/orderInvoice';
import { supabase } from '@/lib/supabase';
import { matchesYearFilter, portalYearChoices, type YearFilter } from '@/lib/portalYear';

GlobalWorkerOptions.workerSrc = workerUrl;

type CreditPackageInvoicesProps = {
  scope: 'admin' | 'client';
  headerAction?: ReactNode;
  reloadKey?: number;
};

type Preview = {
  name: string;
  url: string;
  data: ArrayBuffer;
};

const calendarYear = (date = new Date()) => {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Bratislava',
    year: 'numeric',
  }).formatToParts(date);
  const year = Number(parts.find((part) => part.type === 'year')?.value);
  return Number.isInteger(year) && year > 0 ? year : date.getFullYear();
};

type InvoiceYearFilter = number | 'all';

const matchesInvoiceYear = (issuedAt: string, filter: InvoiceYearFilter) => {
  if (filter === 'all') return true;
  return creditInvoiceIssuedDay(issuedAt).startsWith(`${filter}-`);
};

const money = (value: number, language: string) =>
  `${value.toLocaleString(language === 'en' ? 'en-GB' : 'sk-SK', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} €`;

const when = (value: string) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Bratislava',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const pick = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? '';
  const day = pick('day').padStart(2, '0');
  const month = pick('month').padStart(2, '0');
  const hour = (pick('hour') === '24' ? '00' : pick('hour')).padStart(2, '0');
  const minute = pick('minute').padStart(2, '0');
  return `${day}.${month}.${pick('year')} ${hour}:${minute}`;
};

const creditsBadge = (value: number, plain = false) => {
  const rounded = Math.round(value);
  const label = Math.abs(value - rounded) < 0.001 ? String(rounded) : value.toLocaleString('sk-SK');
  return plain ? `+${label}KR` : `+${label} kr.`;
};

const PdfCanvasPreview = ({ preview, onClose }: { preview: Preview; onClose: () => void }) => {
  const host = useRef<HTMLDivElement>(null);
  const { t } = useLanguage();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const root = host.current;
    if (!root) return;
    let cancelled = false;
    setFailed(false);
    root.replaceChildren();
    void (async () => {
      try {
        const pdf = await getDocument({ data: preview.data.slice(0) }).promise;
        for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
          if (cancelled) return;
          const page = await pdf.getPage(pageNumber);
          const viewport = page.getViewport({ scale: 1.45 });
          const canvas = document.createElement('canvas');
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          canvas.className = 'mx-auto mb-4 block max-w-full bg-white shadow-[0_8px_30px_rgba(0,0,0,0.35)]';
          const context = canvas.getContext('2d');
          if (!context) throw new Error('canvas');
          await page.render({ canvasContext: context, viewport }).promise;
          if (!cancelled) root.appendChild(canvas);
        }
      } catch (error) {
        console.error('[invoice-preview]', error);
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [preview]);

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/80 p-4">
      <div
        className="flex h-[min(92vh,960px)] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-white/10 bg-[#0c121c]"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-white/10 px-3 py-2">
          <p className="truncate font-mono text-sm font-bold text-cyan-200">{preview.name}</p>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-10 shrink-0 items-center justify-center rounded-md border border-[rgba(56,189,248,0.55)] bg-[rgba(6,182,212,0.14)] px-4 text-sm font-bold text-cyan-100 shadow-[0_0_12px_rgba(34,211,238,0.25)] transition duration-200 ease-out hover:border-[rgba(103,232,249,0.95)] hover:bg-[rgba(34,211,238,0.28)] hover:shadow-[0_0_20px_rgba(34,211,238,0.55)]"
          >
            {t('close')}
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-auto bg-[#1b2433] px-4 py-4">
          {failed ? <p className="text-sm text-slate-300">{t('invoiceDownloadFailed')}</p> : null}
          <div ref={host} />
        </div>
      </div>
    </div>
  );
};

const CreditPackageInvoices = ({ scope, headerAction, reloadKey = 0 }: CreditPackageInvoicesProps) => {
  const { language, t } = useLanguage();
  const [rows, setRows] = useState<CreditPackageInvoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [busyId, setBusyId] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [selectedKey, setSelectedKey] = useState('');
  const [scrollbarWidth, setScrollbarWidth] = useState(0);
  const [exportBusy, setExportBusy] = useState(false);
  const [accountingOpen, setAccountingOpen] = useState(false);
  const [exportFrom, setExportFrom] = useState('');
  const [exportTo, setExportTo] = useState('');
  const [exportPreset, setExportPreset] = useState<'month' | 'last' | 'year' | null>('month');
  const [exportCalendar, setExportCalendar] = useState<'from' | 'to' | null>(null);
  const [exportCounts, setExportCounts] = useState<InvoiceArchiveCounts | null>(null);
  const [clientNames, setClientNames] = useState<Record<string, string>>({});
  const [invoiceAllocations, setInvoiceAllocations] = useState<CreditInvoiceAllocation[]>([]);
  const [invoiceAllocationsReady, setInvoiceAllocationsReady] = useState(false);
  const [usageInvoice, setUsageInvoice] = useState<string | null>(null);
  const [settlement, setSettlement] = useState<StripeSettlement | null>(null);
  const [settlementState, setSettlementState] = useState<'idle' | 'ready' | 'error'>('idle');
  const [invoiceYear, setInvoiceYear] = useState<InvoiceYearFilter>(calendarYear);
  const [clientInvoiceYear, setClientInvoiceYear] = useState<YearFilter>(calendarYear);
  const [yearOpen, setYearOpen] = useState(false);
  const [clientYearOpen, setClientYearOpen] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const yearMenuRef = useRef<HTMLDivElement>(null);
  const clientYearMenuRef = useRef<HTMLDivElement>(null);
  const rowsRef = useRef<CreditPackageInvoice[]>([]);
  const nameRequest = useRef(0);
  const listRequest = useRef(0);
  rowsRef.current = rows;

  const rememberClientNames = async (list: CreditPackageInvoice[]) => {
    if (scope !== 'admin') {
      setClientNames({});
      return;
    }
    const request = ++nameRequest.current;
    const ids = [...new Set(list.map((row) => row.userId).filter(Boolean))];
    const pairs = await Promise.all(ids.map(async (id) => {
      const sample = list.find((row) => row.userId === id);
      const billing = await loadBillingByUserId(id, sample?.accountEmail || '');
      return [id, orderDisplayName(billing)] as const;
    }));
    if (request !== nameRequest.current) return;
    setClientNames(Object.fromEntries(pairs));
  };

  const loadPortalInvoices = async () => {
    if (scope !== 'client') return loadCreditPackageInvoices();
    const { data, error } = await supabase.auth.getUser();
    const userId = error ? '' : data.user?.id || '';
    const list = await loadCreditPackageInvoices({ ownOnly: true });
    if (!userId) return [];
    return list.filter((row) => row.userId === userId);
  };

  const rememberOrderLinks = async () => {
    try {
      setInvoiceAllocations(await loadCreditInvoiceAllocations(scope === 'client' ? { ownOnly: true } : undefined));
      setInvoiceAllocationsReady(true);
    } catch {
      setInvoiceAllocations([]);
      setInvoiceAllocationsReady(false);
      toast.error(t('packageInvoiceUsageLoadFailed'));
    }
  };

  const reload = () => {
    const request = ++listRequest.current;
    loadPortalInvoices()
      .then(async (list) => {
        if (request !== listRequest.current) return;
        setRows(list);
        await rememberClientNames(list);
        await rememberOrderLinks();
      })
      .catch(() => {
        if (request === listRequest.current) toast.error(t('packageInvoicesLoadFailed'));
      })
      .finally(() => {
        if (request === listRequest.current) setLoading(false);
      });
  };
  const reloadRef = useRef(reload);
  reloadRef.current = reload;

  const currentYear = calendarYear();
  const invoiceYears = useMemo(() => {
    const values = new Set<number>([currentYear]);
    if (scope !== 'admin') return [currentYear];
    for (const row of rows) {
      const year = Number(creditInvoiceIssuedDay(row.issuedAt).slice(0, 4));
      if (Number.isInteger(year) && year > 0) values.add(year);
    }
    return [...values].sort((left, right) => right - left);
  }, [currentYear, rows, scope]);
  const clientYearChoices = useMemo(() => portalYearChoices(currentYear), [currentYear]);
  const settlementFrom = scope === 'admin' && invoiceYear === 'all'
    ? `${invoiceYears[invoiceYears.length - 1]}-01-01`
    : `${scope === 'admin' && invoiceYear !== 'all' ? invoiceYear : currentYear}-01-01`;
  const settlementTo = scope === 'admin' && invoiceYear === 'all'
    ? `${invoiceYears[0]}-12-31`
    : `${scope === 'admin' && invoiceYear !== 'all' ? invoiceYear : currentYear}-12-31`;

  useEffect(() => {
    if (scope !== 'admin') return;
    let active = true;
    setSettlementState('idle');
    void loadStripeSettlement(settlementFrom, settlementTo)
      .then((result) => {
        if (!active) return;
        setSettlement(result);
        setSettlementState('ready');
      })
      .catch(() => {
        if (!active) return;
        setSettlement(null);
        setSettlementState('error');
      });
    return () => {
      active = false;
    };
  }, [scope, reloadKey, settlementFrom, settlementTo]);

  useEffect(() => {
    let active = true;
    const request = ++listRequest.current;
    loadPortalInvoices()
      .then(async (list) => {
        if (!active || request !== listRequest.current) return;
        setRows(list);
        await rememberClientNames(list);
        await rememberOrderLinks();
      })
      .catch(() => {
        if (active && request === listRequest.current) toast.error(t('packageInvoicesLoadFailed'));
      })
      .finally(() => {
        if (active && request === listRequest.current) setLoading(false);
      });
    const onStorage = (event: StorageEvent) => {
      if (event.key === CREDIT_INVOICES_REFRESH_KEY) reloadRef.current();
    };
    window.addEventListener('storage', onStorage);
    return () => {
      active = false;
      window.removeEventListener('storage', onStorage);
    };
  }, [t]);

  const rememberClientNamesRef = useRef(rememberClientNames);
  rememberClientNamesRef.current = rememberClientNames;

  useEffect(() => {
    if (scope !== 'admin') return;
    const refreshNames = () => {
      const list = rowsRef.current;
      if (!list.length) return;
      void rememberClientNamesRef.current(list);
    };
    if (reloadKey) reloadRef.current();
    const onFocus = () => {
      if (document.visibilityState === 'hidden') return;
      reloadRef.current();
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === CLIENT_PROFILE_UPDATED_KEY) refreshNames();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    window.addEventListener(CLIENT_PROFILE_UPDATED_EVENT, refreshNames);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
      window.removeEventListener(CLIENT_PROFILE_UPDATED_EVENT, refreshNames);
      window.removeEventListener('storage', onStorage);
    };
  }, [reloadKey, scope]);

  useEffect(() => {
    if (scope !== 'admin') return;
    const channel = supabase
      .channel(`admin-credit-invoices-${crypto.randomUUID()}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'credit_topups' },
        () => reloadRef.current(),
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [scope]);

  useEffect(() => () => {
    if (preview?.url) URL.revokeObjectURL(preview.url);
  }, [preview]);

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
    if (scope !== 'client' || !accountingOpen) return;
    if (!exportFrom || !exportTo || exportFrom > exportTo) {
      setExportCounts({ invoices: 0, credits: 0, total: 0 });
      return;
    }
    let cancelled = false;
    setExportCounts(null);
    void supabase.auth.getUser()
      .then(async ({ data, error }) => {
        const userId = data.user?.id || '';
        if (error || !userId) return { invoices: 0, credits: 0, total: 0 };
        return previewOwnInvoiceArchive(userId, exportFrom, exportTo);
      })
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
  }, [accountingOpen, exportFrom, exportTo, scope]);

  useEffect(() => {
    if (invoiceYear !== 'all' && !invoiceYears.includes(invoiceYear)) setInvoiceYear(currentYear);
  }, [currentYear, invoiceYear, invoiceYears]);

  useEffect(() => {
    if (!yearOpen) return;
    const onPointer = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && yearMenuRef.current?.contains(target)) return;
      setYearOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setYearOpen(false);
    };
    window.addEventListener('pointerdown', onPointer);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('keydown', onKey);
    };
  }, [yearOpen]);

  useEffect(() => {
    if (!clientYearOpen) return;
    const onPointer = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && clientYearMenuRef.current?.contains(target)) return;
      setClientYearOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setClientYearOpen(false);
    };
    window.addEventListener('pointerdown', onPointer);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('keydown', onKey);
    };
  }, [clientYearOpen]);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return rows.filter((row) => {
      if (scope === 'admin' && !matchesInvoiceYear(row.issuedAt, invoiceYear)) return false;
      if (scope === 'client' && !matchesYearFilter(row.issuedAt, clientInvoiceYear)) return false;
      if (!needle) return true;
      return [
        row.invoiceNumber,
        when(row.issuedAt),
        row.company,
        row.accountName,
        row.accountEmail,
        String(row.credits),
        money(row.amount, language),
        row.topupRef,
        invoiceAllocations.find((item) => item.invoiceNumber === row.invoiceNumber)?.spent ?? '',
      ].join(' ').toLowerCase().includes(needle);
    });
  }, [clientInvoiceYear, invoiceAllocations, invoiceYear, language, query, rows, scope, t]);

  const documentGross = useMemo(() => {
    if (scope !== 'admin') return 0;
    return rows.reduce((sum, row) => (
      matchesInvoiceYear(row.issuedAt, invoiceYear) ? sum + row.amount : sum
    ), 0);
  }, [invoiceYear, rows, scope]);

  const documentFees = useMemo(() => {
    const map = new Map<string, { fee: number; net: number }>();
    for (const entry of settlement?.documentFees ?? []) {
      if (entry.invoiceNumber) map.set(entry.invoiceNumber, entry);
    }
    return map;
  }, [settlement]);

  const documentSettlement = useMemo(() => {
    if (scope !== 'admin') return { fee: 0, net: 0 };
    return rows.reduce((sum, row) => {
      if (!matchesInvoiceYear(row.issuedAt, invoiceYear)) return sum;
      const linked = documentFees.get(row.invoiceNumber);
      if (!linked) return sum;
      return {
        fee: Math.round((sum.fee + linked.fee) * 100) / 100,
        net: Math.round((sum.net + linked.net) * 100) / 100,
      };
    }, { fee: 0, net: 0 });
  }, [documentFees, invoiceYear, rows, scope]);

  const openFile = async (row: CreditPackageInvoice, mode: 'view' | 'download') => {
    if (busyId) return;
    if (scope === 'client') {
      const { data, error } = await supabase.auth.getUser();
      const userId = error ? '' : data.user?.id || '';
      if (!userId || row.userId !== userId) {
        toast.error(t('invoiceDownloadFailed'));
        return;
      }
    }
    setBusyId(row.id);
    try {
      const file = await creditPackageInvoiceFile(row, language);
      if (mode === 'download') {
        const url = URL.createObjectURL(file);
        const link = document.createElement('a');
        link.href = url;
        link.download = file.name;
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      } else {
        const data = await file.arrayBuffer();
        const url = URL.createObjectURL(file);
        setPreview((current) => {
          if (current?.url) URL.revokeObjectURL(current.url);
          return { name: file.name, url, data };
        });
      }
    } catch {
      toast.error(t('invoiceDownloadFailed'));
    } finally {
      setBusyId('');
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
    if (scope !== 'client') return;
    applyExportPreset('month');
    setExportCalendar(null);
    setAccountingOpen(true);
  };

  const closeAccounting = () => {
    setExportCalendar(null);
    setAccountingOpen(false);
  };

  const downloadAccountingZip = async () => {
    if (scope !== 'client' || exportBusy) return;
    if (!exportFrom || !exportTo || exportFrom > exportTo) {
      toast.error(t('accountingExportInvalidRange'));
      return;
    }
    setExportBusy(true);
    try {
      const { data, error } = await supabase.auth.getUser();
      const userId = data.user?.id || '';
      if (error || !userId) throw new Error('NOT_AUTHENTICATED');
      const count = await exportOwnInvoiceArchive(userId, exportFrom, exportTo);
      if (!count) toast.warning(t('accountingExportNone'));
      else {
        const documents = count === 1
          ? t('accountingExportDocument')
          : count < 5
            ? t('accountingExportDocumentsFew')
            : t('accountingExportDocumentsMany');
        toast.success(t('accountingExportDone', { count, documents }));
      }
    } catch (error) {
      console.error('Invoice archive error:', error);
      toast.error(error instanceof Error ? error.message : t('accountingExportFailed'));
    } finally {
      setExportBusy(false);
    }
  };

  const columns = scope === 'admin'
    ? '13.25rem 8.375rem minmax(0,1fr) 5.75rem 6.625rem 9.75rem 7rem 9.5rem'
    : 'minmax(8.75rem,1.45fr) minmax(8.25rem,1.15fr) minmax(5.5rem,0.75fr) minmax(5.75rem,0.75fr) 15.5rem';
  const gridStyle = { gridTemplateColumns: columns };
  const headCell = 'flex min-w-0 items-center whitespace-nowrap border-y-2 border-[#22d3ee] border-r border-[#155e75] bg-[#0b1929] px-2 py-3 text-sm font-bold uppercase tracking-wide text-[#fef08a]';
  const bodyCell = scope === 'admin'
    ? 'flex min-h-8 min-w-0 overflow-hidden items-center border-b border-r border-[#155e75]/80 px-2 py-1 text-sm leading-none'
    : 'flex min-w-0 items-center border-b border-r border-[#155e75]/80 px-2 py-[3px] text-sm';

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) {
      setScrollbarWidth(0);
      return;
    }
    const measure = () => setScrollbarWidth(list.offsetWidth - list.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    return () => observer.disconnect();
  }, [loading, visible.length, scope]);

  return (
    <section className={`rounded-xl border border-primary/45 bg-[#050910] p-3 shadow-[0_0_28px_rgba(0,242,255,0.14)] ${scope === 'admin' ? 'admin-invoices' : ''} ${scope === 'client' ? 'client-invoices-panel flex min-h-0 min-w-0 flex-1 flex-col' : ''}`}>
      <div className={`${scope === 'client' ? 'client-invoice-head ' : ''}flex shrink-0 flex-col gap-2 sm:flex-row sm:items-center sm:justify-between`}>
        <h2 className={`text-sm font-bold uppercase tracking-[0.12em] ${scope === 'client' ? 'border-b border-[#22d3ee] pb-1 text-[#22d3ee]' : 'text-[#5eead4]'}`}>{t('packageInvoicesTitle')}</h2>
        {headerAction ? (
          <div className="flex w-full min-w-0 flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
            <label className="group relative block w-full min-w-0 max-w-[15rem] sm:w-[15rem] sm:max-w-[15rem] sm:basis-[15rem] sm:shrink-0">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8fdfff]/65 transition-[color,filter] duration-200 group-focus-within:text-[#e7fbff] group-focus-within:drop-shadow-[0_0_6px_rgba(0,242,255,0.75)] group-[&:has(input:not(:placeholder-shown))]:text-[#e7fbff] group-[&:has(input:not(:placeholder-shown))]:drop-shadow-[0_0_6px_rgba(0,242,255,0.75)]" />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t('packageInvoiceSearch')}
                className="h-8 w-full min-w-0 rounded-md border border-primary/40 bg-black/70 pl-8 pr-2.5 text-sm text-white shadow-[0_0_12px_rgba(0,242,255,0.12)] placeholder:text-slate-500 focus:border-cyan-300/70 focus:outline-none"
              />
            </label>
            <div ref={yearMenuRef} className="relative w-full shrink-0 sm:w-auto">
              <button
                type="button"
                aria-haspopup="listbox"
                aria-expanded={yearOpen}
                aria-label={invoiceYear === 'all' ? 'Všetky' : `Rok ${invoiceYear}`}
                onClick={() => setYearOpen((open) => !open)}
                className="inline-flex h-8 w-full items-center justify-between gap-1.5 whitespace-nowrap rounded-md border border-[#f5b731]/55 bg-black/70 px-2.5 text-sm font-bold uppercase tracking-wide text-[#ffe082] shadow-[0_0_12px_rgba(245,183,49,0.16)] transition-colors hover:bg-[#f5b731]/15 focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#ffe082] sm:w-auto"
              >
                <span className="tabular-nums">{invoiceYear === 'all' ? 'Všetky' : `Rok ${invoiceYear}`}</span>
                <svg
                  viewBox="0 0 12 12"
                  aria-hidden="true"
                  className={`h-3 w-3 shrink-0 text-[#ffe082] transition-transform duration-200 ${yearOpen ? 'rotate-180' : ''}`}
                >
                  <path d="M2.2 4.2 L6 8.2 L9.8 4.2" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
              {yearOpen ? (
                <div
                  role="listbox"
                  aria-label="Kalendárny rok"
                  className="absolute left-0 top-[calc(100%+4px)] z-50 max-h-60 min-w-full overflow-y-auto rounded-md border border-[#f5b731]/45 bg-[#071018] py-1 shadow-[0_12px_32px_rgba(0,0,0,0.55)]"
                >
                  {invoiceYears.map((year) => {
                    const active = year === invoiceYear;
                    return (
                      <button
                        key={year}
                        type="button"
                        role="option"
                        aria-selected={active}
                        onClick={() => {
                          setInvoiceYear(year);
                          setYearOpen(false);
                        }}
                        className={`block w-full whitespace-nowrap px-3 py-1.5 text-left text-sm font-semibold uppercase tracking-wide transition-colors focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#ffe082] ${active ? 'bg-[#f5b731]/20 text-[#ffe082]' : 'text-[#ffe082]/80 hover:bg-[#ffe082]/12 hover:text-[#ffe082]'}`}
                      >
                        Rok {year}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    role="option"
                    aria-selected={invoiceYear === 'all'}
                    onClick={() => {
                      setInvoiceYear('all');
                      setYearOpen(false);
                    }}
                    className={`block w-full whitespace-nowrap px-3 py-1.5 text-left text-sm font-semibold uppercase tracking-wide transition-colors focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#ffe082] ${invoiceYear === 'all' ? 'bg-[#f5b731]/20 text-[#ffe082]' : 'text-[#ffe082]/80 hover:bg-[#ffe082]/12 hover:text-[#ffe082]'}`}
                  >
                    Všetky
                  </button>
                </div>
              ) : null}
            </div>
            {headerAction}
          </div>
        ) : (
          <div className="client-export-row flex w-full min-w-0 flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
            <label className="client-invoice-search group relative block w-full min-w-0 max-w-[11.75rem] sm:w-[11.75rem] sm:max-w-[11.75rem] sm:basis-[11.75rem] sm:shrink-0">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8fdfff]/65 transition-[color,filter] duration-200 group-focus-within:text-[#e7fbff] group-focus-within:drop-shadow-[0_0_6px_rgba(0,242,255,0.75)] group-[&:has(input:not(:placeholder-shown))]:text-[#e7fbff] group-[&:has(input:not(:placeholder-shown))]:drop-shadow-[0_0_6px_rgba(0,242,255,0.75)]" />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t('clientInvoiceSearch')}
                className="h-8 w-full min-w-0 rounded-md border border-primary/40 bg-black/70 pl-8 pr-2.5 text-sm text-white shadow-[0_0_12px_rgba(0,242,255,0.12)] placeholder:text-slate-500 focus:border-cyan-300/70 focus:outline-none"
              />
            </label>
            {scope === 'client' ? (
              <div ref={clientYearMenuRef} className="client-invoice-year relative w-full shrink-0 sm:w-auto">
                <button
                  type="button"
                  aria-haspopup="listbox"
                  aria-expanded={clientYearOpen}
                  aria-label={clientInvoiceYear === 'all' ? t('clientInvoiceYearAll') : t('clientInvoiceYearOption', { year: clientInvoiceYear })}
                  onClick={() => setClientYearOpen((open) => !open)}
                  className="inline-flex h-8 w-full items-center justify-between gap-1.5 whitespace-nowrap rounded-md border border-[#f5b731]/55 bg-black/70 px-2.5 text-sm font-bold uppercase tracking-wide text-[#ffe082] shadow-[0_0_12px_rgba(245,183,49,0.16)] transition-colors hover:bg-[#f5b731]/15 focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#ffe082] sm:w-auto"
                >
                  <span className="tabular-nums">{clientInvoiceYear === 'all' ? t('clientInvoiceYearAll') : t('clientInvoiceYearOption', { year: clientInvoiceYear })}</span>
                  <svg
                    viewBox="0 0 12 12"
                    aria-hidden="true"
                    className={`h-3 w-3 shrink-0 text-[#ffe082] transition-transform duration-200 ${clientYearOpen ? 'rotate-180' : ''}`}
                  >
                    <path d="M2.2 4.2 L6 8.2 L9.8 4.2" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
                {clientYearOpen ? (
                  <div
                    role="listbox"
                    aria-label={t('clientInvoiceYear')}
                    className="absolute left-0 top-[calc(100%+4px)] z-50 max-h-60 min-w-full overflow-y-auto rounded-md border border-[#f5b731]/45 bg-[#071018] py-1 shadow-[0_12px_32px_rgba(0,0,0,0.55)]"
                  >
                    {clientYearChoices.map((year) => {
                      const active = clientInvoiceYear === year;
                      return (
                        <button
                          key={year}
                          type="button"
                          role="option"
                          aria-selected={active}
                          onClick={() => {
                            setClientInvoiceYear(year);
                            setClientYearOpen(false);
                          }}
                          className={`block w-full whitespace-nowrap px-3 py-1.5 text-left text-sm font-semibold uppercase tracking-wide transition-colors focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#ffe082] ${active ? 'bg-[#f5b731]/20 text-[#ffe082]' : 'text-[#ffe082]/80 hover:bg-[#ffe082]/12 hover:text-[#ffe082]'}`}
                        >
                          {t('clientInvoiceYearOption', { year })}
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      role="option"
                      aria-selected={clientInvoiceYear === 'all'}
                      onClick={() => {
                        setClientInvoiceYear('all');
                        setClientYearOpen(false);
                      }}
                      className={`block w-full whitespace-nowrap px-3 py-1.5 text-left text-sm font-semibold uppercase tracking-wide transition-colors focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#ffe082] ${clientInvoiceYear === 'all' ? 'bg-[#f5b731]/20 text-[#ffe082]' : 'text-[#ffe082]/80 hover:bg-[#ffe082]/12 hover:text-[#ffe082]'}`}
                    >
                      {t('clientInvoiceYearAll')}
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}
            {scope === 'client' ? (
              <button
                type="button"
                onClick={openAccounting}
                className="client-export-btn inline-flex h-8 shrink-0 items-center whitespace-nowrap rounded-md border border-[#06b6d4] bg-[rgba(6,182,212,0.14)] px-3 text-sm font-bold text-[#00eaff] shadow-[0_0_16px_rgba(6,182,212,0.38)] transition-[background-color,border-color,color] duration-200 hover:border-[#00eaff] hover:bg-[rgba(6,182,212,0.26)]"
              >
                {t('accountingExport')}
              </button>
            ) : null}
          </div>
        )}
      </div>
      {scope === 'admin' ? (
        <div className="admin-invoice-settlement mt-3">
          <div className="grid grid-cols-3 gap-2">
            <div className="min-w-0 rounded-md border border-[#06b6d4]/45 bg-[#071018] px-2 py-1.5">
              <p className="truncate text-sm font-bold uppercase tracking-wide text-[#67e8f9]">Doklady (hrubé)</p>
              <p className="truncate text-sm font-bold tabular-nums text-[#67e8f9]" title={money(documentGross, language)}>{money(documentGross, language)}</p>
            </div>
            <div className="min-w-0 rounded-md border border-[#eab308]/45 bg-[#141106] px-2 py-1.5">
              <p className="truncate text-sm font-bold uppercase tracking-wide text-[#fde047]">Poplatky Stripe</p>
              <p className="truncate text-sm font-bold tabular-nums text-[#fde047]" title={settlementState === 'ready' ? money(documentSettlement.fee, language) : ''}>{settlementState === 'ready' ? money(documentSettlement.fee, language) : '—'}</p>
            </div>
            <div className="min-w-0 rounded-md border border-[#22c55e]/40 bg-[#07140f] px-2 py-1.5">
              <p className="truncate text-sm font-bold uppercase tracking-wide text-[#86efac]">Výplata na účet</p>
              <p className="truncate text-sm font-bold tabular-nums text-[#86efac]" title={settlementState === 'ready' ? money(documentSettlement.net, language) : ''}>{settlementState === 'ready' ? money(documentSettlement.net, language) : '—'}</p>
            </div>
          </div>
        </div>
      ) : null}
      {loading ? (
        <p className="mt-3 text-sm text-slate-400">{t('statusLoading')}</p>
      ) : visible.length === 0 ? (
        <p className="mt-3 text-sm text-slate-400">{t('packageInvoicesEmpty')}</p>
      ) : (
        <div className={`admin-invoice-frame mt-3 flex min-h-0 w-full flex-col ${scope === 'client' ? 'min-w-0 flex-1 overflow-x-auto' : 'min-w-0'}`} role="table">
          <div className={`shrink-0 ${scope === 'client' ? 'w-full min-w-[44.5rem]' : 'w-full min-w-0'}`} style={{ paddingRight: scrollbarWidth }}>
            <div className={`grid ${scope === 'admin' ? 'w-full min-w-0' : ''}`} style={gridStyle} role="row">
              <div className={`${headCell} border-l border-[#155e75]`} role="columnheader">{t('packageInvoiceNumber')}</div>
              <div className={`${headCell}${scope === 'admin' ? ' justify-center text-center' : ''}`} role="columnheader">{t('packageInvoiceDate')}</div>
              {scope === 'admin' ? <div className={headCell} role="columnheader">{t('packageInvoiceClient')}</div> : null}
              <div className={headCell} role="columnheader">{t('packageInvoiceCredits')}</div>
              <div className={headCell} role="columnheader">{t('packageInvoiceAmount')}</div>
              {scope === 'admin' ? <div className={headCell} role="columnheader">{t('packageInvoiceStripeFee')}</div> : null}
              {scope === 'admin' ? <div className={headCell} role="columnheader">{t('packageInvoiceNetAmount')}</div> : null}
              <div className={`${headCell} justify-center text-center`} role="columnheader">{t('packageInvoiceActions')}</div>
            </div>
          </div>
          <div
            ref={listRef}
            className={`invoice-doc-scroll min-h-0 ${scope === 'client' ? 'w-full min-w-[44.5rem] flex-1 overflow-x-hidden' : 'w-full min-w-0 max-h-[min(calc(70vh-6.5rem),29.5rem)]'}`}
          >
            {visible.map((row) => {
              const key = row.id || row.invoiceNumber;
              const selected = selectedKey === key;
              const tone = selected
                ? 'bg-[#072636] shadow-[inset_0_0_16px_rgba(0,242,255,0.2)]'
                : 'group-hover:bg-primary/10';
              const lead = selected
                ? 'bg-[#072636] shadow-[inset_3px_0_0_#22d3ee,inset_0_0_16px_rgba(0,242,255,0.2)]'
                : 'group-hover:bg-primary/10';
              const linkedFee = settlementState === 'ready' ? documentFees.get(row.invoiceNumber) : undefined;
              return (
                <div
                  key={key}
                  role="row"
                  onClick={() => setSelectedKey(key)}
                  aria-selected={selected}
                  className={`group grid cursor-pointer text-slate-100 ${scope === 'admin' ? 'w-full min-w-0' : ''}`}
                  style={gridStyle}
                >
                  <div className={`${bodyCell} border-l border-[#155e75]/80 ${lead}`} role="cell" data-label={t('packageInvoiceNumber')}>
                    <div className={scope === 'admin' ? 'min-w-0 overflow-hidden' : 'min-w-0'}>
                      <div className="whitespace-nowrap font-mono font-bold text-cyan-200">{row.invoiceNumber}</div>
                      {(() => {
                        const usage = invoiceAllocations.find((item) => item.invoiceNumber === row.invoiceNumber);
                        const spent = usage?.spent ?? 0;
                        const credits = usage?.credits || row.credits;
                        const count = usage
                          ? usage.orders.filter((order) => !order.cancelled && !order.manual).length
                          : 0;
                        return (
                          <button
                            type="button"
                            title={t('packageInvoiceUsageHint')}
                            className="cursor-pointer whitespace-nowrap text-left font-mono text-[11px] leading-tight text-slate-300 underline-offset-2 transition-colors hover:text-cyan-200 hover:underline"
                            onClick={(event) => {
                              event.stopPropagation();
                              if (invoiceAllocationsReady) setUsageInvoice(row.invoiceNumber);
                            }}
                          >
                            {invoiceAllocationsReady
                              ? t('packageInvoiceUsage', { spent, credits, count })
                              : t('packageInvoiceUsageLoadFailed')}
                          </button>
                        );
                      })()}
                    </div>
                  </div>
                  <div className={`${bodyCell} whitespace-nowrap text-slate-300 ${tone}${scope === 'admin' ? ' justify-center text-center' : ''}`} role="cell" data-label={t('packageInvoiceDate')}>{when(row.issuedAt)}</div>
                  {scope === 'admin' ? (
                    <div className={`${bodyCell} truncate ${tone}`} role="cell" data-label={t('packageInvoiceClient')} title={row.accountEmail}>
                      {(clientNames[row.userId] || '').trim() || row.company || row.accountName || row.accountEmail || '—'}
                    </div>
                  ) : null}
                  <div className={`${bodyCell}${scope === 'admin' ? ' !p-0' : ' !bg-emerald-500/15'} ${tone}`} role="cell" data-label={t('packageInvoiceCredits')}>
                    {scope === 'admin' ? (
                      <span className="flex flex-1 items-center self-stretch whitespace-nowrap bg-emerald-500/15 px-2 text-sm font-bold leading-none text-emerald-400">
                        {creditsBadge(row.credits, true)}
                      </span>
                    ) : (
                      <span className="whitespace-nowrap text-sm font-bold text-emerald-400">
                        {creditsBadge(row.credits, true)}
                      </span>
                    )}
                  </div>
                  <div className={`${bodyCell} whitespace-nowrap tabular-nums ${tone}`} role="cell" data-label={t('packageInvoiceAmount')}>{money(row.amount, language)}</div>
                  {scope === 'admin' ? (
                    <div className={`${bodyCell} whitespace-nowrap tabular-nums text-[#fde047] ${tone}`} role="cell" data-label={t('packageInvoiceStripeFee')}>
                      {linkedFee ? money(linkedFee.fee, language) : '—'}
                    </div>
                  ) : null}
                  {scope === 'admin' ? (
                    <div className={`${bodyCell} whitespace-nowrap tabular-nums text-[#86efac] ${tone}`} role="cell" data-label={t('packageInvoiceNetAmount')}>
                      {linkedFee ? money(linkedFee.net, language) : '—'}
                    </div>
                  ) : null}
                  <div className={scope === 'admin' ? `flex min-h-8 min-w-0 items-center self-stretch border-b border-r border-[#155e75]/80 p-0 text-sm leading-none ${tone}` : `${bodyCell} justify-center ${tone}`} role="cell" data-label={t('packageInvoiceActions')}>
                    <div className={scope === 'admin' ? 'invoice-action-row flex h-8 min-h-8 w-max max-w-full shrink-0 items-center justify-start gap-0' : 'flex justify-center gap-2'}>
                      <button
                        type="button"
                        disabled={busyId === row.id}
                        onClick={() => void openFile(row, 'view')}
                        className={`invoice-action-breathe-cyan inline-flex items-center rounded-md border border-[#06b6d4] bg-[rgba(6,182,212,0.14)] px-3 text-xs font-bold text-[#00eaff] shadow-[0_0_16px_rgba(6,182,212,0.38)] transition-[background-color,border-color,color] duration-200 hover:border-[#00eaff] hover:bg-[rgba(6,182,212,0.26)] disabled:opacity-50 ${scope === 'admin' ? 'h-8 py-0 leading-none' : 'h-8'}`}
                      >
                        {t('packageInvoiceView')}
                      </button>
                      <button
                        type="button"
                        disabled={busyId === row.id}
                        onClick={() => void openFile(row, 'download')}
                        className={`invoice-action-breathe-green inline-flex items-center rounded-md bg-[rgba(34,197,94,0.14)] px-3 text-xs font-bold text-[#4ade80] shadow-[inset_0_0_0_1px_#22c55e,0_0_16px_rgba(34,197,94,0.38)] transition-[background-color,color] duration-200 hover:bg-[rgba(34,197,94,0.26)] disabled:opacity-50 ${scope === 'admin' ? 'h-8 py-0 leading-none' : 'h-8'}`}
                      >
                        {t('packageInvoiceDownload')}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
      {scope === 'client' && accountingOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-xl border border-[rgba(0,242,255,0.4)] bg-[#070b10] p-5 shadow-[0_0_28px_rgba(0,242,255,0.16)]">
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 className="flex items-center gap-2 text-xl font-bold text-foreground">
                <FileText className="h-6 w-6 text-primary" />
                {t('accountingExport')}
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
                ['from', 'accountingExportFrom', exportFrom, 'left-0'],
                ['to', 'accountingExportTo', exportTo, 'right-0'],
              ] as const).map(([key, label, value, align]) => (
                <div key={key} className="relative" data-accounting-date>
                  <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t(label)}</span>
                  <button
                    type="button"
                    onClick={() => setExportCalendar((current) => (current === key ? null : key))}
                    className="flex h-[42px] w-full items-center justify-between rounded-lg border border-primary/60 bg-transparent px-3 text-base text-foreground shadow-[0_0_14px_rgba(0,242,255,0.28)] focus:border-primary focus:outline-none"
                  >
                    <span>{value ? `${value.slice(8, 10)}. ${value.slice(5, 7)}. ${value.slice(0, 4)}` : t('accountingExportPickDate')}</span>
                    <CalendarDays className="h-4 w-4 text-[#00eaff]" />
                  </button>
                  {exportCalendar === key && (
                    <div className={`absolute top-[calc(100%+6px)] z-30 ${align}`}>
                      <DayPicker
                        mode="single"
                        locale={language === 'en' ? enGB : sk}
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
                ['month', 'accountingExportThisMonth'],
                ['last', 'accountingExportLastMonth'],
                ['year', 'accountingExportFullYear'],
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
                  {t(label)}
                </button>
              ))}
            </div>
            <p className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-semibold tracking-wide text-muted-foreground">
              <span>{t('accountingExportInvoices')}: <span className="text-foreground">{exportCounts ? exportCounts.invoices : '…'}</span></span>
              <span>{t('accountingExportCredits')}: <span className="text-foreground">{exportCounts ? exportCounts.credits : '…'}</span></span>
              <span>{t('accountingExportTotal')}: <span className="text-primary">{exportCounts ? t('accountingExportPdfCount', { count: exportCounts.total }) : '…'}</span></span>
            </p>
            <div className="mt-3 flex items-center gap-4">
              <button
                type="button"
                onClick={closeAccounting}
                className="inline-flex h-12 shrink-0 items-center justify-center rounded-lg border border-primary bg-primary/20 px-5 text-sm font-semibold text-primary shadow-[0_0_18px_rgba(0,242,255,0.45)] transition-all duration-200 hover:border-[#00f2ff] hover:bg-primary/30 hover:shadow-[0_0_26px_rgba(0,242,255,0.72)]"
              >
                {t('accountingExportCancel')}
              </button>
              <button
                type="button"
                onClick={() => void downloadAccountingZip()}
                disabled={exportBusy || !exportCounts || exportCounts.total === 0}
                className={`inline-flex h-12 min-w-0 flex-1 items-center justify-center gap-2 rounded-lg border border-green-400 bg-green-500/20 text-base font-bold uppercase tracking-wide text-green-400 shadow-[0_0_18px_rgba(74,222,128,0.45)] transition-all duration-200 hover:border-green-300 hover:bg-green-500/30 hover:shadow-[0_0_26px_rgba(74,222,128,0.72)] disabled:opacity-60 ${exportBusy ? 'cursor-wait' : 'disabled:cursor-not-allowed'}`}
              >
                <Download className="h-5 w-5" />
                {exportBusy ? t('accountingExportBusy') : t('accountingExportDownload')}
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {preview ? <PdfCanvasPreview preview={preview} onClose={() => setPreview(null)} /> : null}
      <Dialog open={Boolean(usageInvoice)} onOpenChange={(open) => { if (!open) setUsageInvoice(null); }}>
        <DialogContent className="max-w-lg border-cyan-400/40 bg-[#0b1929] text-slate-100">
          <DialogHeader>
            <DialogTitle>{t('packageInvoiceUsageTitle', { number: usageInvoice || '' })}</DialogTitle>
            <DialogDescription className="text-slate-300">
              {invoiceAllocationsReady
                ? t('packageInvoiceUsageRemaining', {
                  remaining: invoiceAllocations.find((item) => item.invoiceNumber === usageInvoice)?.remaining ?? 0,
                })
                : t('packageInvoiceUsageLoadFailed')}
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-72 space-y-2 overflow-auto text-sm">
            {!invoiceAllocationsReady ? (
              <p className="text-slate-400">{t('packageInvoiceUsageLoadFailed')}</p>
            ) : (invoiceAllocations.find((item) => item.invoiceNumber === usageInvoice)?.orders ?? []).length === 0 ? (
              <p className="text-slate-400">{t('packageInvoiceUsageEmpty')}</p>
            ) : (
              (invoiceAllocations.find((item) => item.invoiceNumber === usageInvoice)?.orders ?? []).map((order) => (
                <div key={order.orderId} className="flex items-center justify-between gap-3 font-mono text-[12px]">
                  <span>
                    {order.manual
                      ? t('packageInvoiceUsageManual')
                      : `${order.displayNumber}${order.cancelled ? ` - ${t('packageInvoiceUsageCancelled')}` : ''}`}
                  </span>
                  <span>{order.cancelled ? 0 : order.credits} {language === 'en' ? 'CR' : 'KR'}</span>
                </div>
              ))
            )}
          </div>
        </DialogContent>
      </Dialog>
    </section>
  );
};

export default CreditPackageInvoices;
