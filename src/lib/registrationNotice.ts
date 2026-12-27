import { supabase } from '@/lib/supabase';

const USER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const queueRegistrationNotice = (userId?: string | null) => {
  const id = String(userId ?? '').trim();
  if (!USER_ID.test(id)) return;
  void (async () => {
    try {
      await supabase.functions.invoke('notify-registration', { body: { userId: id } });
    } catch {
      // The account or profile is already stored.
    }
  })();
};
