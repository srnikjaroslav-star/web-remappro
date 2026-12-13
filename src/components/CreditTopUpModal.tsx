import { useEffect, useRef, useState } from 'react';
import { CreditCard, Loader2, QrCode, X } from 'lucide-react';
import { loadStripe, type StripeCheckout } from '@stripe/stripe-js';
import QRCode from 'qrcode';
import { toast } from 'sonner';
import { useLanguage } from '@/i18n/LanguageContext';
import { CREDIT_PACKAGES, suggestedCreditPackage } from '@/lib/creditPackages';
import { formatCreditUnits } from '@/lib/creditUnits';
import { creditTopUpOpen, fetchSystemSettings } from '@/components/SystemStatus';
import { isDatabaseAdmin, isPortalAdmin } from '@/lib/portalAdmin';
import { supabase } from '@/lib/supabase';

type CreditTopUpModalProps = {
  onClose: () => void;
  onCredited?: (balance: number) => void;
  onOffline?: () => void;
  onAuthRequired?: () => void;
  orderTotal?: number;
  creditBalance?: number | null;
};

type SavedCard = {
  id: string;
  brand: string;
  last4: string;
  expMonth: number;
  expYear: number;
};

type FunctionBody = {
  ok?: boolean;
  url?: string;
  code?: string;
  test?: boolean;
  balance?: number;
  sessionId?: string;
  clientSecret?: string;
  publishableKey?: string;
  cards?: SavedCard[];
};

type PayChannel = 'card' | 'qr';

const formatEuros = (value: number, language: 'sk' | 'en') =>
  `${value.toLocaleString(language === 'en' ? 'en-GB' : 'sk-SK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;

const readFunction = async (invoked: { data: unknown; error: { context?: Response } | null }) => {
  let data = invoked.data as FunctionBody | null;
  if (invoked.error && !data) {
    try {
      data = await invoked.error.context?.json();
    } catch {
      data = null;
    }
  }
  return data;
};

const checkoutCall = (body: Record<string, unknown>) =>
  supabase.functions.invoke('create-credit-checkout', { body }).then(readFunction);

const confirmTopUp = (sessionId: string) =>
  supabase.functions.invoke('confirm-credit-topup', { body: { sessionId } }).then(readFunction);

const returnUrl = (sessionId: string) =>
  `${window.location.origin}${window.location.pathname}#/?credit_session=${sessionId}`;

const cardAppearance = {
  theme: 'night' as const,
  variables: {
    colorPrimary: '#22d3ee',
    colorBackground: '#040c14',
    colorText: '#f8fafc',
    colorDanger: '#f87171',
    borderRadius: '10px',
    fontSizeBase: '14px',
  },
};

