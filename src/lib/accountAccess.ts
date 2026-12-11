import type { User } from '@supabase/supabase-js';
import { holdFromModeration, type AccountHold } from '@/lib/accountModeration';
import { supabase } from '@/lib/supabase';

export const accountClosedStamp = (user: User | null | undefined) => {
  const stamp = user?.app_metadata?.account_closed_at;
  return typeof stamp === 'string' && stamp.trim().length > 0;
};

export const authErrorIsClosed = (message: string) => /banned/i.test(message);

export const readOwnAccountHold = async (user: User | null | undefined): Promise<AccountHold> => {
  if (!user) return { orders: false, credits: false };
  if (accountClosedStamp(user)) return { orders: true, credits: true };
  const row = await supabase
    .from('client_profiles')
    .select('moderation_status, moderation_until, moderation_scope')
    .eq('id', user.id)
    .maybeSingle();
  if (row.error || !row.data) return { orders: false, credits: false };
  return holdFromModeration(row.data);
};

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
