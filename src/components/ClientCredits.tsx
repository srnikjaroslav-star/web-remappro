import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Globe, Search, Settings } from 'lucide-react';
import { toast } from 'sonner';
import ClientModerationDialog from '@/components/ClientModerationDialog';
import ConnectionDot from '@/components/ConnectionDot';
import { fetchSystemStatusFromDB } from '@/components/SystemStatus';
import { adjustClientCredits, loadClientBilling, loadCreditClients, loadPortalActivityByClient, portalActivityFromAddress, readPortalActivity, readCreditBalance, type PortalActivity } from '@/lib/clientProfile';
import { clientRecordName, companyFromMetadata, joinProfileName } from '@/lib/profileName';
import { accountClosedStamp } from '@/lib/accountAccess';
import { profileLanguage } from '@/lib/clientLanguage';
import { holdFromModeration, type ModerationMode, type ModerationScope } from '@/lib/accountModeration';
import { supabase } from '@/lib/supabase';

type ClientAccount = {
  id: string;
  email: string;
  name: string;
  company?: string;
  balance: number;
  closed?: boolean;
  moderationStatus: ModerationMode;
  moderationUntil: string | null;
  moderationScope: ModerationScope | null;
  moderationReason: string;
  language: 'SK' | 'EN';
};

const formatClientBalanceKr = (value: number) => {
  const amount = Number.isFinite(value) ? value : 0;
  const number = Number.isInteger(amount)
    ? String(amount)
    : amount.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
  return `${number} KR`;
};

