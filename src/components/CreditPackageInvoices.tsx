import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Trash2 } from 'lucide-react';
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { toast } from 'sonner';
import { useLanguage } from '@/i18n/LanguageContext';
import { CLIENT_PROFILE_UPDATED_EVENT, CLIENT_PROFILE_UPDATED_KEY, loadBillingByUserId, orderDisplayName } from '@/lib/clientProfile';
import {
  CREDIT_INVOICES_REFRESH_KEY,
  creditPackageInvoiceFile,
  deleteTestCreditPackageInvoice,
  isDeletableTestCreditInvoice,
  loadCreditPackageInvoices,
  type CreditPackageInvoice,
} from '@/lib/creditPackageInvoices';
import { saveOwnCreditPackageInvoices } from '@/lib/orderInvoice';
import { supabase } from '@/lib/supabase';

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

const money = (value: number, language: string) =>
  `${value.toLocaleString(language === 'en' ? 'en-GB' : 'sk-SK', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} €`;

const when = (value: string, language: string) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString(language === 'en' ? 'en-GB' : 'sk-SK', {
    timeZone: 'Europe/Bratislava',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const creditsBadge = (value: number) => {
  const rounded = Math.round(value);
  const label = Math.abs(value - rounded) < 0.001 ? String(rounded) : value.toLocaleString('sk-SK');
  return `+${label} kr.`;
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
  const [pendingDelete, setPendingDelete] = useState<CreditPackageInvoice | null>(null);
  const [exportBusy, setExportBusy] = useState(false);
  const [clientNames, setClientNames] = useState<Record<string, string>>({});
  const listRef = useRef<HTMLDivElement>(null);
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

  const canDelete = (row: CreditPackageInvoice) =>
    isDeletableTestCreditInvoice(clientNames[row.userId] || '');

  const reload = () => {
    const request = ++listRequest.current;
    loadCreditPackageInvoices()
      .then(async (list) => {
        if (request !== listRequest.current) return;
        setRows(list);
        await rememberClientNames(list);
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

  useEffect(() => {
    let active = true;
    const request = ++listRequest.current;
    loadCreditPackageInvoices()
      .then(async (list) => {
        if (!active || request !== listRequest.current) return;
        setRows(list);
        await rememberClientNames(list);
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

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return rows;
    return rows.filter((row) => [
      row.invoiceNumber,
      when(row.issuedAt, language),
      row.company,
      row.accountName,
      row.accountEmail,
      String(row.credits),
      money(row.amount, language),
      row.topupRef,
    ].join(' ').toLowerCase().includes(needle));
  }, [language, query, rows]);

  const openFile = async (row: CreditPackageInvoice, mode: 'view' | 'download') => {
    if (busyId) return;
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

  const saveOwnDocuments = async () => {
    if (scope !== 'client' || exportBusy || busyId) return;
    setExportBusy(true);
    try {
      const { data, error } = await supabase.auth.getUser();
      const userId = data.user?.id || '';
      if (error || !userId) throw new Error('NOT_AUTHENTICATED');
      const count = await saveOwnCreditPackageInvoices(rows, userId, language);
      if (!count) toast.warning(t('packageInvoiceExportEmpty'));
      else toast.success(t('packageInvoiceExportDone', { count }));
    } catch {
      toast.error(t('packageInvoiceExportFailed'));
    } finally {
      setExportBusy(false);
    }
  };

  const confirmDelete = async () => {
    const row = pendingDelete;
    if (!row || busyId || scope !== 'admin' || !canDelete(row)) return;
    setBusyId(row.id);
    try {
      await deleteTestCreditPackageInvoice(row.id);
      setPendingDelete(null);
      toast.success(t('packageInvoiceDeleted', { number: row.invoiceNumber }));
      if (selectedKey === (row.id || row.invoiceNumber)) setSelectedKey('');
      const request = ++listRequest.current;
      const list = await loadCreditPackageInvoices();
      if (request !== listRequest.current) return;
      setRows(list);
    } catch {
      toast.error(t('packageInvoiceDeleteFailed'));
    } finally {
      setBusyId('');
    }
  };

  const columns = scope === 'admin'
    ? 'minmax(0,max(0px,calc((100% - 18.5rem) * 25 / 97))) minmax(0,max(0px,calc((100% - 18.5rem) * 21 / 97))) minmax(0,1fr) minmax(0,max(0px,calc((100% - 18.5rem) * 14 / 97))) minmax(0,max(0px,calc((100% - 18.5rem) * 14 / 97))) 14.25rem'
    : 'minmax(0,1.45fr) minmax(0,1.15fr) minmax(0,0.75fr) minmax(0,0.75fr) 15.5rem';
  const gridStyle = { gridTemplateColumns: columns };
  const headCell = 'flex min-w-0 items-center border-y-2 border-[#22d3ee] border-r border-[#155e75] bg-[#0b1929] px-2 py-3 text-sm font-bold uppercase tracking-wide text-[#fef08a]';
  const bodyCell = 'flex min-w-0 items-center border-b border-r border-[#155e75]/80 px-2 py-[3px] text-sm';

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
    <section className={`rounded-xl border border-primary/45 bg-[#050910] p-3 shadow-[0_0_28px_rgba(0,242,255,0.14)] ${scope === 'client' ? 'flex min-h-0 flex-1 flex-col' : ''}`}>
      <div className="flex shrink-0 flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <h2 className={`text-sm font-bold uppercase tracking-[0.12em] ${scope === 'client' ? 'border-b border-[#22d3ee] pb-1 text-[#22d3ee]' : 'text-[#5eead4]'}`}>{t('packageInvoicesTitle')}</h2>
        {headerAction ? (
          <div className="flex w-full min-w-0 flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('packageInvoiceSearch')}
              className="h-8 w-full rounded-md border border-primary/40 bg-black/70 px-2.5 text-sm text-white shadow-[0_0_12px_rgba(0,242,255,0.12)] placeholder:text-slate-500 focus:border-cyan-300/70 focus:outline-none sm:max-w-xs"
            />
            {headerAction}
          </div>
        ) : (
          <div className="flex w-full min-w-0 flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('packageInvoiceSearch')}
              className="h-8 w-full shrink-0 rounded-md border border-primary/40 bg-black/70 px-2.5 text-sm text-white shadow-[0_0_12px_rgba(0,242,255,0.12)] placeholder:text-slate-500 focus:border-cyan-300/70 focus:outline-none sm:w-80 sm:max-w-xs"
            />
            {scope === 'client' ? (
              <button
                type="button"
                disabled={exportBusy || loading || rows.length === 0}
                onClick={() => void saveOwnDocuments()}
                className={`inline-flex h-8 shrink-0 items-center rounded-md border border-[#06b6d4] bg-[rgba(6,182,212,0.14)] px-3 text-sm font-bold text-[#00eaff] shadow-[0_0_16px_rgba(6,182,212,0.38)] transition-[background-color,border-color,color] duration-200 hover:border-[#00eaff] hover:bg-[rgba(6,182,212,0.26)] disabled:opacity-50 ${exportBusy ? 'cursor-wait' : 'disabled:cursor-not-allowed'}`}
              >
                {exportBusy ? t('packageInvoiceExportBusy') : t('packageInvoiceExport')}
              </button>
            ) : null}
          </div>
        )}
      </div>
      {loading ? (
        <p className="mt-3 text-sm text-slate-400">{t('statusLoading')}</p>
      ) : visible.length === 0 ? (
        <p className="mt-3 text-sm text-slate-400">{t('packageInvoicesEmpty')}</p>
      ) : (
        <div className={`mt-3 flex min-h-0 flex-col ${scope === 'client' ? 'flex-1' : ''}`} role="table">
          <div className="shrink-0" style={{ paddingRight: scrollbarWidth }}>
            <div className="grid" style={gridStyle} role="row">
              <div className={headCell} role="columnheader">{t('packageInvoiceNumber')}</div>
              <div className={headCell} role="columnheader">{t('packageInvoiceDate')}</div>
              {scope === 'admin' ? <div className={headCell} role="columnheader">{t('packageInvoiceClient')}</div> : null}
              <div className={headCell} role="columnheader">{t('packageInvoiceCredits')}</div>
              <div className={headCell} role="columnheader">{t('packageInvoiceAmount')}</div>
              <div className={`${headCell} justify-center text-center`} role="columnheader">{t('packageInvoiceActions')}</div>
            </div>
          </div>
          <div
            ref={listRef}
            className={`invoice-doc-scroll min-h-0 ${scope === 'client' ? 'flex-1' : 'max-h-[min(70vh,36rem)]'}`}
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
              return (
                <div
                  key={key}
                  role="row"
                  onClick={() => setSelectedKey(key)}
                  aria-selected={selected}
                  className="group grid cursor-pointer text-slate-100"
                  style={gridStyle}
                >
                  <div className={`${bodyCell} font-mono font-bold text-cyan-200 ${lead}`} role="cell">{row.invoiceNumber}</div>
                  <div className={`${bodyCell} whitespace-nowrap text-slate-300 ${tone}`} role="cell">{when(row.issuedAt, language)}</div>
                  {scope === 'admin' ? (
                    <div className={`${bodyCell} truncate ${tone}`} role="cell" title={row.accountEmail}>
                      {(clientNames[row.userId] || '').trim() || row.company || row.accountName || row.accountEmail || '—'}
                    </div>
                  ) : null}
                  <div className={`${bodyCell} ${tone}`} role="cell">
                    <span className="inline-flex rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs font-bold text-emerald-400">
                      {creditsBadge(row.credits)}
                    </span>
                  </div>
                  <div className={`${bodyCell} whitespace-nowrap tabular-nums ${tone}`} role="cell">{money(row.amount, language)}</div>
                  <div className={`${bodyCell} justify-center ${tone}`} role="cell">
                    <div className="flex justify-center gap-2">
                      <button
                        type="button"
                        disabled={busyId === row.id}
                        onClick={() => void openFile(row, 'view')}
                        className="invoice-action-breathe-cyan inline-flex h-8 items-center rounded-md border border-[#06b6d4] bg-[rgba(6,182,212,0.14)] px-3 text-xs font-bold text-[#00eaff] shadow-[0_0_16px_rgba(6,182,212,0.38)] transition-[background-color,border-color,color] duration-200 hover:border-[#00eaff] hover:bg-[rgba(6,182,212,0.26)] disabled:opacity-50"
                      >
                        {t('packageInvoiceView')}
                      </button>
                      <button
                        type="button"
                        disabled={busyId === row.id}
                        onClick={() => void openFile(row, 'download')}
                        className="invoice-action-breathe-green inline-flex h-8 items-center rounded-md bg-[rgba(34,197,94,0.14)] px-3 text-xs font-bold text-[#4ade80] shadow-[inset_0_0_0_1px_#22c55e,0_0_16px_rgba(34,197,94,0.38)] transition-[background-color,color] duration-200 hover:bg-[rgba(34,197,94,0.26)] disabled:opacity-50"
                      >
                        {t('packageInvoiceDownload')}
                      </button>
                      {scope === 'admin' && canDelete(row) ? (
                        <button
                          type="button"
                          disabled={busyId === row.id}
                          onClick={(event) => {
                            event.stopPropagation();
                            setPendingDelete(row);
                          }}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-rose-400/50 bg-rose-950/40 text-xs text-rose-200 hover:bg-rose-900/50 disabled:opacity-50"
                          aria-label={t('packageInvoiceDelete')}
                          title={t('packageInvoiceDelete')}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      ) : null}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
      {preview ? <PdfCanvasPreview preview={preview} onClose={() => setPreview(null)} /> : null}
      {pendingDelete ? (
        <div className="fixed inset-0 z-[95] flex items-center justify-center bg-black/80 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-test-invoice-title"
            className="w-full max-w-md rounded-xl border border-rose-400/75 bg-[#140c10] p-4 shadow-[0_0_32px_rgba(244,63,94,0.46),inset_0_0_22px_rgba(244,63,94,0.1)]"
          >
            <h3 id="delete-test-invoice-title" className="text-sm font-bold text-rose-100">{t('packageInvoiceDeleteTitle')}</h3>
            <p className="mt-2 text-sm text-slate-200">{t('packageInvoiceDeleteConfirm', { number: pendingDelete.invoiceNumber })}</p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={Boolean(busyId)}
                onClick={() => setPendingDelete(null)}
                className="invoice-delete-cancel-breathe inline-flex h-8 items-center rounded-md border border-green-400 bg-green-500/20 px-3 text-xs font-bold text-green-300 shadow-[0_0_14px_rgba(74,222,128,0.42)] transition-[background-color,border-color,color] duration-200 hover:border-green-200 hover:bg-green-500/30 hover:text-green-200 disabled:opacity-50"
              >
                {t('packageInvoiceDeleteCancel')}
              </button>
              <button
                type="button"
                disabled={Boolean(busyId)}
                onClick={() => void confirmDelete()}
                className="invoice-delete-confirm-breathe inline-flex h-8 items-center rounded-md border border-rose-400 bg-rose-500/20 px-3 text-xs font-bold text-rose-200 shadow-[0_0_14px_rgba(244,63,94,0.4)] transition-[background-color,border-color,color] duration-200 hover:border-rose-200 hover:bg-rose-500/30 hover:text-rose-100 disabled:opacity-50"
              >
                {t('packageInvoiceDelete')}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
};

export default CreditPackageInvoices;
