import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Copy, Plus, Search, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { loadServiceCatalog, notifyServiceCatalogChanged, peekServiceCatalog, subscribeServiceCatalog, type CatalogService } from '@/lib/serviceCatalog';
import { CATEGORY_STAGE_DIESEL, CATEGORY_STAGE_PETROL, CATEGORY_TCU } from '@/lib/stageOptions';
import { loadSharedServiceNotes, readCachedServiceNotes, saveServiceNote, subscribeServiceNotes, type ServiceNotes } from '@/lib/serviceNotes';
import { useLanguage } from '@/i18n/LanguageContext';
import { supabase } from '@/lib/supabase';

type Draft = {
  id: string;
  name: string;
  description: string;
  category: string;
  price: string;
};

const STAGE_DIESEL = /^stage\s*1\s*diesel\s*[·|:–—-]\s*(.+)$/i;
const STAGE_PETROL = /^stage\s*1\s*(?:gasoline\s*\/\s*petrol|gasoline|petrol)\s*[·|:–—-]\s*(.+)$/i;

const SERVICE_GROUPS = [
  { id: 'emission', stored: 'Emission Control', labelKey: 'catEmission', tone: 'tone-emission', color: '#38bdf8' },
  { id: 'engine', stored: 'Engine Functions', labelKey: 'catEngine', tone: 'tone-engine', color: '#a3e635' },
  { id: 'stage1-diesel', stored: CATEGORY_STAGE_DIESEL, labelKey: 'catStageDiesel', tone: 'tone-stage-diesel', color: '#fbbf24' },
  { id: 'stage1-petrol', stored: CATEGORY_STAGE_PETROL, labelKey: 'catStagePetrol', tone: 'tone-stage-petrol', color: '#ea580c' },
  { id: 'tcu', stored: CATEGORY_TCU, labelKey: 'catTcu', tone: 'tone-tcu', color: '#2dd4bf' },
  { id: 'security', stored: 'Security', labelKey: 'catSecurity', tone: 'tone-security', color: '#c084fc' },
] as const;

const emptyDraft = (): Draft => ({
  id: '',
  name: '',
  description: '',
  category: 'emission',
  price: '',
});

const groupById = (id: string) => SERVICE_GROUPS.find((group) => group.id === id);

const visualGroup = (service: { name: string; category: string }) => {
  if (service.category === 'Emission Control') return 'emission';
  if (service.category === 'Engine Functions') return 'engine';
  if (service.category === 'Security') return 'security';
  if (service.category === CATEGORY_TCU) return 'tcu';
  if (service.category === CATEGORY_STAGE_DIESEL) return 'stage1-diesel';
  if (service.category === CATEGORY_STAGE_PETROL) return 'stage1-petrol';
  if (service.category === 'Performance') {
    const name = service.name.trim();
    if (STAGE_DIESEL.test(name)) return 'stage1-diesel';
    if (STAGE_PETROL.test(name)) return 'stage1-petrol';
    if (/\bTCU\b/i.test(name)) return 'tcu';
    return 'performance';
  }
  return service.category;
};

const storedCategory = (choice: string) => {
  const group = groupById(choice);
  if (group) return group.stored;
  if (choice === 'performance') return 'Performance';
  return choice;
};

const choiceTone = (id: string) => groupById(id)?.tone ?? (id === 'performance' ? 'tone-performance' : 'tone-legacy');

const choiceColor = (id: string) => groupById(id)?.color ?? (id === 'performance' ? '#fbbf24' : '#e5e7eb');

const readPrice = (value: string) => {
  const price = Math.round(Number(value.trim().replace(',', '.')) * 100) / 100;
  if (!Number.isFinite(price) || price < 0 || price > 100000) return null;
  return price;
};

const fieldClass = 'h-11 w-full rounded-md border border-primary/70 bg-[#0a192f] px-3 text-sm text-foreground shadow-[0_0_16px_rgba(0,242,255,0.28)] focus:border-primary focus:outline-none focus:shadow-[0_0_16px_rgba(0,242,255,0.45)]';

const choiceLabel = (id: string, translate: (key: 'catEmission' | 'catEngine' | 'catPerformance' | 'catSecurity' | 'catStageDiesel' | 'catStagePetrol' | 'catTcu') => string) => {
  const group = groupById(id);
  if (group) return translate(group.labelKey);
  if (id === 'performance' || id === 'Performance') return translate('catPerformance');
  if (id === 'Emission Control') return translate('catEmission');
  if (id === 'Engine Functions') return translate('catEngine');
  if (id === 'Security') return translate('catSecurity');
  if (id === CATEGORY_TCU) return translate('catTcu');
  if (id === CATEGORY_STAGE_DIESEL) return translate('catStageDiesel');
  if (id === CATEGORY_STAGE_PETROL) return translate('catStagePetrol');
  return id;
};