const formatActivity = (value: string | null) => {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

const headChrome = 'sticky top-0 z-50 h-8 whitespace-nowrap border-b border-primary/30 bg-[#0a192f] px-3 py-1 text-left text-sm font-bold uppercase tracking-wide text-white';
const activityColumn = 'calc(16ch + 0.5rem + 1px)';
const languageColumn = '3.4rem';
const emailColumn = 'calc(35% - (16ch + 0.5rem + 1px) - 3.4rem)';
const bodyCell = 'h-8 whitespace-nowrap border-b border-r border-slate-500 border-slate-800/60 px-2 py-1 align-middle';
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
      moderationStatus: 'active',
      moderationUntil: null,
      moderationScope: null,
      moderationReason: '',
      language: profileLanguage(meta.language) ?? 'SK',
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
  const [clients, setClients] = useState<ClientAccount[]>(clientsCache?.clients ?? []);
  const [loading, setLoading] = useState(!clientsCache);
  const [query, setQuery] = useState('');
  const [presence, setPresence] = useState<'all' | 'online' | 'offline'>('all');
  const [amount, setAmount] = useState('');
  const [pending, setPending] = useState<PendingCredit | null>(null);
  const [adjustingId, setAdjustingId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [moderationId, setModerationId] = useState<string | null>(null);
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
  const moderationClient = clients.find((client) => client.id === moderationId) ?? null;
  const cancelClass = 'inline-flex h-[42px] items-center gap-2 rounded-none border border-primary/80 bg-primary/10 px-4 text-sm font-bold uppercase tracking-wide text-primary shadow-[0_0_14px_rgba(0,242,255,0.32)] transition-colors hover:border-primary hover:bg-primary/16 hover:shadow-[0_0_16px_rgba(0,242,255,0.42)] disabled:opacity-60';
  const confirmClass = pending?.direction === 'subtract'
    ? 'inline-flex h-[42px] items-center gap-2 rounded-none border border-[rgba(244,63,94,0.45)] bg-[rgba(244,63,94,0.14)] px-4 text-sm font-bold uppercase tracking-wide text-[#fda4af] transition-colors hover:border-[rgba(244,63,94,0.7)] hover:bg-[rgba(244,63,94,0.22)] disabled:opacity-60'
    : 'inline-flex h-[42px] items-center gap-2 rounded-none border border-[rgba(16,185,129,0.45)] bg-[rgba(16,185,129,0.14)] px-4 text-sm font-bold uppercase tracking-wide text-[#34d399] transition-colors hover:border-[rgba(16,185,129,0.7)] hover:bg-[rgba(16,185,129,0.22)] disabled:opacity-60';

  return (
    <div className="admin-clients h-fit w-full max-w-full shrink-0 overflow-x-hidden rounded-xl border border-primary/20 bg-background/40 shadow-[0_0_30px_rgba(59,130,246,0.15)] backdrop-blur-xl">
      {pendingClient && pending && createPortal(
        <div className="admin-credit-overlay fixed inset-0 z-[80] flex items-center justify-center bg-black/70 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="credit-edit-title"
            className="admin-credit-dialog w-full max-w-md rounded-xl border border-primary/40 bg-[#070d16] p-4 shadow-[0_0_30px_rgba(0,242,255,0.22)]"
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
                Zostatok <span className="ml-2 whitespace-nowrap text-base font-bold normal-case tracking-normal text-primary">{formatClientBalanceKr(pendingClient.balance)}</span>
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
      <div className="admin-clients-scroll max-h-[calc(100dvh-13.25rem)] max-w-full overflow-x-hidden overflow-y-auto">
        <table className="w-full table-fixed text-base">
          <colgroup>
            <col style={{ width: '30%' }} />
            <col style={{ width: emailColumn, fontSize: '0.875rem' }} />
            <col style={{ width: languageColumn }} />
            <col style={{ width: '10%' }} />
            <col style={{ width: '9%' }} />
            <col style={{ width: activityColumn, fontSize: '0.875rem' }} />
            <col style={{ width: '4%' }} />
            <col style={{ width: '3%' }} />
            <col style={{ width: '9%' }} />
          </colgroup>
          <thead>
            <tr>
              <th className={`${headChrome} border-r border-slate-500`} title="Meno">Meno</th>
              <th className={`${headChrome} border-r border-slate-500`} style={{ width: emailColumn }} title="E-mail">E-mail</th>
              <th
                className={`${headChrome} !px-1 border-r border-slate-500 text-center`}
                style={{ width: languageColumn, minWidth: languageColumn, maxWidth: languageColumn }}
                title="Jazyk nastavený na Klientskom Portáli (SK / EN)"
                aria-label="Jazyk nastavený na Klientskom Portáli (SK / EN)"
              >
                <Globe className="mx-auto h-4 w-4 text-[#38bdf8]" aria-hidden="true" />
              </th>
              <th className={`${headChrome} border-r border-slate-500 text-center`} title="Kredity">Kredity</th>
              <th className={`${headChrome} border-r border-slate-500 text-center`} title="Návštevy">Návštevy</th>
              <th className={`${headChrome} !px-1 !text-center border-r border-slate-500`} style={{ width: activityColumn, minWidth: activityColumn, maxWidth: activityColumn }} title="Aktivita">Aktivita</th>
              <th className={`${headChrome} !px-1 border-r border-slate-500 text-center`} title="Stav">Stav</th>
              <th className={`${headChrome} !px-1 border-r border-slate-500 text-center`} title="Správa" aria-label="Správa">
                <Settings className="mx-auto h-4 w-4" aria-hidden="true" />
              </th>
              <th className={`${headChrome} !px-1 text-center`} title="Úprava">Úprava</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={9} className="py-12 text-center text-muted-foreground">Načítavam klientov...</td>
              </tr>
            ) : visible.length === 0 ? (
              <tr>
                <td colSpan={9} className="py-12 text-center text-muted-foreground">Žiadni klienti</td>
              </tr>
            ) : visible.map((client) => {
              const busy = adjustingId === client.id;
              const active = selectedId === client.id;
              const label = clientRecordName(client);
              const picked = active ? ' bg-[#0b2430] shadow-[inset_0_0_18px_rgba(0,242,255,0.16)]' : '';
              const hold = client.closed
                ? { orders: true, credits: true }
                : holdFromModeration({
                  moderation_status: client.moderationStatus,
                  moderation_until: client.moderationUntil,
                  moderation_scope: client.moderationScope,
                });
              const statusTitle = client.closed || client.moderationStatus === 'closed'
                ? 'Zrušený účet'
                : hold.orders || hold.credits
                  ? 'Časové obmedzenie'
                  : 'Aktívny účet';
              const statusDot = statusTitle === 'Zrušený účet'
                ? 'bg-red-400 shadow-[0_0_8px_rgba(248,113,113,0.9)]'
                : statusTitle === 'Časové obmedzenie'
                  ? 'bg-amber-300 shadow-[0_0_8px_rgba(252,211,77,0.9)]'
                  : 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]';
              const visits = String(activity[client.id]?.visits ?? 0);
              const portalLanguage = client.language === 'EN' ? 'EN' : 'SK';
              const lastVisit = formatActivity(activity[client.id]?.lastVisit ?? null);
              const balanceLabel = formatClientBalanceKr(client.balance);
              const actionButton = 'inline-flex h-8 w-[3.15rem] shrink-0 items-center justify-center whitespace-nowrap rounded-md border px-1 text-sm font-bold uppercase tracking-wide transition-colors duration-200 disabled:cursor-not-allowed disabled:opacity-60 md:w-auto md:min-w-0 md:flex-1';
              return (
                <tr key={client.id} className="cursor-pointer" onClick={() => setSelectedId(client.id)}>
                  <td className={`${bodyCell}${picked}`} data-label="Meno" title={label || '—'}>
                    <div className="flex min-w-0 items-center">
                      <ConnectionDot
                        online={onlineIds.has(client.id)}
                        size="md"
                        label={onlineIds.has(client.id) ? 'Prihlásený' : 'Offline'}
                        className="mr-2 shrink-0"
                      />
                      <span className="min-w-0 text-base font-semibold leading-none text-cyan-400">{label || '—'}</span>
                    </div>
                  </td>
                  <td className={`${bodyCell}${picked}`} data-label="E-mail" title={client.email || '—'}>
                    <span className="text-base font-medium leading-none text-white">{client.email || '—'}</span>
                  </td>
                  <td
                    className={`${bodyCell} !px-1 text-center${picked}`}
                    data-label="Jazyk"
                    style={{ width: languageColumn, minWidth: languageColumn, maxWidth: languageColumn }}
                    title={portalLanguage === 'EN' ? 'Klientsky portál: EN' : 'Klientsky portál: SK'}
                  >
                    <span className={`flex h-5 w-full max-w-full items-center justify-center rounded px-1 text-xs font-bold leading-none tracking-wide md:h-full ${portalLanguage === 'EN' ? 'border border-amber-300/75 bg-amber-300/15 text-amber-200' : 'border border-sky-400/75 bg-sky-400/15 text-sky-300'}`}>
                      {portalLanguage}
                    </span>
                  </td>
                  <td className={`${bodyCell} text-center${picked}`} data-label="Kredity" title={balanceLabel}>
                    <span className="inline-block w-full text-center text-base font-bold leading-none tabular-nums text-primary">{balanceLabel}</span>
                  </td>
                  <td className={`${bodyCell} text-center${picked}`} data-label="Návštevy" title={visits}>
                    <span className="text-base font-bold leading-none tabular-nums text-white">{visits}</span>
                  </td>
                  <td className={`${bodyCell} !px-1 text-center text-sm${picked}`} data-label="Aktivita" style={{ width: activityColumn, minWidth: activityColumn, maxWidth: activityColumn }} title={lastVisit === '—' ? 'Zatiaľ bez aktivity' : lastVisit}>
                    <span className="text-sm font-medium leading-none tabular-nums text-white">{lastVisit}</span>
                  </td>
                  <td className={`${bodyCell} !px-1 !py-0 text-center${picked}`} data-label="Stav" title={statusTitle}>
                    <span className={`mx-auto inline-block h-2.5 w-2.5 rounded-full ${statusDot}`} />
                  </td>
                  <td className={`${bodyCell} relative overflow-hidden !px-0 !py-0 text-center${picked}`} data-label="Správa" onClick={(event) => event.stopPropagation()}>
                    <button
                      type="button"
                      aria-label="Správa účtu"
                      title="Správa účtu"
                      onClick={() => setModerationId(client.id)}
                      className="inline-flex h-6 w-6 min-w-0 max-w-full box-border items-center justify-center overflow-hidden rounded-md border border-primary/80 bg-primary/15 text-sm leading-none text-primary shadow-[inset_0_0_8px_rgba(0,242,255,0.45)] transition-[box-shadow,background-color,border-color] duration-200 hover:border-primary hover:bg-primary/30 hover:shadow-[inset_0_0_16px_rgba(0,242,255,0.9)] hover:[&_svg]:drop-shadow-[0_0_6px_rgba(0,242,255,0.95)] md:absolute md:inset-0 md:h-auto md:w-auto"
                    >
                      <Settings className="h-5 w-5 max-h-full max-w-full drop-shadow-[0_0_3px_rgba(0,242,255,0.7)] transition-[filter] duration-200" aria-hidden="true" />
                    </button>
                  </td>
                  <td className={`${bodyCell} !border-r-0 !p-0${picked}`} data-label="Úprava" onClick={(event) => event.stopPropagation()}>
                    <div className="flex h-8 w-full items-center justify-center gap-0.5 px-0.5">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => openCredit(client, 'add')}
                        className={`${actionButton} border-[rgba(16,185,129,0.45)] bg-[rgba(16,185,129,0.14)] text-[#34d399] hover:border-[rgba(16,185,129,0.75)] hover:bg-[rgba(16,185,129,0.28)]`}
                      >
                        + KR
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => openCredit(client, 'subtract')}
                        className={`${actionButton} border-[rgba(244,63,94,0.45)] bg-[rgba(244,63,94,0.14)] text-[#fda4af] hover:border-[rgba(244,63,94,0.75)] hover:bg-[rgba(244,63,94,0.28)]`}
                      >
                        - KR
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {moderationClient ? (
        <ClientModerationDialog
          client={moderationClient}
          onClose={() => setModerationId(null)}
          onSaved={(next) => {
            const apply = (item: ClientAccount) => item.id === next.id ? { ...item, ...next } : item;
            setClients((current) => current.map(apply));
            if (clientsCache) clientsCache = { ...clientsCache, clients: clientsCache.clients.map(apply) };
          }}
        />
      ) : null}
    </div>
  );
};

export default ClientCredits;
