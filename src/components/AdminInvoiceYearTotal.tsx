import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CREDIT_INVOICES_REFRESH_KEY,
  creditInvoiceIssuedDay,
  loadCreditPackageInvoices,
} from '@/lib/creditPackageInvoices';
import { supabase } from '@/lib/supabase';

const calendarYear = (date = new Date()) => {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Bratislava',
    year: 'numeric',
  }).formatToParts(date);
  const year = Number(parts.find((part) => part.type === 'year')?.value);
  return Number.isInteger(year) && year > 0 ? year : date.getFullYear();
};

const issuedYear = (issuedAt: string) => {
  const day = creditInvoiceIssuedDay(issuedAt);
  const year = Number(day.slice(0, 4));
  return Number.isInteger(year) && year > 0 ? year : null;
};

const formatEuro = (value: number) =>
  `${value.toLocaleString('sk-SK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;

type AdminInvoiceYearTotalProps = {
  reloadKey?: number;
};

const AdminInvoiceYearTotal = ({ reloadKey = 0 }: AdminInvoiceYearTotalProps) => {
  const currentYear = calendarYear();
  const [selectedYear, setSelectedYear] = useState(currentYear);
  const [totals, setTotals] = useState<Map<number, number>>(() => new Map());
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      void loadCreditPackageInvoices()
        .then((rows) => {
          if (cancelled) return;
          const next = new Map<number, number>();
          for (const row of rows) {
            const year = issuedYear(row.issuedAt);
            if (!year) continue;
            next.set(year, Math.round(((next.get(year) ?? 0) + row.amount) * 100) / 100);
          }
          setTotals(next);
        })
        .catch(() => {
          /* the invoices tab already reports a failed load */
        });
    };
    load();
    const onStorage = (event: StorageEvent) => {
      if (event.key === CREDIT_INVOICES_REFRESH_KEY) load();
    };
    window.addEventListener('storage', onStorage);
    const channel = supabase
      .channel(`admin-invoice-year-total-${crypto.randomUUID()}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'credit_topups' }, load)
      .subscribe();
    return () => {
      cancelled = true;
      window.removeEventListener('storage', onStorage);
      void supabase.removeChannel(channel);
    };
  }, [reloadKey]);

  const years = useMemo(() => {
    const values = new Set<number>([currentYear]);
    for (const year of totals.keys()) values.add(year);
    return [...values].sort((left, right) => right - left);
  }, [currentYear, totals]);

  useEffect(() => {
    if (!years.includes(selectedYear)) setSelectedYear(currentYear);
  }, [currentYear, selectedYear, years]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('pointerdown', onPointer);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const total = totals.get(selectedYear) ?? 0;

  return (
    <div ref={menuRef} className="relative ml-auto shrink-0">
      <div className="rounded-md bg-gradient-to-r from-[#f5b731] via-[#38e59d] to-[#00d4ff] p-px">
        <div className="relative flex items-center gap-2.5 rounded-[5px] bg-[#071018] px-2.5 py-1.5">
          <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r from-[#f5b731] via-[#ffe082] to-[#00d4ff]" />
          <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#f5b731] shadow-[0_0_8px_#ffe082]" />
          <div className="min-w-0">
            <p className="whitespace-nowrap text-xs font-extrabold uppercase tracking-wide text-[#ffe082]">Celková suma · {selectedYear}</p>
            <p className="mt-1 whitespace-nowrap text-lg font-black leading-none tabular-nums text-[#00d4ff]">{formatEuro(total)}</p>
          </div>
          <div className="relative shrink-0">
            <button
              type="button"
              aria-haspopup="listbox"
              aria-expanded={open}
              aria-label={`Rok ${selectedYear}`}
              onClick={() => setOpen((value) => !value)}
              className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded border border-[#f5b731]/55 bg-black/35 px-2 text-xs font-bold uppercase tracking-wide text-[#ffe082] transition-colors hover:bg-[#f5b731]/15 focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#ffe082]"
            >
              <span className="tabular-nums">Rok {selectedYear}</span>
              <svg
                viewBox="0 0 12 12"
                aria-hidden="true"
                className={`h-3 w-3 shrink-0 text-[#ffe082] transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
              >
                <path d="M2.2 4.2 L6 8.2 L9.8 4.2" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
            {open ? (
              <div
                role="listbox"
                aria-label="Kalendárny rok"
                data-menu-scroll=""
                className="absolute -right-1 top-[calc(100%+4px)] z-50 max-h-60 w-[calc(100%+0.85rem)] overflow-y-auto rounded-md border border-[#f5b731]/45 bg-[#071018] py-1 shadow-[0_12px_32px_rgba(0,0,0,0.55)]"
              >
          {years.map((year) => {
            const active = year === selectedYear;
            return (
              <button
                key={year}
                type="button"
                role="option"
                aria-selected={active}
                onClick={() => {
                  setSelectedYear(year);
                  setOpen(false);
                }}
                className={`block w-full whitespace-nowrap px-3 py-1.5 text-left text-sm font-semibold uppercase tracking-wide transition-colors focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#ffe082] ${active ? 'bg-[#f5b731]/20 text-[#ffe082]' : 'text-[#ffe082]/80 hover:bg-[#ffe082]/12 hover:text-[#ffe082]'}`}
              >
                Rok {year}
              </button>
            );
          })}
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
};

export default AdminInvoiceYearTotal;
