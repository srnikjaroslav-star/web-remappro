import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import {
  fromDatetimeLocal,
  moderationMail,
  toDatetimeLocal,
  type ModerationMode,
  type ModerationScope,
} from '@/lib/accountModeration';
import { saveClientModeration } from '@/lib/clientProfile';
import { clientRecordName } from '@/lib/profileName';
import { supabase } from '@/lib/supabase';

type ModerationClient = {
  id: string;
  email: string;
  name: string;
  company?: string;
  closed?: boolean;
  moderationStatus: ModerationMode;
  moderationUntil: string | null;
  moderationScope: ModerationScope | null;
  moderationReason: string;
  language?: 'SK' | 'EN';
};

type ClientModerationDialogProps = {
  client: ModerationClient;
  onClose: () => void;
  onSaved: (next: ModerationClient) => void;
};

const protectedAdminAccount = (client: { id: string; email: string }, selfId: string) => {
  const email = client.email.trim().toLowerCase();
  const configured = String(import.meta.env.VITE_ADMIN_EMAIL ?? '').trim().toLowerCase();
  if (email === 'info@remappro.eu') return true;
  if (configured && email === configured) return true;
  return Boolean(selfId) && client.id === selfId;
};

const modeOf = (client: ModerationClient): ModerationMode => {
  if (client.closed || client.moderationStatus === 'closed') return 'closed';
  if (client.moderationStatus === 'limited') {
    const until = Date.parse(client.moderationUntil ?? '');
    if (Number.isFinite(until) && until > Date.now()) return 'limited';
  }
  return 'active';
};