const CategorySelect = ({
  value,
  categories,
  onChange,
}: {
  value: string;
  categories: string[];
  onChange: (category: string) => void;
}) => {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const [scrollColor, setScrollColor] = useState(() => choiceColor(value));
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setScrollColor(choiceColor(value));
    const close = (event: MouseEvent) => {
      const target = event.target;
      if (target instanceof Node && rootRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', close, true);
    return () => document.removeEventListener('mousedown', close, true);
  }, [open, value]);

  return (
    <div
      ref={rootRef}
      className="relative"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open) return;
        event.stopPropagation();
        setOpen(false);
      }}
    >
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        className={`service-category-box ${choiceTone(value)} flex h-11 w-full items-center justify-between rounded-md px-3 text-left text-sm font-normal`}
      >
        <span className="truncate">{choiceLabel(value, t)}</span>
        <ChevronDown className="h-4 w-4 shrink-0" />
      </button>
      {open ? (
        <div
          role="listbox"
          className="service-category-list absolute left-0 right-0 top-[calc(100%+2px)] z-40 max-h-72 overflow-y-auto"
          style={{ '--c-scroll': scrollColor } as CSSProperties}
        >
          {categories.map((category) => (
            <button
              key={category}
              type="button"
              role="option"
              aria-selected={category === value}
              onMouseEnter={() => setScrollColor(choiceColor(category))}
              onFocus={() => setScrollColor(choiceColor(category))}
              onClick={() => {
                onChange(category);
                setOpen(false);
              }}
              className={`service-category-item ${choiceTone(category)} block w-full text-left text-sm font-normal ${category === value ? 'is-selected' : ''}`}
            >
              {choiceLabel(category, t)}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
};

const adminCreditLabel = (value: number) => {
  const amount = Number.isFinite(value) ? value : 0;
  const text = Number.isInteger(amount) ? String(amount) : amount.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
  return `${text}KR`;
};

const NoteEmptyIcon = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true" className="h-4 w-4 shrink-0">
    <path d="M3.4 2.2h6.05L12.6 5.15V13.8H3.4z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
    <path d="M9.15 2.35V5.25h3.2" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
  </svg>
);

const NoteSavedIcon = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true" className="h-4 w-4 shrink-0">
    <path d="M3.4 2.2h6.05L12.6 5.15V13.8H3.4z" fill="currentColor" fillOpacity="0.35" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
    <path d="M5.5 8.05h4.7M5.5 10.35h3.15" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
  </svg>
);

const AdminServices = () => {
  const { t } = useLanguage();
  const knownCatalog = peekServiceCatalog();
  const [services, setServices] = useState<CatalogService[]>(knownCatalog ?? []);
  const [loading, setLoading] = useState(!knownCatalog);
  const [query, setQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [categoryMenuOpen, setCategoryMenuOpen] = useState(false);
  const [categoryHighlight, setCategoryHighlight] = useState('');
  const categoryMenuRef = useRef<HTMLDivElement>(null);
  const categoryFilterButtonRef = useRef<HTMLButtonElement>(null);
  const categoryMenuOpenRef = useRef(false);
  const categoryHighlightRef = useRef('');
  categoryMenuOpenRef.current = categoryMenuOpen;
  categoryHighlightRef.current = categoryHighlight;
  const filterOptionValuesRef = useRef<string[]>(['']);
  const moveCategoryHighlight = (direction: 1 | -1) => {
    const values = filterOptionValuesRef.current;
    const base = categoryMenuOpenRef.current ? categoryHighlightRef.current : categoryFilter;
    const index = Math.max(0, values.indexOf(base));
    const next = values[(index + direction + values.length) % values.length];
    categoryHighlightRef.current = next;
    categoryMenuOpenRef.current = true;
    setCategoryHighlight(next);
    setCategoryMenuOpen(true);
  };
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [creating, setCreating] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<Draft>(emptyDraft);
  const [busy, setBusy] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<CatalogService | null>(null);
  const [notes, setNotes] = useState<ServiceNotes>(readCachedServiceNotes);
  const [noteService, setNoteService] = useState<CatalogService | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [noteCopied, setNoteCopied] = useState(false);
  const [noteSaving, setNoteSaving] = useState(false);
  const notesRef = useRef(notes);
  const noteServiceRef = useRef(noteService);
  const noteDraftRef = useRef(noteDraft);
  notesRef.current = notes;
  noteServiceRef.current = noteService;
  noteDraftRef.current = noteDraft;
  const applySharedNotes = useCallback((next: ServiceNotes) => {
    const open = noteServiceRef.current;
    if (open && noteDraftRef.current === (notesRef.current[open.id] ?? '')) {
      const fresh = next[open.id] ?? '';
      noteDraftRef.current = fresh;
      setNoteDraft(fresh);
    }
    notesRef.current = next;
    setNotes(next);
  }, []);

  useEffect(() => {
    if (!noteService) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setNoteService(null);
      setNoteCopied(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [noteService]);

  useEffect(() => {
    if (!noteService) return;
    const root = document.documentElement;
    if (window.innerWidth > 480 || root.dataset.platform === 'android') return;
    const body = document.body;
    const previousRoot = root.style.overflowX;
    const previousBody = body.style.overflowX;
    const previousWidth = body.style.width;
    const previousMaxWidth = body.style.maxWidth;
    const place = () => {
      root.scrollLeft = 0;
      body.scrollLeft = 0;
      const overlay = document.querySelector('.service-note-overlay');
      const viewport = window.visualViewport;
      if (!(overlay instanceof HTMLElement) || !viewport) return;
      const width = Math.round(viewport.width);
      const height = Math.round(viewport.height);
      overlay.style.left = `${viewport.offsetLeft}px`;
      overlay.style.top = `${viewport.offsetTop}px`;
      overlay.style.right = 'auto';
      overlay.style.bottom = 'auto';
      overlay.style.width = `${width}px`;
      overlay.style.height = `${height}px`;
      overlay.style.maxWidth = `${width}px`;
      overlay.style.maxHeight = `${height}px`;
    };
    root.style.overflowX = 'hidden';
    body.style.overflowX = 'hidden';
    body.style.width = '100%';
    body.style.maxWidth = '100%';
    place();
    requestAnimationFrame(place);
    const viewport = window.visualViewport;
    viewport?.addEventListener('resize', place);
    viewport?.addEventListener('scroll', place);
    window.addEventListener('scroll', place);
    return () => {
      viewport?.removeEventListener('resize', place);
      viewport?.removeEventListener('scroll', place);
      window.removeEventListener('scroll', place);
      const overlay = document.querySelector('.service-note-overlay');
      if (overlay instanceof HTMLElement) overlay.removeAttribute('style');
      root.style.overflowX = previousRoot;
      body.style.overflowX = previousBody;
      body.style.width = previousWidth;
      body.style.maxWidth = previousMaxWidth;
      const top = window.scrollY;
      root.scrollLeft = 0;
      body.scrollLeft = 0;
      window.scrollTo(0, top);
    };
  }, [noteService]);

  const openNote = (service: CatalogService) => {
    const draft = notesRef.current[service.id] ?? '';
    noteDraftRef.current = draft;
    noteServiceRef.current = service;
    setNoteCopied(false);
    setNoteDraft(draft);
    setNoteService(service);
  };

  const closeNote = () => {
    noteServiceRef.current = null;
    setNoteService(null);
    setNoteCopied(false);
  };

  const saveNote = async () => {
    if (!noteService || noteSaving) return;
    setNoteSaving(true);
    const saved = await saveServiceNote(noteService.id, noteDraft);
    setNoteSaving(false);
    if (!saved) {
      toast.error('Poznámku sa nepodarilo uložiť.');
      return;
    }
    applySharedNotes(saved);
    noteServiceRef.current = null;
    setNoteService(null);
    setNoteCopied(false);
  };

  const copyNote = async () => {
    const text = noteDraft;
    let copied = false;
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
    } catch {
      const helper = document.createElement('textarea');
      helper.value = text;
      helper.setAttribute('readonly', '');
      helper.style.position = 'fixed';
      helper.style.left = '-9999px';
      document.body.appendChild(helper);
      helper.select();
      copied = document.execCommand('copy');
      helper.remove();
    }
    if (!copied) {
      toast.error('Text sa nepodarilo skopírovať.');
      return;
    }
    setNoteCopied(true);
    window.setTimeout(() => setNoteCopied(false), 1500);
  };

  const reload = async () => {
    try {
      setServices(await loadServiceCatalog(true));
    } catch {
      toast.error('Služby sa nepodarilo načítať.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    reload();
    return subscribeServiceCatalog(() => {
      reload();
    });
  }, []);

  useEffect(() => {
    let active = true;
    loadSharedServiceNotes().then((next) => {
      if (active) applySharedNotes(next);
    });
    const stop = subscribeServiceNotes((next) => {
      if (active) applySharedNotes(next);
    });
    return () => {
      active = false;
      stop();
    };
  }, [applySharedNotes]);

  useEffect(() => {
    if (!categoryMenuOpen) return;
    const mark = categoryHighlight || 'all';
    categoryMenuRef.current?.querySelector<HTMLElement>(`[data-category="${CSS.escape(mark)}"]`)?.focus({ preventScroll: true });
    const close = (event: MouseEvent) => {
      const target = event.target;
      if (target instanceof Node && categoryMenuRef.current?.contains(target)) return;
      setCategoryMenuOpen(false);
    };
    document.addEventListener('mousedown', close, true);
    return () => document.removeEventListener('mousedown', close, true);
  }, [categoryMenuOpen, categoryHighlight]);

  const filterOptions = useMemo(() => {
    const options: Array<{ value: string; label: string; tone: string }> = [
      { value: '', label: 'Všetky kategórie', tone: 'tone-all' },
      ...SERVICE_GROUPS.map((group) => ({ value: group.id, label: t(group.labelKey), tone: group.tone })),
    ];
    const known = new Set(options.map((option) => option.value));
    for (const service of services) {
      const id = visualGroup(service);
      if (known.has(id)) continue;
      known.add(id);
      options.push({ value: id, label: choiceLabel(id, t), tone: choiceTone(id) });
    }
    return options;
  }, [services, t]);
  filterOptionValuesRef.current = filterOptions.map((option) => option.value);

  const modalCategories = (current: string) => {
    const ids: string[] = SERVICE_GROUPS.map((group) => group.id);
    if (current && !ids.includes(current)) ids.push(current);
    return ids;
  };

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const rank = (id: string) => {
      const index = SERVICE_GROUPS.findIndex((group) => group.id === id);
      return index === -1 ? SERVICE_GROUPS.length : index;
    };
    return services
      .filter((service) => !categoryFilter || visualGroup(service) === categoryFilter)
      .filter((service) => !needle || [service.name, service.category, service.description, choiceLabel(visualGroup(service), t)].join(' ').toLowerCase().includes(needle))
      .sort((a, b) => rank(visualGroup(a)) - rank(visualGroup(b)) || a.name.localeCompare(b.name, 'sk'));
  }, [categoryFilter, query, services, t]);

  const beginEdit = (service: CatalogService) => {
    setPendingDelete(null);
    setEditingId(service.id);
    setEditDraft({
      id: service.id,
      name: service.name,
      description: service.description,
      category: visualGroup(service),
      price: service.price.toFixed(2).replace('.', ','),
    });
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditDraft(emptyDraft());
  };

  const closeCreate = () => {
    setCreating(false);
    setDraft(emptyDraft());
  };

  const save = async (current: Draft) => {
    const price = readPrice(current.price);
    if (!current.name.trim() || !current.category.trim() || price === null) {
      toast.error('Vyplňte názov, kategóriu a cenu.');
      return;
    }
    setBusy(true);
    const payload = {
      name: current.name.trim(),
      category: storedCategory(current.category.trim()),
      price,
    };
    const saved = current.id
      ? await supabase.from('services').update(payload).eq('id', current.id).select('id').maybeSingle()
      : await supabase.from('services').insert(payload).select('id').maybeSingle();
    const serviceId = saved.data?.id;
    if (saved.error || !serviceId) {
      setBusy(false);
      toast.error(saved.error?.code === '42501' ? 'Na úpravu služieb nemáte oprávnenie.' : 'Službu sa nepodarilo uložiť.');
      return;
    }
    setBusy(false);
    toast.success(current.id ? 'Služba bola upravená.' : 'Služba bola pridaná.');
    if (current.id) cancelEdit();
    else closeCreate();
    notifyServiceCatalogChanged();
    reload();
  };

  const closeDelete = () => {
    if (busy) return;
    setPendingDelete(null);
  };

  const confirmRemove = async () => {
    const service = pendingDelete;
    if (!service) return;
    setBusy(true);
    const removed = await supabase.from('services').delete().eq('id', service.id).select('id').maybeSingle();
    setBusy(false);
    setPendingDelete(null);
    if (removed.error || !removed.data?.id) {
      toast.error('Službu sa nepodarilo zmazať.');
      return;
    }
    if (editingId === service.id) cancelEdit();
    if (selectedId === service.id) setSelectedId(null);
    toast.success('Služba bola zmazaná.');
    notifyServiceCatalogChanged();
    reload();
  };

  return (
    <div className="admin-services space-y-3 lg:flex lg:min-h-0 lg:flex-1 lg:flex-col lg:overflow-hidden">
      {creating && createPortal(
        <div
          className="admin-service-modal fixed inset-0 z-[80] flex items-center justify-center bg-black/70 p-4"
          onClick={closeCreate}
          onKeyDown={(event) => { if (event.key === 'Escape') closeCreate(); }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="new-service-title"
            className="admin-sheet-dialog w-full max-w-md rounded-xl border border-primary/40 bg-[#070d16] p-4 shadow-[0_0_30px_rgba(0,242,255,0.22)]"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 id="new-service-title" className="text-2xl font-black uppercase leading-none tracking-[0.16em] text-primary">Nová služba</h2>
              <button type="button" onClick={closeCreate} aria-label="Zavrieť" className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-red-400/70 bg-red-500/10 text-xl leading-none text-red-400 shadow-[0_0_12px_rgba(248,113,113,0.32)] transition-colors hover:border-red-400 hover:bg-red-500/15 hover:shadow-[0_0_16px_rgba(248,113,113,0.45)]">
                ×
              </button>
            </div>
            <div className="grid gap-3">
              <label className="block">
                <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Názov</span>
                <input value={draft.name} onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))} className={fieldClass} maxLength={120} />
              </label>
              <label className="block">
                <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Kategória</span>
                <CategorySelect value={draft.category} categories={modalCategories(draft.category)} onChange={(category) => setDraft((current) => ({ ...current, category }))} />
              </label>
              <label className="block">
                <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Cena v kreditoch</span>
                <input value={draft.price} onChange={(event) => setDraft((current) => ({ ...current, price: event.target.value }))} inputMode="decimal" placeholder="0,00" className={`${fieldClass} text-center text-xl font-bold tabular-nums text-primary placeholder:text-primary/50`} />
              </label>
            </div>
            <div className="mt-3 flex justify-end gap-3">
              <button type="button" onClick={closeCreate} className="inline-flex h-[42px] items-center gap-2 rounded-none border border-red-400/70 bg-red-500/10 px-4 text-sm font-bold uppercase tracking-wide text-red-400 shadow-[0_0_14px_rgba(248,113,113,0.32)] transition-colors hover:border-red-400 hover:bg-red-500/16 hover:shadow-[0_0_16px_rgba(248,113,113,0.42)]">
                Zrušiť
              </button>
              <button type="button" onClick={() => save(draft)} disabled={busy} className="inline-flex h-[42px] items-center gap-2 rounded-none border border-primary/80 bg-primary/10 px-4 text-sm font-bold uppercase tracking-wide text-primary shadow-[0_0_14px_rgba(0,242,255,0.32)] transition-colors hover:border-primary hover:bg-primary/16 hover:shadow-[0_0_16px_rgba(0,242,255,0.42)] disabled:opacity-60">
                <Plus className="h-4 w-4" />
                Pridať službu
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
      {editingId && createPortal(
        <div
          className="admin-service-modal fixed inset-0 z-[80] flex items-center justify-center bg-black/70 p-4"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="edit-service-title"
            className="admin-sheet-dialog w-full max-w-md rounded-xl border border-primary/40 bg-[#070d16] p-4 shadow-[0_0_30px_rgba(0,242,255,0.22)]"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 id="edit-service-title" className="text-2xl font-black uppercase leading-none tracking-[0.16em] text-primary">Upraviť službu</h2>
            </div>
            <div className="grid gap-3">
              <label className="block">
                <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Názov</span>
                <input value={editDraft.name} onChange={(event) => setEditDraft((current) => ({ ...current, name: event.target.value }))} className={fieldClass} style={{ color: choiceColor(editDraft.category) }} maxLength={120} />
              </label>
              <label className="block">
                <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Kategória</span>
                <CategorySelect value={editDraft.category} categories={modalCategories(editDraft.category)} onChange={(category) => setEditDraft((current) => ({ ...current, category }))} />
              </label>
              <label className="block">
                <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Cena v kreditoch</span>
                <input value={editDraft.price} onChange={(event) => setEditDraft((current) => ({ ...current, price: event.target.value }))} inputMode="decimal" placeholder="0,00" className={`${fieldClass} text-center text-xl font-bold tabular-nums text-primary placeholder:text-primary/50`} />
              </label>
            </div>
            <div className="mt-3 flex justify-end gap-3">
              <button type="button" onClick={cancelEdit} className="inline-flex h-[42px] items-center gap-2 rounded-md border border-primary/80 bg-primary/10 px-4 text-sm font-bold uppercase tracking-wide text-primary shadow-[0_0_14px_rgba(0,242,255,0.32)] transition-colors hover:border-primary hover:bg-primary/16 hover:shadow-[0_0_16px_rgba(0,242,255,0.42)]">
                Zrušiť
              </button>
              <button type="button" onClick={() => save(editDraft)} disabled={busy} className="inline-flex h-[42px] items-center gap-2 rounded-md border border-green-400/80 bg-green-500/10 px-4 text-sm font-bold uppercase tracking-wide text-green-400 shadow-[0_0_14px_rgba(74,222,128,0.32)] transition-colors hover:border-green-400 hover:bg-green-500/16 hover:shadow-[0_0_16px_rgba(74,222,128,0.42)] disabled:opacity-60">
                <Check className="h-4 w-4" />
                Uložiť
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
      {pendingDelete && createPortal(
        <div className="admin-service-modal fixed inset-0 z-[80] flex items-center justify-center bg-black/70 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-service-title"
            className="admin-sheet-dialog w-full max-w-md rounded-xl border border-primary/40 bg-[#070d16] p-4 shadow-[0_0_30px_rgba(0,242,255,0.22)]"
            onClick={(event) => event.stopPropagation()}
          >
            <h2 id="delete-service-title" className="text-sm font-bold uppercase tracking-[0.14em] text-primary">Zmazať službu</h2>
            <p className="mt-3 text-sm leading-relaxed text-foreground">
              Naozaj chcete zmazať službu <span className="font-semibold" style={{ color: choiceColor(visualGroup(pendingDelete)) }}>{pendingDelete.name}</span>?
            </p>
            <div className="mt-4 flex flex-wrap justify-end gap-3">
              <button type="button" onClick={closeDelete} disabled={busy} className="inline-flex h-[42px] items-center gap-2 rounded-md border border-primary/80 bg-primary/10 px-4 text-sm font-bold uppercase tracking-wide text-primary shadow-[0_0_14px_rgba(0,242,255,0.32)] transition-colors hover:border-primary hover:bg-primary/16 hover:shadow-[0_0_16px_rgba(0,242,255,0.42)] disabled:opacity-60">
                Zrušiť
              </button>
              <button type="button" onClick={confirmRemove} disabled={busy} className="inline-flex h-[42px] items-center gap-2 rounded-md border border-red-500/80 bg-red-500/10 px-4 text-sm font-bold uppercase tracking-wide text-red-400 shadow-[0_0_14px_rgba(239,68,68,0.32)] transition-colors hover:border-red-400 hover:bg-red-500/16 hover:shadow-[0_0_16px_rgba(239,68,68,0.42)] disabled:opacity-60">
                <Trash2 className="h-4 w-4" />
                Zmazať
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
      {noteService && createPortal(
        <div className="admin-service-modal service-note-overlay fixed inset-0 z-[80] flex items-center justify-center bg-black/70 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="service-note-title"
            className="service-note-dialog w-full max-w-lg rounded-xl border-2 border-[#eab308] bg-[#2a2108] p-4 shadow-[0_0_28px_rgba(234,179,8,0.35)]"
          >
            <div className="mb-3 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#fde68a]">Dôležité</p>
                <h2 id="service-note-title" className="mt-1 break-words text-lg font-bold leading-tight" style={{ color: choiceColor(visualGroup(noteService)) }}>{noteService.name}</h2>
                <p className="mt-1 break-words text-sm font-normal leading-snug" style={{ color: choiceColor(visualGroup(noteService)) }}>{choiceLabel(visualGroup(noteService), t)}</p>
              </div>
              <button type="button" onClick={closeNote} aria-label="Zavrieť" className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-red-400/80 bg-red-500/15 text-xl leading-none text-red-300 shadow-[0_0_12px_rgba(248,113,113,0.45)] transition-[background-color,border-color,box-shadow,color] duration-200 hover:border-red-300 hover:bg-red-500/30 hover:text-red-200 hover:shadow-[0_0_22px_rgba(248,113,113,0.75)] focus-visible:border-red-300 focus-visible:bg-red-500/30 focus-visible:text-red-200 focus-visible:shadow-[0_0_22px_rgba(248,113,113,0.75)] focus-visible:outline-none">
                ×
              </button>
            </div>
            <textarea
              value={noteDraft}
              onChange={(event) => setNoteDraft(event.target.value)}
              rows={6}
              autoFocus
              placeholder="Poznámka pre klienta, napríklad dlhé pokyny pri SCR/AdBlue"
              className="service-note-field w-full resize-y rounded-md border border-[#eab308] bg-black/35 px-3 py-2 text-sm leading-relaxed text-white placeholder:text-[#fde68a]/45 focus:outline-none"
            />
            <div className="service-note-actions mt-3 flex items-center justify-end gap-2">
              <button type="button" onClick={() => { void copyNote(); }} aria-label="Kopírovať text" title="Kopírovať text" className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-[#eab308] bg-[#eab308]/15 text-[#fde68a] shadow-[0_0_12px_rgba(234,179,8,0.45)] transition-[background-color,border-color,box-shadow,color] duration-200 hover:border-[#fde047] hover:bg-[#eab308]/35 hover:text-[#fef9c3] hover:shadow-[0_0_22px_rgba(234,179,8,0.75)] focus-visible:border-[#fde047] focus-visible:bg-[#eab308]/35 focus-visible:text-[#fef9c3] focus-visible:shadow-[0_0_22px_rgba(234,179,8,0.75)] focus-visible:outline-none">
                {noteCopied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              </button>
              <button type="button" onClick={() => { void saveNote(); }} disabled={noteSaving} className="inline-flex h-[42px] items-center gap-2 rounded-md border border-green-400/80 bg-green-500/10 px-4 text-sm font-bold uppercase tracking-wide text-green-400 shadow-[0_0_14px_rgba(74,222,128,0.4)] transition-[background-color,border-color,box-shadow,color] duration-200 hover:border-[#86efac] hover:bg-green-400/25 hover:text-[#bbf7d0] hover:shadow-[0_0_22px_rgba(74,222,128,0.72)] focus-visible:border-[#86efac] focus-visible:bg-green-400/25 focus-visible:text-[#bbf7d0] focus-visible:shadow-[0_0_22px_rgba(74,222,128,0.72)] focus-visible:outline-none disabled:opacity-60">
                <Check className="h-4 w-4" />
                Uložiť
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}

      <div className="h-fit w-full shrink-0 rounded-xl border border-primary/20 bg-background/40 shadow-[0_0_30px_rgba(59,130,246,0.15)] backdrop-blur-xl lg:flex lg:h-auto lg:min-h-0 lg:flex-1 lg:shrink lg:flex-col lg:overflow-hidden">
        <div className="admin-services-toolbar flex items-center justify-end gap-3 border-b border-primary/30 bg-[#0a192f] py-2.5 pl-4 pr-4">
          <button type="button" onClick={() => setCreating(true)} className="inline-flex h-[42px] shrink-0 items-center gap-2 rounded-md border border-primary/70 bg-primary/15 px-4 text-sm font-bold uppercase tracking-wide text-primary shadow-[0_0_16px_rgba(0,242,255,0.28)] transition-colors hover:bg-primary/25">
            <Plus className="h-4 w-4" />
            Pridať službu
          </button>
          <div className="relative w-56 shrink-0">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Hľadať službu..."
              className="h-[42px] w-full rounded-md border border-primary/70 bg-transparent py-2 pl-9 pr-4 text-base leading-6 text-foreground shadow-[0_0_16px_rgba(0,242,255,0.28)] placeholder:text-muted-foreground focus:outline-none"
            />
          </div>
          <span className="inline-flex h-[42px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-primary/70 bg-primary/15 px-2.5 shadow-[0_0_16px_rgba(0,242,255,0.28)]" aria-label={loading ? 'Služby' : `${services.length} služieb`}>
            {loading ? (
              <span className="text-sm font-bold uppercase tracking-wide text-primary">Služby</span>
            ) : (
              <>
                <span className="text-2xl font-black leading-none tabular-nums text-cyan-400">{services.length}</span>
                <span className="text-[10px] font-bold uppercase leading-none tracking-wide text-primary/80">služieb</span>
              </>
            )}
          </span>
          <div
            ref={categoryMenuRef}
            className={`relative grid w-max shrink-0 ${categoryMenuOpen ? 'z-40' : ''}`}
            onFocusOut={(event) => {
              const next = event.relatedTarget;
              if (next instanceof Node && categoryMenuRef.current?.contains(next)) return;
              window.setTimeout(() => {
                const active = document.activeElement;
                if (active instanceof Node && categoryMenuRef.current?.contains(active)) return;
                setCategoryMenuOpen(false);
              }, 0);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Tab') {
                setCategoryMenuOpen(false);
                return;
              }
              if (event.key === 'Escape') {
                if (!categoryMenuOpenRef.current) return;
                event.preventDefault();
                setCategoryMenuOpen(false);
                categoryFilterButtonRef.current?.focus();
                return;
              }
              if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
              event.preventDefault();
              moveCategoryHighlight(event.key === 'ArrowDown' ? 1 : -1);
            }}
          >
            {filterOptions.map((option) => (
              <span key={option.value || 'all'} aria-hidden className="invisible col-start-1 row-start-1 flex h-[42px] w-max items-center gap-2 whitespace-nowrap border border-transparent px-3 text-base leading-6">
                {option.label}
                <span className="inline-block h-4 w-4 shrink-0" />
              </span>
            ))}
            <button
              ref={categoryFilterButtonRef}
              type="button"
              aria-haspopup="listbox"
              aria-expanded={categoryMenuOpen}
              aria-label="Filtrovať kategóriu"
              onClick={() => {
                if (categoryMenuOpenRef.current) {
                  setCategoryMenuOpen(false);
                  return;
                }
                categoryHighlightRef.current = categoryFilter;
                categoryMenuOpenRef.current = true;
                setCategoryHighlight(categoryFilter);
                setCategoryMenuOpen(true);
              }}
              className={`col-start-1 row-start-1 inline-flex h-[42px] w-full items-center gap-2 whitespace-nowrap rounded-md border border-primary/70 bg-[#0a192f] px-3 text-left text-base leading-6 shadow-[0_0_16px_rgba(0,242,255,0.28)] focus:outline-none ${categoryFilter ? choiceTone(categoryFilter) : 'text-foreground'}`}
              style={categoryFilter ? { color: choiceColor(categoryFilter) } : undefined}
            >
              <span>{categoryFilter ? choiceLabel(categoryFilter, t) : 'Všetky kategórie'}</span>
              <ChevronDown className="ml-auto h-4 w-4 shrink-0" />
            </button>
            {categoryMenuOpen ? (
              <div
                role="listbox"
                aria-label="Kategória služieb"
                className="services-category-menu absolute right-0 top-[calc(100%+4px)] z-40 max-h-80 min-w-full overflow-y-auto rounded-md border border-white/15 py-1 shadow-[0_12px_32px_rgba(0,0,0,0.55)]"
                style={{ '--c-scroll': choiceColor(categoryHighlight) } as CSSProperties}
              >
                {filterOptions.map((option) => (
                  <button
                    key={option.value || 'all'}
                    type="button"
                    role="option"
                    data-category={option.value || 'all'}
                    aria-selected={categoryHighlight === option.value}
                    onMouseEnter={() => setCategoryHighlight(option.value)}
                    onClick={() => {
                      setCategoryFilter(option.value);
                      setCategoryMenuOpen(false);
                      categoryFilterButtonRef.current?.focus();
                    }}
                    className={`block w-full whitespace-nowrap px-3 py-2 text-left text-base leading-6 ${option.tone}`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        </div>
        <div className="admin-services-scroll max-h-[calc(100vh-18.5rem)] overflow-auto lg:max-h-none lg:min-h-0 lg:flex-1">
          <table className="w-full border-collapse text-base">
            <thead>
              <tr className="border-b border-primary/30 bg-[#0a192f] shadow-md">
                <th className="sticky top-0 z-20 w-full min-w-[18rem] whitespace-nowrap border-r border-slate-500 bg-[#0a192f] p-2.5 text-left align-middle text-sm font-bold uppercase tracking-wide text-white">Služba</th>
                <th className="sticky top-0 z-20 whitespace-nowrap border-r border-slate-500 bg-[#0a192f] p-2.5 text-left align-middle text-sm font-bold uppercase tracking-wide text-white">Kategória</th>
                <th className="sticky top-0 z-20 min-w-[8.5rem] whitespace-nowrap border-r border-slate-500 bg-[#0a192f] p-4 text-center align-middle text-sm font-bold uppercase tracking-wide text-white">Kredity</th>
                <th className="sticky top-0 z-20 w-px whitespace-nowrap border-r border-slate-500 bg-[#0a192f] px-1 py-2.5 text-center align-middle text-sm font-bold uppercase tracking-wide text-white">Dôležité</th>
                <th className="sticky top-0 right-0 z-30 w-px whitespace-nowrap border-r border-slate-500 bg-[#0a192f] px-1 py-2.5 text-center align-middle text-sm font-bold uppercase tracking-wide text-white">Akcie</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={5} className="py-12 text-center text-muted-foreground">Načítavam služby...</td></tr>
              ) : visible.length === 0 ? (
                <tr><td colSpan={5} className="py-12 text-center text-muted-foreground">Žiadne služby</td></tr>
              ) : visible.map((service) => {
                const picked = selectedId === service.id
                  ? ' bg-[#0b2430] shadow-[inset_0_0_18px_rgba(0,242,255,0.16)]'
                  : '';
                const cell = `border-r border-slate-800/60 px-4 py-0 align-middle${picked}`;
                return (
                  <tr key={service.id} onClick={() => setSelectedId(service.id)} className="cursor-pointer border-b border-slate-800/60">
                    <td className={cell}>
                      <p className="whitespace-nowrap text-lg font-bold leading-none" style={{ color: choiceColor(visualGroup(service)) }}>{service.name}</p>
                      {service.description && <p className="mt-1 text-xs text-white/70">{service.description}</p>}
                    </td>
                    <td className={`border-r border-slate-800/60 px-4 py-0 align-middle text-sm font-normal text-white${picked}`}>
                      <span className="whitespace-nowrap" style={{ color: choiceColor(visualGroup(service)) }}>{choiceLabel(visualGroup(service), t)}</span>
                    </td>
                    <td className={`${cell} text-center`}>
                      <p className="whitespace-nowrap text-xl font-bold leading-none text-primary">{adminCreditLabel(service.price)}</p>
                    </td>
                    <td className={`w-px whitespace-nowrap border-r border-slate-800/60 px-1 py-0 text-center align-middle${picked}`}>
                      <button
                        type="button"
                        onClick={(event) => { event.stopPropagation(); openNote(service); }}
                        className="inline-flex h-8 w-auto shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-[#eab308] bg-[#eab308]/15 px-2.5 text-sm font-bold normal-case tracking-normal text-[#fde68a]"
                      >
                        {notes[service.id] ? <NoteSavedIcon /> : <NoteEmptyIcon />}
                        Dôležité
                      </button>
                    </td>
                    <td className="sticky right-0 z-10 w-px whitespace-nowrap border-r border-slate-800/60 bg-[#070d16] px-1 py-0 align-middle">
                      <div className="inline-flex h-8 w-auto items-center gap-1.5">
                        <button type="button" onClick={(event) => { event.stopPropagation(); beginEdit(service); }} className="service-action-breathe-green inline-flex h-full w-auto shrink-0 items-center justify-center whitespace-nowrap rounded-md border border-[#22c55e] bg-[rgba(34,197,94,0.16)] px-2.5 text-sm font-bold normal-case tracking-normal text-[#4ade80] shadow-[0_0_16px_rgba(34,197,94,0.45)] transition-[background-color,border-color,color] duration-200 hover:border-[#86efac] hover:bg-[rgba(34,197,94,0.28)]">
                          Upraviť
                        </button>
                        <button type="button" disabled={busy} onClick={() => setPendingDelete(service)} className="service-action-breathe-red inline-flex h-full w-auto shrink-0 items-center justify-center whitespace-nowrap rounded-md border border-[#f87171] bg-[rgba(239,68,68,0.16)] px-2.5 text-sm font-bold normal-case tracking-normal text-[#fca5a5] shadow-[0_0_16px_rgba(248,113,113,0.45)] transition-[background-color,border-color,color] duration-200 hover:border-[#fb923c] hover:bg-[rgba(251,146,60,0.22)] disabled:opacity-60">
                          Zmazať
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
    </div>
  );
};

export default AdminServices;
