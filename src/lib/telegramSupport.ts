export const TELEGRAM_SUPPORT_HIDE_KEY = 'remappro_hide_telegram_modal';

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

export const openTelegramSupport = (url: string) => {
  window.location.assign(url);
};