const defaultUntil = () => {
  const date = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

const glowFor = (mode: ModerationMode) => {
  if (mode === 'closed') return 'border-red-400/80 shadow-[0_0_28px_rgba(248,113,113,0.38)]';
  if (mode === 'limited') return 'border-amber-300/80 shadow-[0_0_28px_rgba(252,211,77,0.34)]';
  return 'border-emerald-400/80 shadow-[0_0_28px_rgba(52,211,153,0.34)]';
};

const modeButton = (active: boolean, tone: 'green' | 'yellow' | 'red') => {
  const palette = tone === 'green'
    ? 'border-emerald-400/80 text-emerald-200 shadow-[0_0_12px_rgba(52,211,153,0.28)] hover:shadow-[0_0_18px_rgba(52,211,153,0.55)]'
    : tone === 'yellow'
      ? 'border-amber-300/80 text-amber-100 shadow-[0_0_12px_rgba(252,211,77,0.28)] hover:shadow-[0_0_18px_rgba(252,211,77,0.55)]'
      : 'border-red-400/80 text-red-200 shadow-[0_0_12px_rgba(248,113,113,0.28)] hover:shadow-[0_0_18px_rgba(248,113,113,0.55)]';
  const filled = tone === 'green'
    ? 'bg-emerald-500/20'
    : tone === 'yellow'
      ? 'bg-amber-400/15'
      : 'bg-red-500/20';
  return `inline-flex h-9 min-w-0 items-center justify-center overflow-hidden text-ellipsis whitespace-nowrap rounded-md border px-1.5 text-sm font-bold uppercase tracking-wide transition-shadow ${palette} ${active ? filled : 'bg-transparent'}`;
};

const fieldClass = 'h-9 w-full rounded-md border border-white/15 bg-[#0a192f] px-3 text-sm text-white focus:border-primary focus:outline-none';
const yellowField = 'h-9 rounded-md border border-[rgba(250,204,21,0.55)] bg-[#141406] px-3 text-sm text-[#fde047] outline-none focus:border-[rgba(250,204,21,0.65)]';
const MONTHS = ['január', 'február', 'marec', 'apríl', 'máj', 'jún', 'júl', 'august', 'september', 'október', 'november', 'december'];
const WEEKDAYS = ['Po', 'Ut', 'St', 'Št', 'Pi', 'So', 'Ne'];

const monthCells = (year: number, month: number) => {
  const first = new Date(year, month, 1);
  const offset = (first.getDay() + 6) % 7;
  const count = new Date(year, month + 1, 0).getDate();
  const cells: Array<number | null> = Array.from({ length: offset }, () => null);
  for (let day = 1; day <= count; day += 1) cells.push(day);
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
};

const padPart = (part: number) => String(part).padStart(2, '0');
const HOURS = Array.from({ length: 24 }, (_, hour) => padPart(hour));
const MINUTES = Array.from({ length: 60 }, (_, minute) => padPart(minute));

const ClientModerationDialog = ({ client, onClose, onSaved }: ClientModerationDialogProps) => {
  const [mode, setMode] = useState<ModerationMode>(modeOf(client));
  const [untilLocal, setUntilLocal] = useState(toDatetimeLocal(client.moderationUntil) || defaultUntil());
  const [scope, setScope] = useState<ModerationScope>(client.moderationScope ?? 'orders');
  const [reason, setReason] = useState(client.moderationReason);
  const [notify, setNotify] = useState(false);
  const [scopeOpen, setScopeOpen] = useState(false);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [timeMenu, setTimeMenu] = useState<'hour' | 'minute' | null>(null);
  const [saving, setSaving] = useState(false);
  const [selfId, setSelfId] = useState('');
  const scopeBox = useRef<HTMLDivElement>(null);
  const calendarBox = useRef<HTMLDivElement>(null);
  const initialDate = (toDatetimeLocal(client.moderationUntil) || defaultUntil()).slice(0, 10);
  const [visibleMonth, setVisibleMonth] = useState(() => {
    const parsed = new Date(`${initialDate}T12:00:00`);
    return { year: parsed.getFullYear(), month: parsed.getMonth() };
  });

  useEffect(() => {
    let active = true;
    void supabase.auth.getUser().then(({ data }) => {
      if (active) setSelfId(data.user?.id ?? '');
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!scopeOpen && !calendarOpen && !timeMenu) return;
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (scopeOpen && !scopeBox.current?.contains(target)) setScopeOpen(false);
      if ((calendarOpen || timeMenu) && !calendarBox.current?.contains(target)) {
        setCalendarOpen(false);
        setTimeMenu(null);
      }
    };
    window.addEventListener('pointerdown', onPointer);
    return () => window.removeEventListener('pointerdown', onPointer);
  }, [scopeOpen, calendarOpen, timeMenu]);

  const datePart = untilLocal.slice(0, 10);
  const timePart = untilLocal.slice(11, 16) || '12:00';
  const [pickedYear, pickedMonth, pickedDay] = datePart.split('-').map((part) => Number(part));
  const dateLabel = Number.isFinite(pickedDay) ? `${padPart(pickedDay)}. ${padPart(pickedMonth)}. ${pickedYear}` : 'Vybrať dátum';
  const untilIso = fromDatetimeLocal(untilLocal);
  const mail = moderationMail({
    mode,
    until: untilIso,
    scope,
    reason,
    language: client.language,
  });
  const scopeLabel = scope === 'orders_credits' ? 'Objednávky a kredity' : 'Objednávky';
  const label = clientRecordName(client);
  const protectedAdmin = protectedAdminAccount(client, selfId);

  const save = async () => {
    if (saving) return;
    if (mode === 'closed' && protectedAdmin) {
      toast.error('Hlavný administrátorský účet nie je možné zrušiť.');
      return;
    }
    if (mode === 'limited' && (!untilIso || Date.parse(untilIso) <= Date.now())) {
      toast.error('Zadajte budúci dátum a čas obmedzenia.');
      return;
    }
    setSaving(true);
    const saved = await saveClientModeration({
      userId: client.id,
      status: mode,
      until: mode === 'limited' ? untilIso : null,
      scope: mode === 'limited' ? scope : null,
      reason,
      notify,
    });
    setSaving(false);
    if (!saved.ok) {
      const detail = saved.code === 'INVALID'
        ? 'Skontrolujte dátum a rozsah blokácie.'
        : saved.code === 'NOT_FOUND'
          ? 'Účet klienta sa v evidencii nenašiel.'
          : saved.code === 'FORBIDDEN'
            ? 'Na uloženie nastavenia nemáte oprávnenie.'
            : saved.code === 'INVALID_AMOUNT'
              ? 'Server túto zmenu účtu zatiaľ nevie uložiť.'
              : saved.code === 'ADMIN_PROTECTED'
                ? 'Hlavný administrátorský účet nie je možné zrušiť.'
                : 'Nastavenie účtu sa nepodarilo uložiť.';
      toast.error(detail);
      return;
    }
    onSaved({
      ...client,
      closed: mode === 'closed',
      moderationStatus: mode,
      moderationUntil: mode === 'limited' ? untilIso : null,
      moderationScope: mode === 'limited' ? scope : null,
      moderationReason: reason.trim(),
    });
    if (notify && !saved.emailed) toast.error('Nastavenie je uložené, e-mail sa nepodarilo odoslať.');
    else toast.success(notify ? 'Nastavenie je uložené a e-mail odoslaný.' : 'Nastavenie účtu je uložené.');
    onClose();
  };

  return createPortal(
    <div className="admin-moderation-overlay fixed inset-0 z-[80] flex items-center justify-center overflow-y-auto bg-black/70 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="client-moderation-title"
        className={`admin-moderation-dialog flex w-[32rem] max-w-[calc(100vw-2rem)] flex-col rounded-xl border bg-[#070d16] p-4 ${glowFor(mode)}`}
      >
        <div className="mb-2 flex h-9 shrink-0 items-center justify-between gap-3">
          <h2 id="client-moderation-title" className="truncate text-lg font-black uppercase leading-none tracking-[0.14em] text-primary">Správa účtu</h2>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="Zavrieť"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-red-400/80 bg-red-500/10 text-xl leading-none text-red-300 shadow-[0_0_12px_rgba(248,113,113,0.45)] transition-shadow hover:border-red-300 hover:bg-red-500/20 hover:shadow-[0_0_18px_rgba(248,113,113,0.7)] disabled:opacity-60"
          >
            ×
          </button>
        </div>
        <div className="mb-2 h-[52px] shrink-0 overflow-hidden rounded-lg border border-white/10 bg-black/40 px-3 py-1.5">
          <p className="truncate text-sm font-semibold leading-5 text-cyan-400" title={label}>{label || '—'}</p>
          <p className="truncate text-sm font-medium leading-5 text-white" title={client.email}>{client.email || '—'}</p>
        </div>
        <div className="moderation-mode-grid grid h-9 shrink-0 grid-cols-3 gap-2">
          <button type="button" className={modeButton(mode === 'active', 'green')} onClick={() => { setMode('active'); setScopeOpen(false); setCalendarOpen(false); setTimeMenu(null); }}>Aktívny účet</button>
          <button type="button" className={modeButton(mode === 'limited', 'yellow')} onClick={() => setMode('limited')}>Čas. obmedzenie</button>
          <button
            type="button"
            disabled={protectedAdmin}
            title={protectedAdmin ? 'Hlavný admin účet nemožno zrušiť.' : undefined}
            className={`${modeButton(mode === 'closed', 'red')} disabled:cursor-not-allowed disabled:opacity-40`}
            onClick={() => { setMode('closed'); setScopeOpen(false); setCalendarOpen(false); setTimeMenu(null); }}
          >
            Zrušiť účet
          </button>
        </div>
        {protectedAdmin ? (
          <p className="mt-1 truncate text-[11px] font-semibold leading-4 text-red-200">Hlavný admin účet nemožno zrušiť.</p>
        ) : null}
        <div className={`mode-panel-slot relative mt-2 h-[116px] shrink-0 ${calendarOpen || timeMenu ? 'z-30' : ''}`}>
          {mode === 'active' ? (
            <p className="text-sm leading-5 text-emerald-100/90">Účet môže vytvárať objednávky a pracovať s kreditmi. Časové obmedzenie ani zrušenie sa nepoužije.</p>
          ) : null}
          {mode === 'closed' ? (
            <p className="text-sm leading-5 text-red-100/90">Účet sa zruší. Prihlásenie prestane fungovať a nové objednávky ani kredity nebude možné použiť. Rozpracované objednávky ostanú v evidencii.</p>
          ) : null}
          {mode === 'limited' ? (
            <div className="grid gap-1.5">
              <div ref={calendarBox} className="relative">
                <div className="moderation-time-grid grid grid-cols-[minmax(0,1fr)_5rem_5rem] gap-2">
                  <div className="min-w-0">
                    <span className="mb-0.5 block h-4 truncate text-[11px] font-semibold uppercase leading-4 tracking-wide text-[#fde047]">Dátum a čas obmedzenia</span>
                    <button
                      type="button"
                      aria-expanded={calendarOpen}
                      onClick={() => { setCalendarOpen((open) => !open); setScopeOpen(false); setTimeMenu(null); }}
                      className={`${yellowField} flex w-full items-center justify-between text-left`}
                    >
                      <span className="truncate">{dateLabel}</span>
                      <svg viewBox="0 0 20 20" className="h-4 w-4 shrink-0" aria-hidden="true">
                        <rect x="3" y="4.5" width="14" height="12" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
                        <path d="M3 8h14M7 3.5v3M13 3.5v3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                      </svg>
                    </button>
                  </div>
                  <div className="relative">
                    <span className="mb-0.5 flex h-4 items-center justify-center gap-0.5 whitespace-nowrap text-[11px] font-semibold uppercase leading-4 tracking-wide text-[#fde047]">
                      <svg viewBox="0 0 20 20" className="h-3 w-3 shrink-0" aria-hidden="true">
                        <circle cx="10" cy="10" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
                        <path d="M10 6.2V10.2H13.2" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                      </svg>
                      Hodina
                    </span>
                    <button
                      type="button"
                      aria-label="Hodina"
                      aria-expanded={timeMenu === 'hour'}
                      onClick={() => { setTimeMenu((open) => open === 'hour' ? null : 'hour'); setCalendarOpen(false); setScopeOpen(false); }}
                      className={`${yellowField} flex w-full items-center justify-center px-1`}
                    >
                      {(timePart.split(':')[0] || '12').padStart(2, '0')}
                    </button>
                    {timeMenu === 'hour' ? (
                      <div className="admin-time-menu absolute left-0 top-full z-30 mt-1 w-[11rem] rounded-md border border-[rgba(250,204,21,0.55)] bg-[#141406] p-2 shadow-[0_12px_28px_rgba(0,0,0,0.45)]">
                        <div className="mb-1.5 flex items-center gap-1.5 border-b border-[rgba(250,204,21,0.55)] pb-1.5 text-sm font-semibold leading-4 text-[#fde047]">
                          <svg viewBox="0 0 20 20" className="h-3.5 w-3.5 shrink-0" aria-hidden="true">
                            <circle cx="10" cy="10" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
                            <path d="M10 6.2V10.2H13.2" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                          </svg>
                          <span>Hodiny</span>
                        </div>
                        <div className="grid grid-cols-4 gap-1">
                          {HOURS.map((hour) => {
                            const picked = (timePart.split(':')[0] || '12').padStart(2, '0') === hour;
                            return (
                              <button
                                key={hour}
                                type="button"
                                onClick={() => {
                                  const minute = (timePart.split(':')[1] || '00').padStart(2, '0');
                                  setUntilLocal(`${datePart || initialDate}T${hour}:${minute}`);
                                  setTimeMenu(null);
                                }}
                                className={`h-7 rounded border text-sm ${picked ? 'border-[rgba(250,204,21,0.65)] bg-[rgba(250,204,21,0.45)] text-[#fde047]' : 'border-transparent text-[#fde047] hover:border-[rgba(250,204,21,0.45)] hover:bg-[rgba(250,204,21,0.16)]'}`}
                              >
                                {hour}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ) : null}
                  </div>
                  <div className="relative">
                    <span className="mb-0.5 flex h-4 items-center justify-center gap-0.5 whitespace-nowrap text-[11px] font-semibold uppercase leading-4 tracking-wide text-[#fde047]">
                      <svg viewBox="0 0 20 20" className="h-3 w-3 shrink-0" aria-hidden="true">
                        <circle cx="10" cy="10" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
                        <path d="M10 10.2V5.2" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                        <path d="M10 10.2H14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                      </svg>
                      Minúta
                    </span>
                    <button
                      type="button"
                      aria-label="Minúta"
                      aria-expanded={timeMenu === 'minute'}
                      onClick={() => { setTimeMenu((open) => open === 'minute' ? null : 'minute'); setCalendarOpen(false); setScopeOpen(false); }}
                      className={`${yellowField} flex w-full items-center justify-center px-1`}
                    >
                      {(timePart.split(':')[1] || '00').padStart(2, '0')}
                    </button>
                    {timeMenu === 'minute' ? (
                      <div className="admin-time-menu absolute right-0 top-full z-30 mt-1 w-[17.5rem] rounded-md border border-[rgba(250,204,21,0.55)] bg-[#141406] p-2 shadow-[0_12px_28px_rgba(0,0,0,0.45)]">
                        <div className="mb-1.5 flex items-center gap-1.5 border-b border-[rgba(250,204,21,0.55)] pb-1.5 text-sm font-semibold leading-4 text-[#fde047]">
                          <svg viewBox="0 0 20 20" className="h-3.5 w-3.5 shrink-0" aria-hidden="true">
                            <circle cx="10" cy="10" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
                            <path d="M10 10.2V5.2" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                            <path d="M10 10.2H14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                          </svg>
                          <span>Minúty</span>
                        </div>
                        <div className="grid grid-cols-10 gap-1">
                          {MINUTES.map((minute) => {
                            const picked = (timePart.split(':')[1] || '00').padStart(2, '0') === minute;
                            return (
                              <button
                                key={minute}
                                type="button"
                                onClick={() => {
                                  const hour = (timePart.split(':')[0] || '12').padStart(2, '0');
                                  setUntilLocal(`${datePart || initialDate}T${hour}:${minute}`);
                                  setTimeMenu(null);
                                }}
                                className={`h-7 rounded border text-sm ${picked ? 'border-[rgba(250,204,21,0.65)] bg-[rgba(250,204,21,0.45)] text-[#fde047]' : 'border-transparent text-[#fde047] hover:border-[rgba(250,204,21,0.45)] hover:bg-[rgba(250,204,21,0.16)]'}`}
                              >
                                {minute}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ) : null}
                  </div>
                </div>
                {calendarOpen ? (
                  <div className="admin-calendar-menu absolute left-0 top-full z-30 mt-1 w-[17.5rem] rounded-md border border-[rgba(250,204,21,0.55)] bg-[#141406] p-2 shadow-[0_12px_28px_rgba(0,0,0,0.45)]">
                    <div className="mb-2 flex h-8 items-center justify-between gap-2">
                      <button
                        type="button"
                        aria-label="Predchádzajúci mesiac"
                        onClick={() => setVisibleMonth((current) => current.month === 0 ? { year: current.year - 1, month: 11 } : { year: current.year, month: current.month - 1 })}
                        className="inline-flex h-7 w-7 items-center justify-center rounded border border-[rgba(250,204,21,0.45)] text-[#fde047] hover:bg-[rgba(250,204,21,0.16)]"
                      >
                        <svg viewBox="0 0 20 20" className="h-4 w-4" aria-hidden="true"><path d="M12 5 L7 10 L12 15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
                      </button>
                      <span className="text-sm font-semibold capitalize text-[#fde047]">{MONTHS[visibleMonth.month]} {visibleMonth.year}</span>
                      <button
                        type="button"
                        aria-label="Ďalší mesiac"
                        onClick={() => setVisibleMonth((current) => current.month === 11 ? { year: current.year + 1, month: 0 } : { year: current.year, month: current.month + 1 })}
                        className="inline-flex h-7 w-7 items-center justify-center rounded border border-[rgba(250,204,21,0.45)] text-[#fde047] hover:bg-[rgba(250,204,21,0.16)]"
                      >
                        <svg viewBox="0 0 20 20" className="h-4 w-4" aria-hidden="true"><path d="M8 5 L13 10 L8 15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
                      </button>
                    </div>
                    <div className="grid grid-cols-7 gap-1">
                      {WEEKDAYS.map((day) => (
                        <span key={day} className="text-center text-[11px] font-semibold text-[rgba(253,224,71,0.75)]">{day}</span>
                      ))}
                      {monthCells(visibleMonth.year, visibleMonth.month).map((day, index) => {
                        if (!day) return <span key={`empty-${index}`} />;
                        const selected = pickedYear === visibleMonth.year && pickedMonth === visibleMonth.month + 1 && pickedDay === day;
                        return (
                          <button
                            key={day}
                            type="button"
                            onClick={() => {
                              const next = `${visibleMonth.year}-${padPart(visibleMonth.month + 1)}-${padPart(day)}`;
                              setUntilLocal(`${next}T${timePart}`);
                              setCalendarOpen(false);
                            }}
                            className={`h-7 rounded border text-sm ${selected ? 'border-[rgba(250,204,21,0.65)] bg-[rgba(250,204,21,0.45)] text-[#fde047]' : 'border-transparent text-[#fde047] hover:border-[rgba(250,204,21,0.45)] hover:bg-[rgba(250,204,21,0.16)]'}`}
                          >
                            {day}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
              </div>
              <div ref={scopeBox} className="relative">
                <span className="mb-0.5 block text-[11px] font-semibold uppercase leading-4 tracking-wide text-muted-foreground">Rozsah blokácie</span>
                <button
                  type="button"
                  aria-expanded={scopeOpen}
                  onClick={() => { setScopeOpen((open) => !open); setCalendarOpen(false); setTimeMenu(null); }}
                  className={`${fieldClass} flex items-center justify-between text-left ${scope === 'orders_credits' ? 'text-red-200' : 'text-amber-100'}`}
                >
                  <span className="truncate">{scopeLabel}</span>
                  <svg viewBox="0 0 20 20" className={`h-4 w-4 shrink-0 transition-transform ${scopeOpen ? 'rotate-180' : ''}`} aria-hidden="true">
                    <path d="M5 7.5 L10 12.5 L15 7.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
                {scopeOpen ? (
                  <div className="absolute left-0 right-0 top-full z-20 mt-1 overflow-hidden rounded-md border border-white/15 bg-[#0a192f] shadow-[0_12px_30px_rgba(0,0,0,0.45)]">
                    <button
                      type="button"
                      className="flex h-9 w-full items-center px-3 text-left text-sm font-semibold text-amber-200 hover:bg-amber-400/15"
                      onClick={() => { setScope('orders'); setScopeOpen(false); }}
                    >
                      Objednávky
                    </button>
                    <button
                      type="button"
                      className="flex h-9 w-full items-center px-3 text-left text-sm font-semibold text-red-200 hover:bg-red-500/15"
                      onClick={() => { setScope('orders_credits'); setScopeOpen(false); }}
                    >
                      Objednávky a kredity
                    </button>
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
        <label className="mt-2 block shrink-0">
          <span className="mb-0.5 block text-[11px] font-semibold uppercase leading-4 tracking-wide text-muted-foreground">Dôvod moderácie</span>
          <textarea
            value={reason}
            onChange={(event) => setReason(event.target.value.slice(0, 500))}
            rows={2}
            className="h-14 w-full resize-none rounded-md border border-white/15 bg-[#0a192f] px-3 py-1.5 text-sm leading-5 text-white focus:border-primary focus:outline-none"
          />
        </label>
        <label className="mt-2 flex h-5 shrink-0 items-center gap-2 text-sm text-white">
          <input
            type="checkbox"
            checked={notify}
            onChange={(event) => setNotify(event.target.checked)}
            className="h-4 w-4 accent-cyan-400"
          />
          Odoslať notifikáciu e-mailom
        </label>
        <div className="mt-2">
          <p className="mb-0.5 text-[11px] font-semibold uppercase leading-4 tracking-wide text-muted-foreground">Náhľad e-mailu</p>
          <div className="overflow-visible rounded-md border border-white/10 bg-black/30 px-3 py-2">
            <p className="text-sm font-semibold leading-5 text-cyan-200">{mail.subject}</p>
            <p className="mt-1 min-h-[4.75rem] whitespace-pre-wrap text-sm leading-5 text-white/90">{mail.body}</p>
          </div>
        </div>
        <div className="moderation-actions mt-2 flex shrink-0 justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="inline-flex h-9 items-center rounded-md border border-primary/80 bg-primary/10 px-4 text-sm font-bold uppercase tracking-wide text-primary shadow-[0_0_12px_rgba(0,242,255,0.32)] transition-colors hover:border-primary hover:bg-primary/16 hover:shadow-[0_0_18px_rgba(0,242,255,0.42)] disabled:opacity-60"
          >
            Zrušiť
          </button>
          <button
            type="button"
            onClick={() => void save()}
            disabled={saving}
            className={`inline-flex h-9 items-center rounded-md border px-4 text-sm font-bold uppercase tracking-wide transition-shadow disabled:opacity-60 ${mode === 'closed' ? 'border-red-400/80 bg-red-500/15 text-red-100 shadow-[0_0_12px_rgba(248,113,113,0.35)] hover:shadow-[0_0_18px_rgba(248,113,113,0.6)]' : mode === 'limited' ? 'border-amber-300/80 bg-amber-400/15 text-amber-50 shadow-[0_0_12px_rgba(252,211,77,0.35)] hover:shadow-[0_0_18px_rgba(252,211,77,0.6)]' : 'border-emerald-400/80 bg-emerald-500/15 text-emerald-50 shadow-[0_0_12px_rgba(52,211,153,0.35)] hover:shadow-[0_0_18px_rgba(52,211,153,0.6)]'}`}
          >
            Uložiť nastavenia
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
};

export default ClientModerationDialog;
