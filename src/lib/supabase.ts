import { createClient } from '@supabase/supabase-js';

export const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || 'https://huswisewblkfcozdgvrq.supabase.co';
export const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || 'sb_publishable_ZgmjzJk8vZ84-X7T7sC86gX_1m42L6I9';

if (!supabaseUrl) {
  throw new Error('Missing VITE_SUPABASE_URL environment variable');
}

if (!supabaseAnonKey) {
  throw new Error('Missing VITE_SUPABASE_ANON_KEY environment variable');
}

const REMEMBER_KEY = 'remappro-auth-remember';
const REMEMBERED_EMAIL_KEY = 'remappro-auth-email';

export const authRemembered = () => {
  try {
    return localStorage.getItem(REMEMBER_KEY) !== '0';
  } catch {
    return true;
  }
};

export const setAuthRemember = (remember: boolean) => {
  try {
    localStorage.setItem(REMEMBER_KEY, remember ? '1' : '0');
  } catch {
    /* storage can be blocked */
  }
};

export const readRememberedEmail = () => {
  try {
    return localStorage.getItem(REMEMBERED_EMAIL_KEY)?.trim() ?? '';
  } catch {
    return '';
  }
};

export const setRememberedEmail = (email: string | null) => {
  try {
    const value = email?.trim() ?? '';
    if (value) localStorage.setItem(REMEMBERED_EMAIL_KEY, value);
    else localStorage.removeItem(REMEMBERED_EMAIL_KEY);
  } catch {
    /* storage can be blocked */
  }
};

export const storeLoginCredential = async (email: string, password: string) => {
  const id = email.trim();
  if (!id || !password) return;
  if (!('credentials' in navigator) || !window.PasswordCredential) return;
  try {
    const cred = new window.PasswordCredential({
      id,
      password,
      name: id,
    });
    await navigator.credentials.store(cred);
  } catch {
    /* the browser can dismiss or block the prompt */
  }
};

const rememberedStore = () => (authRemembered() ? localStorage : sessionStorage);

const authStorage = {
  getItem(key: string) {
    if (key === REMEMBER_KEY) return localStorage.getItem(key);
    return rememberedStore().getItem(key);
  },
  setItem(key: string, value: string) {
    if (key === REMEMBER_KEY) {
      localStorage.setItem(key, value);
      return;
    }
    const keep = rememberedStore();
    const drop = keep === localStorage ? sessionStorage : localStorage;
    drop.removeItem(key);
    keep.setItem(key, value);
  },
  removeItem(key: string) {
    localStorage.removeItem(key);
    sessionStorage.removeItem(key);
  },
};

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    storage: authStorage,
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
});
