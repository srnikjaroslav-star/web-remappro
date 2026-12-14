import { supabase } from '@/lib/supabase';

const SHARED_KEY = 'service_important_notes';
const CACHE_KEY = 'remappro-service-important-notes';

export type ServiceNotes = Record<string, string>;

const normalize = (value: unknown): ServiceNotes => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const notes: ServiceNotes = {};
  for (const [key, item] of Object.entries(value)) {
    if (!key || typeof item !== 'string') continue;
    const text = item.trim();
    if (text) notes[key] = text;
  }
  return notes;
};

const writeCache = (notes: ServiceNotes) => {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(notes));
  } catch {
    // The shared row remains the source of truth when storage is blocked.
  }
};

export const readCachedServiceNotes = (): ServiceNotes => {
  try {
    return normalize(JSON.parse(localStorage.getItem(CACHE_KEY) || '{}'));
  } catch {
    return {};
  }
};

const persist = async (notes: ServiceNotes): Promise<boolean> => {
  const { error } = await supabase.from('system_settings').upsert({
    key: SHARED_KEY,
    value: notes,
    updated_at: new Date().toISOString(),
  }, { onConflict: 'key' });
  if (error) return false;
  writeCache(notes);
  return true;
};

export const loadSharedServiceNotes = async (): Promise<ServiceNotes> => {
  const cached = readCachedServiceNotes();
  try {
    const { data, error } = await supabase
      .from('system_settings')
      .select('value')
      .eq('key', SHARED_KEY)
      .maybeSingle();
    if (error) return cached;
    if (!data) {
      if (Object.keys(cached).length > 0) await persist(cached);
      return cached;
    }
    const shared = normalize(data.value);
    writeCache(shared);
    return shared;
  } catch {
    return cached;
  }
};

export const saveServiceNote = async (serviceId: string, text: string): Promise<ServiceNotes | null> => {
  const id = serviceId.trim();
  if (!id) return null;
  try {
    const { data, error } = await supabase
      .from('system_settings')
      .select('value')
      .eq('key', SHARED_KEY)
      .maybeSingle();
    if (error) return null;
    const next = data ? normalize(data.value) : readCachedServiceNotes();
    const trimmed = text.trim();
    if (trimmed) next[id] = trimmed;
    else delete next[id];
    return (await persist(next)) ? next : null;
  } catch {
    return null;
  }
};

export const subscribeServiceNotes = (onChange: (notes: ServiceNotes) => void) => {
  const onStorage = (event: StorageEvent) => {
    if (event.key !== CACHE_KEY) return;
    onChange(readCachedServiceNotes());
  };
  window.addEventListener('storage', onStorage);
  const channel = supabase
    .channel(`service-important-notes-${Math.random().toString(36).slice(2)}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'system_settings', filter: `key=eq.${SHARED_KEY}` },
      (payload) => {
        const row = payload.new as { value?: unknown } | null;
        if (!row || !('value' in row)) return;
        const notes = normalize(row.value);
        writeCache(notes);
        onChange(notes);
      },
    )
    .subscribe();
  return () => {
    window.removeEventListener('storage', onStorage);
    supabase.removeChannel(channel);
  };
};
