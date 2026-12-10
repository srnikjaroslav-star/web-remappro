import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Minus, Plus, Search } from 'lucide-react';
import { toast } from 'sonner';
import ConnectionDot from '@/components/ConnectionDot';
import { fetchSystemStatusFromDB } from '@/components/SystemStatus';
import { adjustClientCredits, loadClientBilling, loadCreditClients, loadPortalActivityByClient, portalActivityFromAddress, readPortalActivity, readCreditBalance, type PortalActivity } from '@/lib/clientProfile';
import { formatCreditUnits } from '@/lib/creditUnits';
import { clientRecordName, companyFromMetadata, joinProfileName } from '@/lib/profileName';
import { accountClosedStamp } from '@/lib/accountAccess';
import { supabase } from '@/lib/supabase';

type ClientAccount = {
  id: string;
  email: string;
  name: string;
  company?: string;
  balance: number;
  closed?: boolean;
};

const formatClientBalanceKr = (value: number) => {
  const amount = Number.isFinite(value) ? value : 0;
  const number = Number.isInteger(amount)
    ? String(amount)
    : amount.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
  return `${number}Kr`;
};

const formatActivity = (value: string | null) => {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('sk-SK', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const sheetGrid = 'grid w-full grid-cols-[minmax(calc(220px+5.5rem),1fr)_minmax(26.25rem,max-content)_minmax(7rem,max-content)_6.75rem_max-content_14.25rem] text-base';
const nameCell = 'flex min-w-[calc(220px+5.5rem)] items-center whitespace-nowrap border-r border-slate-500 px-3 py-1 text-left';
const emailCell = 'flex min-w-max items-center whitespace-nowrap border-r border-slate-500 px-3 py-1 text-left';
const balanceCell = 'flex shrink-0 items-center whitespace-nowrap border-r border-slate-500 py-1 pl-3 pr-2';
const visitsCell = 'flex shrink-0 items-center justify-center whitespace-nowrap border-r border-slate-500 px-3 py-1 text-center';
const activityCell = 'flex shrink-0 items-center whitespace-nowrap border-r border-slate-500 px-3 py-1';
const creditCell = 'flex shrink-0 items-center whitespace-nowrap';
const headChrome = 'sticky top-0 z-50 border-b border-primary/30 bg-[#0a192f] text-sm font-bold uppercase tracking-wide text-white';
const visitChecks = [0, 1500, 4000, 7000];

const newerActivity = (current: PortalActivity | undefined, next: PortalActivity) => {
  if (!current) return next;
  if (next.visits !== current.visits) return next.visits > current.visits ? next : current;
  return (next.lastVisit ?? '') > (current.lastVisit ?? '') ? next : current;
};

type ClientCreditsProps = {
  onlineIds: ReadonlySet<string>;
  reloadKey?: number;
  active?: boolean;
};

type CreditDirection = 'add' | 'subtract';

type PendingCredit = {
  clientId: string;
  direction: CreditDirection;
};

const amountField = 'h-11 w-full rounded-md border border-primary/70 bg-[#0a192f] px-3 text-center text-xl font-bold tabular-nums text-primary shadow-[0_0_16px_rgba(0,242,255,0.28)] placeholder:text-primary/50 focus:border-primary focus:outline-none focus:shadow-[0_0_16px_rgba(0,242,255,0.45)]';

type ClientsCache = { clients: ClientAccount[]; activity: Record<string, PortalActivity> };
let clientsCache: ClientsCache | null = null;

const loadSignedInClient = async (): Promise<ClientAccount | null> => {
  try {
    const { data, error } = await supabase.auth.getUser();
    const user = data.user;
    if (error || !user) return null;
    const meta = user.user_metadata ?? {};
    const [billing, balance] = await Promise.all([
      loadClientBilling(user),
      readCreditBalance(user.id),
    ]);
    const metaName = joinProfileName(
      typeof meta.first_name === 'string' ? meta.first_name : '',
      typeof meta.last_name === 'string' ? meta.last_name : '',
    );
    return {
      id: user.id,
      email: billing?.email || user.email || '',
      name: joinProfileName(billing?.firstName, billing?.lastName) || metaName,
      company: billing?.company || companyFromMetadata(meta),
      balance: Number.isFinite(balance) ? balance : 0,
      closed: accountClosedStamp(user),
    };
  } catch {
    return null;
  }
};

const withSignedInClient = (rows: ClientAccount[], self: ClientAccount | null) => {
  if (!self || rows.some((client) => client.id === self.id)) return rows;
  return [self, ...rows];
};

const ClientCredits = ({ onlineIds, reloadKey = 0, active = true }: ClientCreditsProps) => {
  const language = 'sk' as const;
  const [clients, setClients] = useState<ClientAccount[]>(clientsCache?.clients ?? []);
  const [loading, setLoading] = useState(!clientsCache);
  const [query, setQuery] = useState('');
  const [presence, setPresence] = useState<'all' | 'online' | 'offline'>('all');
  const [amount, setAmount] = useState('');
  const [pending, setPending] = useState<PendingCredit | null>(null);
  const [adjustingId, setAdjustingId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activity, setActivity] = useState<Record<string, PortalActivity>>(clientsCache?.activity ?? {});
  const shown = useRef(false);
  const seenOnline = useRef<Set<string> | null>(null);
  const visitGeneration = useRef(new Map<string, number>());
  const visitTimers = useRef(new Map<string, number[]>());
  const onlineIdsRef = useRef(onlineIds);
  const activeRef = useRef(active);
  onlineIdsRef.current = onlineIds;
  activeRef.current = active;

  const loadClients = async (silent = false) => {
    if (!silent && !clientsCache) setLoading(true);
    try {
      const [listed, statusMode] = await Promise.all([
        loadCreditClients().catch(() => ({ ok: false as const, code: 'SERVER', clients: [] as ClientAccount[] })),
        fetchSystemStatusFromDB().catch(() => 'auto' as const),
      ]);
      let rows: ClientAccount[] = listed.ok ? listed.clients : [];
      if (!listed.ok || statusMode === 'offline' || rows.length === 0) {
        rows = withSignedInClient(rows, await loadSignedInClient());
      }
      if (rows.length === 0) {
        if (!clientsCache) {
          toast.error(!listed.ok && listed.code === 'FORBIDDEN'
            ? 'Na zobrazenie klientov nemáte oprávnenie.'
            : 'Klientov sa nepodarilo načítať.');
          setClients([]);
        }
        setLoading(false);
        return;
      }

      const stats = await loadPortalActivityByClient(rows.map((client) => ({
        id: client.id,
        email: client.email,
      })));
      const nextActivity = Object.fromEntries(stats);
      setClients(rows);
      setActivity((current) => {
        const merged = { ...nextActivity };
        for (const [id, live] of Object.entries(current)) {
          merged[id] = newerActivity(merged[id], live);
        }
        clientsCache = { clients: rows, activity: merged };
        return merged;
      });
    } catch {
      const self = await loadSignedInClient().catch(() => null);
      const rows = withSignedInClient(clientsCache?.clients ?? [], self);
      if (rows.length === 0) {
        if (!clientsCache) {
          toast.error('Klientov sa nepodarilo načítať.');
          setClients([]);
        }
      } else {
        clientsCache = { clients: rows, activity: clientsCache?.activity ?? {} };
        setClients(rows);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const silent = shown.current;
    shown.current = true;
    void loadClients(silent);
  }, [reloadKey]);

  const patchActivity = (id: string, next: PortalActivity) => {
    setActivity((current) => {
      const chosen = newerActivity(current[id], next);
      if (chosen === current[id]) return current;
      const activity = { ...current, [id]: chosen };
      if (clientsCache) clientsCache = { ...clientsCache, activity };
      return activity;
    });
  };
  const patchActivityRef = useRef(patchActivity);
  patchActivityRef.current = patchActivity;

  const refreshClientActivity = (id: string) => {
    void readPortalActivity(id).then((next) => {
      if (next) patchActivityRef.current(id, next);
    });
  };
  const refreshClientActivityRef = useRef(refreshClientActivity);
  refreshClientActivityRef.current = refreshClientActivity;

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState !== 'visible' || !shown.current) return;
      if (activeRef.current) {
        for (const id of onlineIdsRef.current) refreshClientActivityRef.current(id);
      }
      void loadClients(true);
    };
    document.addEventListener('visibilitychange', refresh);
    return () => document.removeEventListener('visibilitychange', refresh);
  }, []);

  useEffect(() => {
    const channel = supabase
      .channel(`admin-client-visits-${crypto.randomUUID()}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'client_profiles' },
        (payload) => {
          const row = payload.new as { id?: string; address?: string } | null;
          const id = String(row?.id ?? '');
          if (!/^[0-9a-f-]{36}$/i.test(id)) return;
          const next = portalActivityFromAddress(row?.address);
          if (next) patchActivityRef.current(id, next);
          refreshClientActivityRef.current(id);
        },
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, []);

  useEffect(() => {
    const previous = seenOnline.current;
    seenOnline.current = new Set(onlineIds);
    if (!previous) return;

    const clearWatch = (id: string) => {
      const timers = visitTimers.current.get(id);
      if (!timers) return;
      timers.forEach((timer) => window.clearTimeout(timer));
      visitTimers.current.delete(id);
    };
    const watchVisits = (id: string) => {
      const generation = (visitGeneration.current.get(id) ?? 0) + 1;
      visitGeneration.current.set(id, generation);
      clearWatch(id);
      const timers = visitChecks.map((delay) => window.setTimeout(() => {
        if (visitGeneration.current.get(id) !== generation) return;
        refreshClientActivityRef.current(id);
      }, delay));
      visitTimers.current.set(id, timers);
    };

    for (const id of onlineIds) {
      if (!previous.has(id)) watchVisits(id);
    }
  }, [onlineIds]);

  useEffect(() => () => {
    for (const [id, timers] of visitTimers.current) {
      timers.forEach((timer) => window.clearTimeout(timer));
      visitGeneration.current.set(id, (visitGeneration.current.get(id) ?? 0) + 1);
    }
    visitTimers.current.clear();
  }, []);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return clients.filter((client) => {
      const online = onlineIds.has(client.id);
      if (presence === 'online' && !online) return false;
      if (presence === 'offline' && online) return false;
      if (!needle) return true;
      return client.email.toLowerCase().includes(needle) || clientRecordName(client).toLowerCase().includes(needle);
    });
  }, [clients, onlineIds, presence, query]);

  const onlineCount = useMemo(
    () => clients.reduce((count, client) => count + (onlineIds.has(client.id) ? 1 : 0), 0),
    [clients, onlineIds],
  );
  const offlineCount = Math.max(0, clients.length - onlineCount);

  const pendingClient = pending ? clients.find((client) => client.id === pending.clientId) ?? null : null;

  const openCredit = (client: ClientAccount, direction: CreditDirection) => {
    setAmount('');
    setPending({ clientId: client.id, direction });
  };

  const closeCredit = () => {
    if (adjustingId) return;
    setPending(null);
    setAmount('');
  };

  useEffect(() => {
    if (!pending) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeCredit();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pending, adjustingId]);

  const confirmAdjust = async () => {
    if (!pendingClient || !pending) return;
    const value = Number(amount.trim().replace(',', '.'));
    if (!Number.isFinite(value) || value <= 0) {
      toast.error('Zadajte sumu väčšiu ako 0.');
      return;
    }
    const delta = pending.direction === 'subtract' ? -value : value;
    const nextBalance = Math.round((pendingClient.balance + delta) * 100) / 100;
    if (nextBalance < 0) {
      toast.error('Na účte nie je dosť kreditov na odrátanie.');
      return;
    }
    setAdjustingId(pendingClient.id);
    const saved = await adjustClientCredits(pendingClient.id, pending.direction, value);
    setAdjustingId(null);
    if (!saved.ok) {
      if (saved.code === 'INSUFFICIENT_CREDITS') {
        toast.error('Na účte nie je dosť kreditov na odrátanie.');
      } else if (saved.code === 'FORBIDDEN') {
        toast.error('Na úpravu kreditov tohto klienta nemáte oprávnenie.');
      } else {
        toast.error('Kredity sa nepodarilo upraviť.');
      }
      return;
    }
    const balance = saved.balance;
    setClients((current) => current.map((item) => (
      item.id === pendingClient.id ? { ...item, balance } : item
    )));
    if (clientsCache) {
      clientsCache = {
        ...clientsCache,
        clients: clientsCache.clients.map((item) => (
          item.id === pendingClient.id ? { ...item, balance } : item
        )),
      };
    }
    setPending(null);
    setAmount('');
    toast.success(pending.direction === 'add' ? 'Kredity boli pripísané.' : 'Kredity boli odrátané.');
    await loadClients(true);
  };

  const confirmLabel = pending?.direction === 'subtract' ? 'Odrátať' : 'Pripísať';
  const cancelClass = 'inline-flex h-[42px] items-center gap-2 rounded-none border border-primary/80 bg-primary/10 px-4 text-sm font-bold uppercase tracking-wide text-primary shadow-[0_0_14px_rgba(0,242,255,0.32)] transition-colors hover:border-primary hover:bg-primary/16 hover:shadow-[0_0_16px_rgba(0,242,255,0.42)] disabled:opacity-60';
  const confirmClass = pending?.direction === 'subtract'
    ? 'inline-flex h-[42px] items-center gap-2 rounded-none border border-red-500/80 bg-red-500/10 px-4 text-sm font-bold uppercase tracking-wide text-red-400 shadow-[0_0_14px_rgba(239,68,68,0.32)] transition-colors hover:border-red-400 hover:bg-red-500/16 hover:shadow-[0_0_16px_rgba(239,68,68,0.42)] disabled:opacity-60'
    : 'inline-flex h-[42px] items-center gap-2 rounded-none border border-emerald-400/80 bg-emerald-500/15 px-4 text-sm font-bold uppercase tracking-wide text-emerald-300 shadow-[0_0_14px_rgba(52,211,153,0.35)] transition-colors hover:border-emerald-300 hover:bg-emerald-500/25 hover:text-emerald-200 hover:shadow-[0_0_16px_rgba(52,211,153,0.5)] disabled:opacity-60';

  return (
    <div className="admin-clients h-fit w-full shrink-0 rounded-xl border border-primary/20 bg-background/40 shadow-[0_0_30px_rgba(59,130,246,0.15)] backdrop-blur-xl">
      {pendingClient && pending && createPortal(
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 p-4"
          onClick={closeCredit}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="credit-edit-title"
            className="admin-credit-dialog w-full max-w-md rounded-xl border border-primary/40 bg-[#070d16] p-4 shadow-[0_0_30px_rgba(0,242,255,0.22)]"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 id="credit-edit-title" className="text-2xl font-black uppercase leading-none tracking-[0.16em] text-primary">{pending.direction === 'subtract' ? 'Odrátať kredity' : 'Pripísať kredity'}</h2>
              <button type="button" onClick={closeCredit} aria-label="Zavrieť" className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-none border border-red-400/70 bg-red-500/10 text-xl leading-none text-red-400 shadow-[0_0_12px_rgba(248,113,113,0.32)] transition-colors hover:border-red-400 hover:bg-red-500/15 hover:shadow-[0_0_16px_rgba(248,113,113,0.45)]">
                ×
              </button>
            </div>
            <div className="mb-3 rounded-lg border border-primary/20 bg-black/40 px-3 py-2.5">
              <p className="text-sm font-semibold leading-none text-cyan-400">{clientRecordName(pendingClient) || '—'}</p>
              <p className="mt-1.5 text-sm font-medium leading-none text-white">{pendingClient.email || '—'}</p>
              <p className="mt-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Zostatok <span className="ml-2 whitespace-nowrap text-base font-bold normal-case tracking-normal text-primary">{formatCreditUnits(pendingClient.balance, language)}</span>
              </p>
            </div>
            <label className="block">
              <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Suma kreditov</span>
              <input
                type="text"
                inputMode="decimal"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
                placeholder="0,00"
                disabled={adjustingId === pendingClient.id}
                autoFocus
                className={amountField}
              />
            </label>
            <div className="mt-3 flex justify-end gap-3">
              <button type="button" onClick={closeCredit} disabled={adjustingId === pendingClient.id} className={cancelClass}>
                Zrušiť
              </button>
              <button type="button" onClick={confirmAdjust} disabled={adjustingId === pendingClient.id} className={confirmClass}>
                {confirmLabel}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
      <div className="admin-clients-toolbar flex items-center gap-3 border-b border-primary/30 bg-[#0a192f] px-4 py-2.5">
        <div className="mr-auto inline-flex h-[42px] shrink-0 items-center gap-3" role="group" aria-label="Filter podľa prihlásenia">
          <button
            type="button"
            aria-pressed={presence === 'all'}
            onClick={() => setPresence('all')}
            className={`inline-flex h-[42px] shrink-0 items-center gap-2 rounded-md border px-4 text-sm font-bold uppercase tracking-wide transition-colors ${presence === 'all' ? 'border-[#00f2ff] bg-[#00f2ff]/20 text-[#00f2ff] shadow-[0_0_16px_rgba(0,242,255,0.55)]' : 'border-white/20 bg-white/5 text-white/70 hover:border-[#00f2ff]/60 hover:text-[#00f2ff]'}`}
          >
            <span>Všetci</span>
            <span className="text-2xl font-bold leading-none tabular-nums text-cyan-300">{loading ? '—' : clients.length}</span>
          </button>
          <button
            type="button"
            aria-pressed={presence === 'online'}
            onClick={() => setPresence('online')}
            className={`inline-flex h-[42px] shrink-0 items-center gap-2 rounded-md border px-4 text-sm font-bold uppercase tracking-wide transition-colors ${presence === 'online' ? 'border-[#22c55e] bg-[#22c55e]/20 text-[#4ade80] shadow-[0_0_16px_rgba(34,197,94,0.55)]' : 'border-white/20 bg-white/5 text-white/70 hover:border-[#22c55e]/60 hover:text-[#4ade80]'}`}
          >
            <ConnectionDot online decorative label="Prihlásení" />
            <span>Prihlásení</span>
            <span className="text-2xl font-bold leading-none tabular-nums text-green-400">{loading ? '—' : onlineCount}</span>
          </button>
          <button
            type="button"
            aria-pressed={presence === 'offline'}
            onClick={() => setPresence('offline')}
            className={`inline-flex h-[42px] shrink-0 items-center gap-2 rounded-md border px-4 text-sm font-bold uppercase tracking-wide transition-colors ${presence === 'offline' ? 'border-[#ef4444] bg-[#ef4444]/20 text-[#fca5a5] shadow-[0_0_16px_rgba(239,68,68,0.55)]' : 'border-white/20 bg-white/5 text-white/70 hover:border-[#ef4444]/60 hover:text-[#fca5a5]'}`}
          >
            <ConnectionDot online={false} decorative label="Odhlásení" />
            <span>Odhlásení</span>
            <span className="text-2xl font-bold leading-none tabular-nums text-red-400">{loading ? '—' : offlineCount}</span>
          </button>
        </div>
        <div className="relative w-56 shrink-0">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Hľadať klienta..."
            className="h-[42px] w-full rounded-md border border-primary/70 bg-transparent py-2 pl-9 pr-4 text-base leading-6 text-foreground shadow-[0_0_16px_rgba(0,242,255,0.28)] placeholder:text-muted-foreground transition-shadow hover:border-primary hover:shadow-[0_0_16px_rgba(0,242,255,0.45)] focus:border-primary focus:outline-none focus:shadow-[0_0_16px_rgba(0,242,255,0.45)]"
          />
        </div>
      </div>
      <div className="admin-clients-scroll max-h-[calc(100vh-18.5rem)] overflow-auto">
        <table className={sheetGrid}>
          <thead className="contents">
            <tr className="contents">
              <th className={`${nameCell} ${headChrome}`}>Meno</th>
              <th className={`${emailCell} ${headChrome}`}>E-mail</th>
              <th className={`${balanceCell} ${headChrome} justify-center text-center`}>Zostatok</th>
              <th className={`${visitsCell} ${headChrome}`}>Návštevy</th>
              <th className={`${activityCell} ${headChrome}`}>Posledná aktivita</th>
              <th className={`${creditCell} ${headChrome} justify-center px-2 py-1 text-center`}>Úprava kreditov</th>
            </tr>
          </thead>
          <tbody className="contents">
            {loading ? (
              <tr className="contents">
                <td colSpan={6} className="col-span-6 py-12 text-center text-muted-foreground">Načítavam klientov...</td>
              </tr>
            ) : visible.length === 0 ? (
              <tr className="contents">
                <td colSpan={6} className="col-span-6 py-12 text-center text-muted-foreground">Žiadni klienti</td>
              </tr>
            ) : visible.map((client) => {
              const busy = adjustingId === client.id;
              const active = selectedId === client.id;
              const label = clientRecordName(client);
              const rowBg = 'cursor-pointer border-b border-slate-800/60';
              const picked = active ? ' bg-[#0b2430] shadow-[inset_0_0_18px_rgba(0,242,255,0.16)]' : '';
              const actionButton = 'inline-flex h-full min-w-0 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border px-1.5 text-sm font-bold uppercase tracking-wide transition-colors duration-200 disabled:cursor-not-allowed disabled:opacity-60';
              return (
                <tr key={client.id} className="contents" onClick={() => setSelectedId(client.id)}>
                  <td className={`${nameCell} min-h-8 ${rowBg}${picked}`}>
                    <ConnectionDot
                      online={onlineIds.has(client.id)}
                      size="md"
                      label={onlineIds.has(client.id) ? 'Prihlásený' : 'Offline'}
                      className="mr-2"
                    />
                    <span className="text-base font-semibold leading-none text-cyan-400">{label || '—'}</span>
                    {client.closed ? (
                      <span className="ml-2 inline-flex h-5 items-center rounded border border-red-400/70 bg-red-500/15 px-1.5 text-[10px] font-bold uppercase leading-none tracking-wide text-red-300">
                        Zrušený
                      </span>
                    ) : null}
                  </td>
                  <td className={`${emailCell} min-h-8 ${rowBg}${picked}`}>
                    <span className="text-base font-medium leading-none text-white">{client.email || '—'}</span>
                  </td>
                  <td className={`${balanceCell} min-h-8 ${rowBg}${picked} justify-end text-right`}>
                    <span className="whitespace-nowrap text-base font-bold leading-none tabular-nums text-primary">{formatClientBalanceKr(client.balance)}</span>
                  </td>
                  <td className={`${visitsCell} min-h-8 ${rowBg}${picked}`}>
                    <span className="text-base font-bold leading-none tabular-nums text-white">{activity[client.id]?.visits ?? 0}</span>
                  </td>
                  <td className={`${activityCell} min-h-8 ${rowBg}${picked}`}>
                    <span className="text-sm font-medium leading-none text-white">{formatActivity(activity[client.id]?.lastVisit ?? null)}</span>
                  </td>
                  <td className={`${creditCell} h-8 min-h-8 ${rowBg} items-stretch self-stretch p-0`} onClick={(event) => event.stopPropagation()}>
                    <div className="grid h-full min-h-8 w-full grid-cols-2 items-stretch gap-1 px-0.5">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => openCredit(client, 'add')}
                        className={`${actionButton} border-primary/80 bg-primary/10 text-primary shadow-[0_0_12px_rgba(0,242,255,0.28)] hover:border-primary hover:bg-primary/16 hover:shadow-[0_0_14px_rgba(0,242,255,0.4)]`}
                      >
                        <Plus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        Pripísať
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => openCredit(client, 'subtract')}
                        className={`${actionButton} border-red-400/70 bg-red-500/10 text-red-400 shadow-[0_0_12px_rgba(248,113,113,0.28)] hover:border-red-400 hover:bg-red-500/16 hover:shadow-[0_0_14px_rgba(248,113,113,0.4)]`}
                      >
                        <Minus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        Odrátať
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default ClientCredits;
