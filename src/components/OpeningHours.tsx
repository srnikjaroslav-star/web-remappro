import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Calendar, ChevronDown } from 'lucide-react';
import { toast } from 'sonner';
import {
  DAY_KEYS,
  currentDayKey,
  defaultSchedule,
  fetchSystemSettings,
  normalizeSchedule,
  saveSystemSettings,
  settingsMatch,
  type DayKey,
  type OpeningSchedule,
  type SystemSettings,
  type SystemStatusMode,
} from '@/components/SystemStatus';

const dayTone: Record<DayKey, string> = {
  mon: 'bg-[#0a192f] text-primary',
  tue: 'bg-[#0a192f] text-primary',
  wed: 'bg-[#0a192f] text-primary',
  thu: 'bg-[#0a192f] text-primary',
  fri: 'bg-[#0a192f] text-primary',
  sat: 'bg-[#1a1c10] text-yellow-300',
  sun: 'bg-[#1c1014] text-red-400',
};

const DAY_LABELS: Record<DayKey, string> = {
  mon: 'Pondelok',
  tue: 'Utorok',
  wed: 'Streda',
  thu: 'Štvrtok',
  fri: 'Piatok',
  sat: 'Sobota',
  sun: 'Nedeľa',
};

const todayFill: Record<DayKey, string> = {
  mon: '!bg-primary/15 shadow-[inset_0_0_16px_rgba(0,242,255,0.35)]',
  tue: '!bg-primary/15 shadow-[inset_0_0_16px_rgba(0,242,255,0.35)]',
  wed: '!bg-primary/15 shadow-[inset_0_0_16px_rgba(0,242,255,0.35)]',
  thu: '!bg-primary/15 shadow-[inset_0_0_16px_rgba(0,242,255,0.35)]',
  fri: '!bg-primary/15 shadow-[inset_0_0_16px_rgba(0,242,255,0.35)]',
  sat: '!bg-yellow-300/15 shadow-[inset_0_0_16px_rgba(253,224,71,0.35)]',
  sun: '!bg-red-400/15 shadow-[inset_0_0_16px_rgba(248,113,113,0.32)]',
};

const dayNameText: Record<DayKey, string> = {
  mon: 'text-primary',
  tue: 'text-primary',
  wed: 'text-primary',
  thu: 'text-primary',
  fri: 'text-primary',
  sat: 'text-yellow-300',
  sun: 'text-red-400',
};

const DayMark = () => (
  <Calendar className="h-4 w-4 shrink-0" aria-hidden="true" strokeWidth={2} />
);

const MODE_GLOW = {
  auto: {
    active: 'border-[#00e5ff] bg-[#00e5ff]/20 text-[#67e8f9] shadow-[0_0_20px_rgba(0,229,255,0.62),inset_0_0_14px_rgba(0,229,255,0.32)]',
    idle: 'border-[#22d3ee]/60 bg-[#22d3ee]/12 text-[#67e8f9] shadow-[0_0_12px_rgba(34,211,238,0.28)] hover:bg-[#22d3ee]/18',
  },
  online: {
    active: 'border-emerald-400 bg-emerald-500/20 text-emerald-300 shadow-[0_0_20px_rgba(52,211,153,0.62),inset_0_0_14px_rgba(52,211,153,0.32)]',
    idle: 'border-emerald-400/60 bg-emerald-500/12 text-emerald-300 shadow-[0_0_12px_rgba(52,211,153,0.28)] hover:bg-emerald-500/18',
  },
  offline: {
    active: 'border-red-400 bg-red-500/20 text-red-300 shadow-[0_0_20px_rgba(248,113,113,0.62),inset_0_0_14px_rgba(248,113,113,0.32)]',
    idle: 'border-red-400/60 bg-red-500/12 text-red-300 shadow-[0_0_12px_rgba(248,113,113,0.28)] hover:bg-red-500/18',
  },
} as const;

const MODES: { id: SystemStatusMode; label: string; tone: keyof typeof MODE_GLOW }[] = [
  { id: 'auto', label: 'Auto (Schedule)', tone: 'auto' },
  { id: 'online', label: 'Force ONLINE', tone: 'online' },
  { id: 'offline', label: 'Force OFFLINE', tone: 'offline' },
];