const CreditTopUpModal = ({ onClose, onCredited, onOffline, onAuthRequired, orderTotal, creditBalance }: CreditTopUpModalProps) => {
  const { language, t } = useLanguage();
  const shortfall = typeof orderTotal === 'number' && typeof creditBalance === 'number'
    ? Math.max(0, Math.round((orderTotal - creditBalance) * 100) / 100)
    : 0;
  const [credits, setCredits] = useState(() => suggestedCreditPackage(shortfall).credits);
  const [termsConsent, setTermsConsent] = useState(false);
  const [declarationConsent, setDeclarationConsent] = useState(false);
  const [paying, setPaying] = useState(false);
  const [adminTest, setAdminTest] = useState(false);
  const [testCode, setTestCode] = useState('');
  const [channel, setChannel] = useState<PayChannel>('card');
  const [cards, setCards] = useState<SavedCard[]>([]);
  const [cardChoice, setCardChoice] = useState('new');
  const [saveCard, setSaveCard] = useState(false);
  const [cardSession, setCardSession] = useState<{ sessionId: string; clientSecret: string; publishableKey: string } | null>(null);
  const [qr, setQr] = useState<{ sessionId: string; image: string } | null>(null);
  const selected = CREDIT_PACKAGES.find((item) => item.credits === credits) ?? CREDIT_PACKAGES[0];
  const testActive = adminTest && testCode.trim() === 'TEST100';
  const payable = testActive ? 0 : selected.price;
  const euros = formatEuros(payable, language);
  const onOfflineRef = useRef(onOffline);
  const onAuthRequiredRef = useRef(onAuthRequired);
  const cardMountRef = useRef<HTMLDivElement>(null);
  const checkoutRef = useRef<StripeCheckout | null>(null);
  const qrSessionRef = useRef<string | null>(null);
  onOfflineRef.current = onOffline;
  onAuthRequiredRef.current = onAuthRequired;

  const purchasesClosed = async () => {
    const settings = await fetchSystemSettings();
    return Boolean(settings && !creditTopUpOpen(settings.mode, settings.schedule));
  };

  const explain = (data: FunctionBody | null) => {
    if (data?.code === 'OFFLINE') {
      onOffline?.();
      return true;
    }
    if (data?.code === 'NOT_AUTHENTICATED') {
      onAuthRequired?.();
      return true;
    }
    if (data?.code === 'CONSENT_REQUIRED') {
      toast.error(t('topUpConsentRequired'));
      return true;
    }
    if (data?.code === 'INVALID_PACKAGE' || data?.code === 'INVALID_AMOUNT') {
      toast.error(t('topUpInvalid'));
      return true;
    }
    if (data?.code === 'TEST_FORBIDDEN') {
      toast.error(t('topUpTestForbidden'));
      return true;
    }
    if (data?.code === 'NOT_CONFIGURED') {
      toast.error(t('topUpNotConfigured'));
      return true;
    }
    if (data?.code === 'ACCOUNT_RESTRICTED') {
      toast.error(t('accountRestrictedCredits'));
      return true;
    }
    return false;
  };

  const finishPaid = (data: FunctionBody | null) => {
    if (!data?.ok || !Number.isFinite(Number(data.balance))) return false;
    onCredited?.(Number(data.balance));
    toast.success(t('topUpSuccess'));
    onClose();
    return true;
  };

  const waitUntilPaid = async (sessionId: string, attempts = 8) => {
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const data = await confirmTopUp(sessionId);
      if (data?.ok) return data;
      if (data?.code && data.code !== 'UNPAID') return data;
      await new Promise((resolve) => window.setTimeout(resolve, 2000));
    }
    return { code: 'UNPAID' } satisfies FunctionBody;
  };

  const expireSession = (sessionId: string | null) => {
    if (!sessionId) return;
    void checkoutCall({ action: 'expire', sessionId });
  };

  const clearSessions = () => {
    expireSession(cardSession?.sessionId);
    expireSession(qr?.sessionId);
    qrSessionRef.current = null;
    checkoutRef.current = null;
    setCardSession(null);
    setQr(null);
  };

  useEffect(() => {
    let active = true;
    void supabase.auth.getUser().then(async ({ data }) => {
      if (!active) return;
      const user = data.user ?? null;
      setAdminTest(isDatabaseAdmin(user));
      if (user) {
        if (!isPortalAdmin(user) && await purchasesClosed()) {
          if (!active) return;
          onOfflineRef.current?.();
          return;
        }
        const listed = await checkoutCall({ action: 'cards' });
        if (!active) return;
        if (Array.isArray(listed?.cards)) setCards(listed.cards);
        return;
      }
      const settings = await fetchSystemSettings();
      if (!active) return;
      if (settings && !creditTopUpOpen(settings.mode, settings.schedule)) onOfflineRef.current?.();
      else onAuthRequiredRef.current?.();
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!cardSession || cardChoice !== 'new' || !cardMountRef.current) return;
    const node = cardMountRef.current;
    let dead = false;
    let mounted: { unmount?: () => void } | null = null;
    void (async () => {
      const stripe = await loadStripe(cardSession.publishableKey);
      if (!stripe || dead) return;
      const checkout = stripe.initCheckout({
        clientSecret: cardSession.clientSecret,
        elementsOptions: {
          appearance: cardAppearance,
          savedPaymentMethod: { enableSave: 'never', enableRedisplay: 'never' },
        },
      });
      checkoutRef.current = checkout;
      const payment = checkout.createPaymentElement();
      payment.mount(node);
      mounted = payment;
    })();
    return () => {
      dead = true;
      checkoutRef.current = null;
      mounted?.unmount?.();
    };
  }, [cardSession, cardChoice]);

  useEffect(() => {
    if (!qr) return;
    let active = true;
    let timer = 0;
    const tick = async () => {
      if (!active || qrSessionRef.current !== qr.sessionId) return;
      const data = await confirmTopUp(qr.sessionId);
      if (!active || qrSessionRef.current !== qr.sessionId) return;
      if (data?.ok && Number.isFinite(Number(data.balance))) {
        onCredited?.(Number(data.balance));
        toast.success(t('topUpSuccess'));
        onClose();
        return;
      }
      if (data?.code && data.code !== 'UNPAID') {
        toast.error(t('topUpFailed'));
        return;
      }
      timer = window.setTimeout(() => void tick(), 3000);
    };
    timer = window.setTimeout(() => void tick(), 3000);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [qr, onClose, onCredited, t]);

  const requireReady = async () => {
    const { data: auth } = await supabase.auth.getUser();
    if (!isPortalAdmin(auth.user) && await purchasesClosed()) {
      onOffline?.();
      return null;
    }
    if (!auth.user) {
      onAuthRequired?.();
      return null;
    }
    if (!termsConsent || !declarationConsent) {
      toast.error(t('topUpConsentRequired'));
      return null;
    }
    return auth.user;
  };

  const payByCard = async () => {
    if (paying) return;
    if (!await requireReady()) return;
    setPaying(true);
    try {
      if (testActive) {
        const data = await checkoutCall({
          credits: selected.credits,
          termsConsent: true,
          declarationConsent: true,
          testCode: 'TEST100',
        });
        if (explain(data)) return;
        if (data?.code === 'INVOICE_FAILED') {
          if (Number.isFinite(Number(data.balance))) onCredited?.(Number(data.balance));
          toast.error(t('topUpFailed'));
          return;
        }
        if (data?.test && data.ok) {
          finishPaid(data);
          return;
        }
        toast.error(t('topUpFailed'));
        return;
      }

      let session = cardSession;
      if (!session) {
        const data = await checkoutCall({
          action: 'card',
          credits: selected.credits,
          termsConsent: true,
          declarationConsent: true,
        });
        if (explain(data)) return;
        const checkoutUrl = typeof data?.url === 'string' ? data.url.trim() : '';
        if (data?.ok && checkoutUrl.startsWith('https://checkout.stripe.com/')) {
          window.location.assign(checkoutUrl);
          return;
        }
        if (!data?.sessionId || !data.clientSecret || !data.publishableKey) {
          toast.error(t('topUpFailed'));
          return;
        }
        session = { sessionId: data.sessionId, clientSecret: data.clientSecret, publishableKey: data.publishableKey };
        if (cardChoice === 'new') {
          setCardSession(session);
          return;
        }
      }

      const stripe = await loadStripe(session.publishableKey);
      const checkout = cardChoice === 'new'
        ? checkoutRef.current
        : stripe?.initCheckout({
          clientSecret: session.clientSecret,
          elementsOptions: {
            appearance: cardAppearance,
            savedPaymentMethod: { enableSave: 'never', enableRedisplay: 'never' },
          },
        });
      if (!checkout) {
        toast.error(t('topUpFailed'));
        return;
      }
      const loaded = await checkout.loadActions();
      if (loaded.type !== 'success') {
        toast.error(t('topUpFailed'));
        return;
      }
      const confirmed = await loaded.actions.confirm({
        redirect: 'if_required',
        returnUrl: returnUrl(session.sessionId),
        ...(cardChoice !== 'new' ? { paymentMethod: cardChoice } : {}),
        ...(cardChoice === 'new' && saveCard ? { savePaymentMethod: true } : {}),
      });
      if (confirmed.type !== 'success') {
        toast.error(t('topUpFailed'));
        return;
      }
      const paid = await waitUntilPaid(session.sessionId);
      if (finishPaid(paid)) return;
      toast.error(paid?.code === 'UNPAID' ? t('topUpPending') : t('topUpFailed'));
    } catch {
      toast.error(t('topUpFailed'));
    } finally {
      setPaying(false);
    }
  };

  const startQr = async () => {
    if (paying) return;
    if (!await requireReady()) return;
    setPaying(true);
    try {
      expireSession(qr?.sessionId);
      const data = await checkoutCall({
        action: 'qr',
        credits: selected.credits,
        termsConsent: true,
        declarationConsent: true,
      });
      if (explain(data)) return;
      if (!data?.sessionId || !data.url) {
        toast.error(t('topUpQrFailed'));
        return;
      }
      const image = await QRCode.toDataURL(data.url, {
        margin: 1,
        width: 220,
        color: { dark: '#04121c', light: '#e7fffb' },
      });
      qrSessionRef.current = data.sessionId;
      setQr({ sessionId: data.sessionId, image });
    } catch {
      toast.error(t('topUpQrFailed'));
    } finally {
      setPaying(false);
    }
  };

  const cancelQr = () => {
    expireSession(qr?.sessionId);
    qrSessionRef.current = null;
    setQr(null);
  };

  const choosePackage = (next: number) => {
    if (next === credits) return;
    clearSessions();
    setCredits(next);
  };

  const chooseChannel = (next: PayChannel) => {
    if (next === channel) return;
    clearSessions();
    setChannel(next);
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center overflow-y-auto bg-black/70 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="credit-top-up-title"
        onClick={(event) => event.stopPropagation()}
        className="credit-topup-card max-h-[90vh] overflow-y-auto"
      >
        <div className="credit-topup-bar" />
        <div className="credit-topup-head">
          <div className="credit-topup-title-wrap">
            <span className="credit-topup-dot" aria-hidden="true" />
            <h2 id="credit-top-up-title" className="credit-topup-title">
              {t('topUpTitle')}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('close')}
            className="credit-topup-close border-red-500/70 bg-red-500/15 text-red-400 shadow-[0_0_12px_rgba(239,68,68,0.45)] transition-all duration-200 hover:border-red-400 hover:bg-red-500/25 hover:text-red-200 hover:shadow-[0_0_20px_rgba(239,68,68,0.85)] focus-visible:border-red-400 focus-visible:bg-red-500/25 focus-visible:text-red-200 focus-visible:shadow-[0_0_20px_rgba(239,68,68,0.85)] focus-visible:outline-none"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {shortfall > 0 && (
          <div className="credit-topup-need">
            <span>{t('topUpShortfall')}</span>
            <strong>{formatCreditUnits(shortfall, language)}</strong>
          </div>
        )}

        <span className="credit-topup-label">{t('topUpPresets')}</span>
        <div className="credit-topup-presets">
          {CREDIT_PACKAGES.map((preset) => {
            const active = selected.credits === preset.credits;
            return (
              <button
                key={preset.credits}
                type="button"
                aria-pressed={active}
                onClick={() => choosePackage(preset.credits)}
                className={`credit-topup-preset${active ? ' is-selected' : ''}`}
              >
                <strong>{preset.credits.toLocaleString(language === 'en' ? 'en-GB' : 'sk-SK')}</strong>
                <span>{formatEuros(preset.price, language)}</span>
                {preset.discountPercent > 0 && (
                  <em>{t('topUpDiscount', { percent: preset.discountPercent })}</em>
                )}
              </button>
            );
          })}
        </div>

        {adminTest && (
          <label className="credit-topup-test">
            <span className="credit-topup-label">{t('topUpTestCode')}</span>
            <input
              type="text"
              value={testCode}
              autoComplete="off"
              spellCheck={false}
              maxLength={32}
              onChange={(event) => setTestCode(event.target.value)}
              aria-describedby="credit-topup-test-hint"
            />
            <small id="credit-topup-test-hint">{t('topUpTestHint')}</small>
          </label>
        )}

        <div className="credit-topup-summary">
          <div>
            <span className="credit-topup-summary-label">{t('topUpPosted')}</span>
            <strong>{formatCreditUnits(selected.credits, language)}</strong>
          </div>
          <div className="credit-topup-summary-side">
            <span className="credit-topup-rate">{t('topUpRate')}</span>
            <span className="credit-topup-eur">{t('topUpCardCharge', { amount: euros })}</span>
          </div>
        </div>

        {!testActive && (
          <>
            <span className="credit-topup-label">{t('topUpMethod')}</span>
            <div className="credit-topup-presets credit-topup-methods">
              <button type="button" aria-pressed={channel === 'card'} onClick={() => chooseChannel('card')} className={`credit-topup-preset${channel === 'card' ? ' is-selected' : ''}`}>
                <strong>{t('topUpCard')}</strong>
              </button>
              <button type="button" aria-pressed={channel === 'qr'} onClick={() => chooseChannel('qr')} className={`credit-topup-preset${channel === 'qr' ? ' is-selected' : ''}`}>
                <strong>{t('topUpQr')}</strong>
              </button>
            </div>
          </>
        )}

        {!testActive && channel === 'card' && (
          <div className="credit-topup-cards">
            <span className="credit-topup-label">{t('topUpSavedCards')}</span>
            {cards.map((card) => (
              <label key={card.id} className="credit-topup-check">
                <input
                  type="radio"
                  name="credit-topup-card"
                  checked={cardChoice === card.id}
                  onChange={() => {
                    setCardChoice(card.id);
                    clearSessions();
                  }}
                />
                <span>{`${card.brand.toUpperCase()} •••• ${card.last4}  ${String(card.expMonth).padStart(2, '0')}/${card.expYear}`}</span>
              </label>
            ))}
            <label className="credit-topup-check">
              <input
                type="radio"
                name="credit-topup-card"
                checked={cardChoice === 'new'}
                onChange={() => {
                  setCardChoice('new');
                  clearSessions();
                }}
              />
              <span>{t('topUpNewCard')}</span>
            </label>
            {cardChoice === 'new' && (
              <label className="credit-topup-check">
                <input type="checkbox" checked={saveCard} onChange={(event) => setSaveCard(event.target.checked)} />
                <span>{t('topUpSaveCard')}</span>
              </label>
            )}
            {cardSession && cardChoice === 'new' && <div ref={cardMountRef} className="credit-topup-element" />}
          </div>
        )}

        {!testActive && channel === 'qr' && qr && (
          <div className="credit-topup-qr">
            <img src={qr.image} alt={t('topUpQr')} />
            <div className="credit-topup-qr-meta">
              <p>{t('topUpQrWaiting')}</p>
              <div className="credit-topup-qr-actions">
                <button type="button" className="credit-topup-secondary" onClick={() => void startQr()} disabled={paying}>
                  {t('topUpQrNew')}
                </button>
                <button type="button" className="credit-topup-secondary" onClick={cancelQr} disabled={paying}>
                  {t('topUpQrCancel')}
                </button>
              </div>
            </div>
          </div>
        )}

        <div className="credit-topup-consent">
          <label className="credit-topup-check">
            <input
              type="checkbox"
              checked={termsConsent}
              onChange={(event) => setTermsConsent(event.target.checked)}
            />
            <span>
              {t('topUpTermsLead')}{' '}
              <a href="#/terms" target="_blank" rel="noreferrer">{t('consentTerms')}</a>
              {', '}
              <a href="#/privacy" target="_blank" rel="noreferrer">{t('consentPrivacy')}</a>
              {' '}{t('consentAnd')}{' '}
              <a href="#/refunds" target="_blank" rel="noreferrer">{t('consentRefunds')}</a>.
            </span>
          </label>
          <label className="credit-topup-check">
            <input
              type="checkbox"
              checked={declarationConsent}
              onChange={(event) => setDeclarationConsent(event.target.checked)}
            />
            <span>{t('topUpDeclaration')}</span>
          </label>
        </div>

        {(testActive || channel === 'card' || !qr) && (
          <button
            type="button"
            onClick={() => void (channel === 'qr' && !testActive ? startQr() : payByCard())}
            disabled={paying || !termsConsent || !declarationConsent}
            className="credit-topup-pay"
          >
            {paying ? <Loader2 className="h-4 w-4 animate-spin" /> : channel === 'qr' && !testActive ? <QrCode className="h-4 w-4" /> : <CreditCard className="h-4 w-4" />}
            <span>
              {paying
                ? t('payCreditsLoading')
                : testActive
                  ? `${t('topUpTestPay')} (${euros})`
                  : channel === 'qr'
                    ? `${t('topUpShowQr')} (${euros})`
                    : cardSession
                      ? `${t('topUpConfirmPay')} (${euros})`
                      : `${t('payCard')} (${euros})`}
            </span>
          </button>
        )}
      </div>
    </div>
  );
};

export default CreditTopUpModal;
