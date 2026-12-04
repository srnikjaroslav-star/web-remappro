export const TELEGRAM_SUPPORT_HIDE_KEY = 'remappro_hide_telegram_modal';
export const TELEGRAM_SUPPORT_WEB = 'https://t.me/RemapproSupport';

export const telegramSupportHref = (url: string | null | undefined) => {
  if (!url) return TELEGRAM_SUPPORT_WEB;
  try {
    const parsed = new URL(url);
    const path = decodeURIComponent(parsed.pathname).replace(/\/+$/, '');
    if (parsed.protocol !== 'https:' || parsed.host !== 't.me' || path !== '/RemapproSupport') {
      return TELEGRAM_SUPPORT_WEB;
    }
    const text = parsed.searchParams.get('text')?.trim();
    if (!text) return TELEGRAM_SUPPORT_WEB;
    return `${TELEGRAM_SUPPORT_WEB}?text=${encodeURIComponent(text)}`;
  } catch {
    return TELEGRAM_SUPPORT_WEB;
  }
};

export const isTelegramSupportModalHidden = () => {
  try {
    return localStorage.getItem(TELEGRAM_SUPPORT_HIDE_KEY) === '1';
  } catch {
    return false;
  }
};

export const rememberTelegramSupportModal = (hidden: boolean) => {
  try {
    if (hidden) localStorage.setItem(TELEGRAM_SUPPORT_HIDE_KEY, '1');
    else localStorage.removeItem(TELEGRAM_SUPPORT_HIDE_KEY);
  } catch {
    /* private mode */
  }
};

const telegramSupportText = (url: string | null | undefined) => {
  if (!url) return '';
  try {
    return new URL(url).searchParams.get('text')?.trim() ?? '';
  } catch {
    return '';
  }
};

export const openTelegramSupport = (url: string) => {
  const text = telegramSupportText(url);
  const target = text
    ? `tg://resolve?domain=RemapproSupport&text=${encodeURIComponent(text)}`
    : 'tg://resolve?domain=RemapproSupport';
  window.location.assign(target);
};
