import { useEffect, useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLanguage } from '@/i18n/LanguageContext';
import { openTelegramSupport, rememberTelegramSupportModal } from '@/lib/telegramSupport';

type TelegramSupportDialogProps = {
  url: string | null;
  onClose: () => void;
};

export const TelegramSupportDialog = ({ url, onClose }: TelegramSupportDialogProps) => {
  const { t } = useLanguage();
  const titleId = useId();
  const helpId = useId();
  const [hideAgain, setHideAgain] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);

  useEffect(() => {
    if (!url) return;
    setHideAgain(false);
    setHelpOpen(false);
  }, [url]);

  useEffect(() => {
    if (!url) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [url, onClose]);

  if (!url) return null;

  const confirm = () => {
    rememberTelegramSupportModal(hideAgain);
    const target = url;
    onClose();
    openTelegramSupport(target);
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-[rgba(2,7,13,0.72)] p-4 backdrop-blur-[5px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="w-full max-w-[480px] animate-in fade-in zoom-in-95 rounded-[18px] border border-[rgba(0,229,255,0.36)] bg-[linear-gradient(165deg,#071724_0%,#050f18_100%)] p-[26px] shadow-[0_0_42px_rgba(0,229,255,0.16),0_24px_60px_rgba(0,0,0,0.7)] duration-200"
      >
        <div className="mb-[18px] flex items-center justify-between">
          <span className="inline-flex items-center rounded-full border border-[rgba(0,229,255,0.35)] bg-[rgba(0,229,255,0.1)] px-3 py-1.5 text-[11px] font-bold uppercase tracking-[0.08em] text-[#00e5ff]">
            REMAPPRO • SUPPORT
          </span>
          <div className="relative">
            <button
              type="button"
              className="flex h-[34px] w-[34px] items-center justify-center rounded-[10px] border border-white/15 bg-[rgba(16,36,54,0.9)] text-[15px] font-semibold text-[#b7d2e6] transition-colors hover:border-[rgba(0,229,255,0.5)] hover:text-white"
              aria-expanded={helpOpen}
              aria-controls={helpId}
              aria-label={t('telegramSupportHelpLabel')}
              onClick={() => setHelpOpen((current) => !current)}
            >
              ?
            </button>
            {helpOpen ? (
              <p
                id={helpId}
                role="status"
                className="absolute right-0 top-[42px] z-10 w-64 rounded-xl border border-[rgba(0,229,255,0.3)] bg-[#071724] px-3 py-2 text-left text-[13px] leading-5 text-[#e4f2fc] shadow-[0_0_24px_rgba(0,229,255,0.18)]"
              >
                {t('telegramSupportHelp')}
              </p>
            ) : null}
          </div>
        </div>

        <h2 id={titleId} className="mb-2.5 text-[22px] font-bold leading-tight text-white">
          {t('telegramSupportTitle')}
        </h2>
        <p className="mb-[18px] text-sm leading-normal text-[#9cb8ce]">
          {t('telegramSupportBefore')}{' '}
          <strong className="font-semibold text-white">@RemapproSupport</strong>{' '}
          {t('telegramSupportAfter')}
        </p>

        <div className="mb-[18px] rounded-[14px] border border-[rgba(0,229,255,0.24)] bg-[rgba(6,26,42,0.85)] px-4 py-3.5">
          <span className="mb-1.5 block text-[11px] font-bold uppercase tracking-[0.07em] text-[#1cd8f5]">
            {t('telegramSupportNoticeLabel')}
          </span>
          <p className="text-sm leading-normal text-[#e4f2fc]">{t('telegramSupportNotice')}</p>
        </div>

        <label className="mb-[22px] flex cursor-pointer select-none items-center gap-2.5 text-[13.5px] text-[#c5dceb]">
          <input
            type="checkbox"
            checked={hideAgain}
            onChange={(event) => {
              const checked = event.target.checked;
              setHideAgain(checked);
              rememberTelegramSupportModal(checked);
            }}
            className="h-[17px] w-[17px] cursor-pointer accent-[#00d4ff]"
          />
          <span>{t('telegramSupportHide')}</span>
        </label>

        <div className="flex justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center justify-center rounded-xl border border-white/15 bg-[rgba(20,36,52,0.95)] px-[18px] py-[11px] text-sm font-bold text-[#dcebf7] transition-colors hover:bg-[rgba(30,50,70,0.95)]"
          >
            {t('telegramSupportCancel')}
          </button>
          <button
            type="button"
            onClick={confirm}
            className="inline-flex items-center justify-center rounded-xl border-0 bg-[linear-gradient(135deg,#00e1ff_0%,#00b8ff_100%)] px-[18px] py-[11px] text-sm font-bold text-[#04121c] shadow-[0_0_24px_rgba(0,212,255,0.35)] transition-[filter] hover:brightness-110"
          >
            {t('telegramSupportOpen')}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
};