const panelClass = 'rounded-xl border border-[#22d3ee]/75 bg-background/40 shadow-[0_0_28px_rgba(0,229,255,0.32),inset_0_0_18px_rgba(34,211,238,0.08)] backdrop-blur-xl';
const neonRule = 'border-[#22d3ee]/55';

const HOURS = Array.from({ length: 24 }, (_, index) => String(index).padStart(2, '0'));
const MINUTES = Array.from({ length: 60 }, (_, index) => String(index).padStart(2, '0'));

const TimeField = ({
  value,
  disabled,
  label,
  onChange,
  onSession,
}: {
  value: string;
  disabled: boolean;
  label: string;
  onChange: (value: string) => void;
  onSession?: (active: boolean) => void;
}) => {
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState({ top: 0, left: 0 });
  const rootRef = useRef<HTMLDivElement>(null);
  const hourRef = useRef<HTMLButtonElement>(null);
  const minuteRef = useRef<HTMLButtonElement>(null);
  const onSessionRef = useRef(onSession);
  const wasOpen = useRef(false);
  onSessionRef.current = onSession;
  const [rawHour = '08', rawMinute = '00'] = value.split(':');
  const hour = rawHour.padStart(2, '0');
  const minute = rawMinute.padStart(2, '0');

  useEffect(() => {
    if (!open) return;
    const center = (node: HTMLButtonElement | null) => {
      const column = node?.parentElement;
      if (!node || !column) return;
      column.scrollTop = node.offsetTop - column.clientHeight / 2 + node.clientHeight / 2;
    };
    center(hourRef.current);
    center(minuteRef.current);

    const close = (event: MouseEvent) => {
      const target = event.target as Node;
      if (rootRef.current?.contains(target)) return;
      if ((target as HTMLElement).closest?.('[data-time-menu]')) return;
      setOpen(false);
    };
    const closeMenu = () => setOpen(false);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    const onScroll = (event: Event) => {
      const menuNode = document.querySelector('[data-time-menu]');
      if (menuNode && event.target instanceof Node && menuNode.contains(event.target)) return;
      closeMenu();
    };
    const onWheel = (event: WheelEvent) => {
      const menuNode = document.querySelector('[data-time-menu]');
      if (menuNode && event.target instanceof Node && menuNode.contains(event.target)) return;
      closeMenu();
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('wheel', onWheel, { capture: true, passive: true });
    window.addEventListener('resize', closeMenu);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('wheel', onWheel, { capture: true });
      window.removeEventListener('resize', closeMenu);
    };
  }, [open]);

  useEffect(() => {
    if (open) {
      wasOpen.current = true;
      onSessionRef.current?.(true);
      return;
    }
    if (!wasOpen.current) return;
    wasOpen.current = false;
    onSessionRef.current?.(false);
  }, [open]);

  const toggle = () => {
    if (disabled) return;
    if (open) {
      setOpen(false);
      return;
    }
    const rect = rootRef.current?.getBoundingClientRect();
    if (!rect) return;
    const width = 220;
    const height = 248;
    const spaceBelow = window.innerHeight - rect.bottom;
    const top = spaceBelow < height && rect.top > spaceBelow
      ? Math.max(8, rect.top - height - 4)
      : rect.bottom + 4;
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    setMenu({ top, left });
    setOpen(true);
  };

  const optionClass = (active: boolean) => `block w-full px-2 py-1 text-center text-sm font-bold tabular-nums transition-colors ${
    active
      ? 'bg-primary/25 text-primary shadow-[inset_0_0_12px_rgba(0,242,255,0.35)]'
      : 'text-foreground hover:bg-primary/15 hover:text-primary'
  }`;

  return (
    <div ref={rootRef} className="inline-block align-middle">
      <button
        type="button"
        disabled={disabled}
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={toggle}
        className="relative inline-flex h-10 w-[151.9px] items-center justify-center rounded-md border border-primary/55 bg-primary/10 px-3 text-lg font-bold tabular-nums text-primary shadow-[0_0_8px_rgba(0,242,255,0.22)] transition-[box-shadow,background-color,border-color] duration-200 hover:border-primary hover:bg-primary/20 hover:shadow-[0_0_16px_rgba(0,242,255,0.55)] disabled:opacity-40"
      >
        {hour}:{minute}
        <ChevronDown className="pointer-events-none absolute right-2 h-4 w-4" aria-hidden="true" />
      </button>
      {open && createPortal(
        <div
          data-time-menu
          role="dialog"
          aria-label={label}
          style={{ top: menu.top, left: menu.left }}
          className="fixed z-[120] flex w-[220px] overflow-hidden rounded-md border border-primary/70 bg-[#050505] shadow-[0_0_18px_rgba(0,242,255,0.45)]"
        >
          <div className="flex min-w-0 flex-1 flex-col border-r border-primary/35">
            <p className="border-b border-primary/35 px-2 py-1.5 text-center text-[10px] font-bold uppercase tracking-wide text-primary">Hodiny</p>
            <div data-time-col className="max-h-52 overflow-auto py-1">
              {HOURS.map((item) => (
                <button
                  key={item}
                  ref={item === hour ? hourRef : undefined}
                  type="button"
                  className={optionClass(item === hour)}
                  onClick={() => onChange(`${item}:${minute}`)}
                >
                  {item}
                </button>
              ))}
            </div>
          </div>
          <div className="flex min-w-0 flex-1 flex-col">
            <p className="border-b border-primary/35 px-2 py-1.5 text-center text-[10px] font-bold uppercase tracking-wide text-primary">Minúty</p>
            <div data-time-col className="max-h-52 overflow-auto py-1">
              {MINUTES.map((item) => (
                <button
                  key={item}
                  ref={item === minute ? minuteRef : undefined}
                  type="button"
                  className={optionClass(item === minute)}
                  onClick={() => onChange(`${hour}:${item}`)}
                >
                  {item}
                </button>
              ))}
            </div>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
};

const weekday = (open: boolean, from = '08:00', to = '20:00'): OpeningSchedule => {
  const schedule = defaultSchedule();
  for (const key of DAY_KEYS) {
    const weekend = key === 'sat' || key === 'sun';
    schedule[key] = { open: open && !weekend, from, to };
  }
  return schedule;
};

const HOURS_SAVED = 'Otváracie hodiny sú uložené.';
const HOURS_FAILED = 'Otváracie hodiny sa nepodarilo uložiť.';
const TIME_SAVE_DELAY = 500;
const SAVE_TOAST = 'opening-hours';

type PendingSave = {
  settings: SystemSettings;
  message: string;
  failure: string;
};

let hoursCache: SystemSettings | null = null;

const sameSchedule = (left: OpeningSchedule, right: OpeningSchedule) => DAY_KEYS.every((key) => {
  const day = left[key];
  const other = right[key];
  return day.open === other.open && day.from === other.from && day.to === other.to;
});

const invalidDay = (schedule: OpeningSchedule) => DAY_KEYS.find((key) => (
  schedule[key].open && schedule[key].from === schedule[key].to
));

const modeMessage = (mode: SystemStatusMode) => (
  mode === 'auto'
    ? 'Prevádzka sa riadi otváracími hodinami.'
    : mode === 'online'
      ? 'Portál je vynútene Online.'
      : 'Portál je vynútene Offline.'
);

const OpeningHours = () => {
  const [live, setLive] = useState<SystemSettings>(hoursCache ?? { mode: 'auto', schedule: defaultSchedule() });
  const [draft, setDraft] = useState<OpeningSchedule>(hoursCache?.schedule ?? defaultSchedule());
  const [ready, setReady] = useState(Boolean(hoursCache));
  const [selectedDay, setSelectedDay] = useState<DayKey | null>(null);
  const [todayKey, setTodayKey] = useState<DayKey>(() => currentDayKey());
  const liveRef = useRef(live);
  const draftRef = useRef(draft);
  const savedRef = useRef<SystemSettings>(hoursCache ?? { mode: 'auto', schedule: defaultSchedule() });
  const pendingRef = useRef<PendingSave | null>(null);
  const timerRef = useRef<number | null>(null);
  const inflightRef = useRef(false);
  const editingRef = useRef(0);
  const mountedRef = useRef(true);
  const flushRef = useRef<() => Promise<void>>(async () => {});
  liveRef.current = live;
  draftRef.current = draft;

  useEffect(() => {
    const syncToday = () => {
      const next = currentDayKey();
      setTodayKey((current) => (current === next ? current : next));
    };
    syncToday();
    const timer = window.setInterval(syncToday, 30000);
    return () => window.clearInterval(timer);
  }, []);

  const remember = (settings: SystemSettings) => {
    const next = { mode: settings.mode, schedule: normalizeSchedule(settings.schedule) };
    savedRef.current = next;
    hoursCache = next;
    liveRef.current = { ...liveRef.current, mode: next.mode };
    if (!mountedRef.current) return;
    setLive((current) => (settingsMatch(current, { ...current, mode: next.mode }) ? current : { ...current, mode: next.mode }));
  };

  const revert = () => {
    const saved = savedRef.current;
    draftRef.current = saved.schedule;
    liveRef.current = saved;
    if (!mountedRef.current) return;
    setDraft(saved.schedule);
    setLive(saved);
  };

  const flush = async () => {
    if (inflightRef.current) return;
    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    inflightRef.current = true;
    try {
      while (pendingRef.current) {
        const job = pendingRef.current;
        pendingRef.current = null;
        const latest = { mode: liveRef.current.mode, schedule: job.settings.schedule };
        if (settingsMatch(savedRef.current, latest)) continue;
        const invalid = invalidDay(latest.schedule);
        if (invalid) {
          if (editingRef.current > 0 && !pendingRef.current) {
            pendingRef.current = job;
            return;
          }
          if (!pendingRef.current) {
            toast.error(`Pri dni ${DAY_LABELS[invalid]} nemôže byť čas otvorenia a zatvorenia rovnaký.`, { id: SAVE_TOAST });
            const savedSchedule = savedRef.current.schedule;
            draftRef.current = savedSchedule;
            if (mountedRef.current) setDraft(savedSchedule);
            if (latest.mode !== savedRef.current.mode) {
              pendingRef.current = {
                settings: { mode: latest.mode, schedule: normalizeSchedule(savedSchedule) },
                message: modeMessage(latest.mode),
                failure: 'Stav prevádzky sa nepodarilo zmeniť.',
              };
            }
          }
          continue;
        }
        const ok = await saveSystemSettings(latest);
        if (!ok) {
          toast.error(latest.mode !== savedRef.current.mode ? 'Stav prevádzky sa nepodarilo zmeniť.' : job.failure, { id: SAVE_TOAST });
          if (!pendingRef.current) revert();
          continue;
        }
        const notice = latest.mode !== savedRef.current.mode ? modeMessage(latest.mode) : job.message;
        remember(latest);
        toast.success(notice, { id: SAVE_TOAST });
      }
    } finally {
      inflightRef.current = false;
      if (pendingRef.current && editingRef.current === 0) void flushRef.current();
    }
  };
  flushRef.current = flush;

  const arm = (mode: SystemStatusMode, schedule: OpeningSchedule, message: string, failure: string, delay: number) => {
    pendingRef.current = {
      settings: { mode, schedule: normalizeSchedule(schedule) },
      message,
      failure,
    };
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => { void flushRef.current(); }, delay);
  };

  const publish = (schedule: OpeningSchedule, delay: number) => {
    if (!ready) return;
    draftRef.current = schedule;
    setDraft(schedule);
    arm(liveRef.current.mode, schedule, HOURS_SAVED, HOURS_FAILED, delay);
  };

  useEffect(() => {
    mountedRef.current = true;
    let active = true;
    fetchSystemSettings().then((settings) => {
      if (!active) return;
      if (settings) {
        const next = { mode: settings.mode, schedule: normalizeSchedule(settings.schedule) };
        if (!pendingRef.current) {
          savedRef.current = next;
          hoursCache = next;
          liveRef.current = next;
          draftRef.current = next.schedule;
          setLive(next);
          setDraft(next.schedule);
        }
        setReady(true);
      } else if (!hoursCache) {
        toast.error('Aktuálny stav sa nepodarilo načítať.', { id: SAVE_TOAST });
      }
    });
    const handleChange = (event: Event) => {
      const detail = (event as CustomEvent<SystemSettings>).detail;
      if (!detail?.mode || !detail.schedule) return;
      const next = { mode: detail.mode, schedule: normalizeSchedule(detail.schedule) };
      liveRef.current = { ...liveRef.current, mode: next.mode };
      if (!pendingRef.current && sameSchedule(savedRef.current.schedule, next.schedule)) {
        savedRef.current = { ...savedRef.current, mode: next.mode };
        hoursCache = savedRef.current;
      }
      setLive((current) => (current.mode === next.mode ? current : { ...current, mode: next.mode }));
    };
    window.addEventListener('systemStatusChange', handleChange);
    return () => {
      active = false;
      mountedRef.current = false;
      editingRef.current = 0;
      if (timerRef.current) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      window.removeEventListener('systemStatusChange', handleChange);
      void flushRef.current();
    };
  }, []);

  const chooseMode = (mode: SystemStatusMode) => {
    if (!ready || mode === liveRef.current.mode) return;
    const next = { ...liveRef.current, mode };
    liveRef.current = next;
    setLive(next);
    arm(mode, draftRef.current, modeMessage(mode), 'Stav prevádzky sa nepodarilo zmeniť.', 0);
  };

  const changeDay = (key: DayKey, patch: Partial<OpeningSchedule[DayKey]>, delay: number) => {
    const schedule = { ...draftRef.current, [key]: { ...draftRef.current[key], ...patch } };
    publish(schedule, delay);
  };

  const onTimeSession = (active: boolean) => {
    editingRef.current = Math.max(0, editingRef.current + (active ? 1 : -1));
    if (active || editingRef.current > 0) return;
    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    void flushRef.current();
  };

  const matchesPreset = (weekendOpen: boolean) => DAY_KEYS.every((key) => {
    const day = draft[key];
    const weekend = key === 'sat' || key === 'sun';
    return day.open === (weekend ? weekendOpen : true) && day.from === '08:00' && day.to === '20:00';
  });

  const weekdayPresetClass = (active: boolean) => `h-[38px] shrink-0 rounded-md border px-4 text-sm font-medium transition-[background-color,border-color,box-shadow,color] duration-200 ${
    active
      ? 'border-[#00e5ff] bg-[#00e5ff]/20 text-[#67e8f9] shadow-[0_0_20px_rgba(0,229,255,0.62),inset_0_0_14px_rgba(0,229,255,0.32)] hover:bg-[#00e5ff]/28'
      : 'border-[#22d3ee]/60 bg-[#22d3ee]/12 text-[#67e8f9] shadow-[0_0_8px_rgba(34,211,238,0.18)] hover:border-[#22d3ee]/80 hover:bg-[#22d3ee]/18'
  }`;
  const everydayPresetClass = (active: boolean) => `h-[38px] shrink-0 rounded-md border px-4 text-sm font-medium transition-[background-color,border-color,box-shadow,color] duration-200 ${
    active
      ? 'border-amber-300 bg-amber-400/20 text-amber-200 shadow-[0_0_20px_rgba(251,191,36,0.55),inset_0_0_14px_rgba(251,191,36,0.28)] hover:bg-amber-400/28'
      : 'border-amber-400/50 bg-amber-400/10 text-amber-200/80 shadow-[0_0_6px_rgba(251,191,36,0.12)] hover:border-amber-300/70 hover:bg-amber-400/16 hover:text-amber-200'
  }`;

  return (
    <div className="admin-hours space-y-3">
      <div className={`${panelClass} p-4`}>
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="h-11">
            <h2 className="text-2xl font-bold uppercase leading-none tracking-[0.16em] text-primary">Režim prevádzky</h2>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {MODES.map((mode) => {
            const active = live.mode === mode.id;
            return (
              <button
                key={mode.id}
                type="button"
                disabled={!ready}
                onClick={() => chooseMode(mode.id)}
                className={`h-[42px] shrink-0 rounded-lg border px-4 text-sm font-medium transition-colors disabled:opacity-60 ${active ? MODE_GLOW[mode.tone].active : MODE_GLOW[mode.tone].idle}`}
              >
                {mode.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className={`h-fit w-full shrink-0 ${panelClass}`}>
        <div className={`flex flex-wrap items-center justify-start gap-2 border-b-2 ${neonRule} bg-[#0a192f] px-4 py-2.5`}>
          <button type="button" aria-pressed={matchesPreset(false)} disabled={!ready} onClick={() => publish(weekday(true), 0)} className={`${weekdayPresetClass(matchesPreset(false))} disabled:opacity-60`}>
            Po–Pi 08:00–20:00
          </button>
          <button type="button" aria-pressed={matchesPreset(true)} disabled={!ready} onClick={() => publish(defaultSchedule(), 0)} className={`${everydayPresetClass(matchesPreset(true))} disabled:opacity-60`}>
            Každý deň 08:00–20:00
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-base">
            <thead>
              <tr className={`border-b-2 ${neonRule} bg-[#0a192f]`}>
                <th className={`w-full whitespace-nowrap border-r ${neonRule} p-2.5 text-left text-sm font-extrabold uppercase tracking-wide text-white`}>Deň otváracích hodín</th>
                <th className={`w-[1%] whitespace-nowrap border-r ${neonRule} p-2.5 text-center text-sm font-extrabold uppercase tracking-wide text-white`}>Aktuálny deň</th>
                <th className={`whitespace-nowrap border-r ${neonRule} p-2.5 text-center text-sm font-extrabold uppercase tracking-wide text-white`}>Prevádzka</th>
                <th className={`whitespace-nowrap border-r ${neonRule} p-2.5 text-center text-sm font-extrabold uppercase tracking-wide text-cyan-100`}>Čas — Od</th>
                <th className={`whitespace-nowrap border-r ${neonRule} p-2.5 text-center text-sm font-extrabold uppercase tracking-wide text-cyan-100`}>Čas — Do</th>
              </tr>
            </thead>
            <tbody>
              {DAY_KEYS.map((key) => {
                const day = draft[key];
                const marked = selectedDay === key;
                const today = key === todayKey;
                const cell = `border-r ${neonRule} px-4 py-2 align-middle ${marked ? 'bg-[#083044] shadow-[inset_0_0_16px_rgba(0,229,255,0.16)]' : ''}`;
                return (
                  <tr key={key} onClick={() => setSelectedDay(key)} className={`cursor-pointer border-b ${neonRule}`}>
                    <td className={`border-b ${neonRule} border-r px-4 py-2 align-middle ${marked ? 'bg-[#083044] text-[#67e8f9] shadow-[inset_3px_0_0_#00e5ff,inset_0_0_16px_rgba(0,229,255,0.18)]' : dayTone[key]}`}>
                      <p className="text-lg font-bold leading-none">{DAY_LABELS[key]}</p>
                    </td>
                    <td className={`w-[1%] whitespace-nowrap border-b border-r ${neonRule} px-2 py-2 align-middle text-center ${todayFill[key]} ${today || !marked ? dayNameText[key] : 'text-[#67e8f9]'}`}>
                      {today ? (
                        <span className="inline-flex items-center justify-center gap-1 text-sm font-bold leading-none" title="Dnes">
                          <DayMark />
                          DNES
                        </span>
                      ) : (
                        <span className="text-sm font-bold leading-none">{DAY_LABELS[key]}</span>
                      )}
                    </td>
                    <td className={`${cell} ${marked ? '' : 'bg-[#101828]'} text-center`}>
                      <button
                        type="button"
                        disabled={!ready}
                        onClick={() => changeDay(key, { open: !day.open }, 0)}
                        className={`inline-flex h-10 min-w-[8.5rem] items-center justify-center rounded-md border px-3 text-sm font-bold uppercase transition-[box-shadow,background-color,border-color] duration-200 disabled:opacity-60 ${
                          day.open
                            ? 'border-emerald-400/50 bg-emerald-500/10 text-emerald-300 shadow-[0_0_8px_rgba(52,211,153,0.2)] hover:border-emerald-300 hover:bg-emerald-500/22 hover:shadow-[0_0_18px_rgba(52,211,153,0.65),inset_0_0_10px_rgba(52,211,153,0.28)]'
                            : 'border-red-400/50 bg-red-500/10 text-red-300 shadow-[0_0_8px_rgba(248,113,113,0.18)] hover:border-red-300 hover:bg-red-500/22 hover:shadow-[0_0_18px_rgba(248,113,113,0.6),inset_0_0_10px_rgba(248,113,113,0.26)]'
                        }`}
                      >
                        {day.open ? 'Otvorené' : 'Zatvorené'}
                      </button>
                    </td>
                    <td className={`${cell} ${marked ? '' : 'bg-[#0e1c28]'} text-center`}>
                      <TimeField
                        value={day.from}
                        disabled={!ready || !day.open}
                        label={`${DAY_LABELS[key]} od`}
                        onChange={(from) => changeDay(key, { from }, TIME_SAVE_DELAY)}
                        onSession={onTimeSession}
                      />
                    </td>
                    <td className={`${cell} ${marked ? '' : 'bg-[#0c1822]'} text-center`}>
                      <TimeField
                        value={day.to}
                        disabled={!ready || !day.open}
                        label={`${DAY_LABELS[key]} do`}
                        onChange={(to) => changeDay(key, { to }, TIME_SAVE_DELAY)}
                        onSession={onTimeSession}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export default OpeningHours;
