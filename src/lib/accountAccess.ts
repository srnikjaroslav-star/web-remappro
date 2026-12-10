import type { User } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';

export const accountClosedStamp = (user: User | null | undefined) => {
  const stamp = user?.app_metadata?.account_closed_at;
  return typeof stamp === 'string' && stamp.trim().length > 0;
};

export const authErrorIsClosed = (message: string) => /banned/i.test(message);

export const rejectClosedSession = async (user: User | null | undefined) => {
  if (!user) return false;
  if (accountClosedStamp(user)) {
    await supabase.auth.signOut();
    return true;
  }
  const live = await supabase.auth.getUser();
  if (authErrorIsClosed(live.error?.message ?? '') || accountClosedStamp(live.data.user)) {
    await supabase.auth.signOut();
    return true;
  }
  return false;
};
