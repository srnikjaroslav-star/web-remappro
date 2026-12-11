import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import {
  loadInvoiceSettings,
  peekInvoiceSettings,
  saveInvoiceSettings,
  type InvoiceSettings,
} from '@/lib/invoiceSettings';

const fieldClass = 'invoice-field h-8 w-full rounded-md border border-white/10 bg-[#070b12] px-2.5 text-sm text-white focus:border-cyan-300/70 focus:outline-none';
const labelClass = 'mb-1 block text-[10px] font-bold uppercase leading-tight tracking-wide text-slate-400';

const draftFrom = (settings: InvoiceSettings) => ({
  supplierName: settings.supplierName,
  supplierAddress: settings.supplierAddress,
  supplierIco: settings.supplierIco,
  supplierDic: settings.supplierDic,
  supplierRegister: settings.supplierRegister,
  iban: settings.iban,
  swift: settings.swift,
});

type Draft = ReturnType<typeof draftFrom>;

const fieldOrder: (keyof Draft)[] = [
  'supplierName',
  'supplierAddress',
  'supplierIco',
  'supplierDic',
  'supplierRegister',
  'iban',
  'swift',
];

const fieldLabels: Record<keyof Draft, string> = {
  supplierName: 'Názov firmy / Meno',
  supplierAddress: 'Adresa',
  supplierIco: 'IČO',
  supplierDic: 'DIČ',
  supplierRegister: 'Register / č. ŽR',
  iban: 'IBAN',
  swift: 'SWIFT / BIC',
};

type InvoiceSettingsPanelProps = {
  onClose: () => void;
};

const InvoiceSettingsPanel = ({ onClose }: InvoiceSettingsPanelProps) => {
  const [draft, setDraft] = useState(() => draftFrom(peekInvoiceSettings()));
  const [saved, setSaved] = useState(() => draftFrom(peekInvoiceSettings()));
  const [keptItem, setKeptItem] = useState(() => {
    const settings = peekInvoiceSettings();
    return { itemName: settings.itemName, itemDescription: settings.itemDescription };
  });
  const [saving, setSaving] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  useEffect(() => {
    let active = true;
    loadInvoiceSettings().then((settings) => {
      if (!active) return;
      const next = draftFrom(settings);
      setDraft(next);
      setSaved(next);
      setKeptItem({ itemName: settings.itemName, itemDescription: settings.itemDescription });
    }).catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const changedKeys = fieldOrder.filter((key) => draft[key] !== saved[key]);
  const dirty = changedKeys.length > 0;

  useEffect(() => {
    if (!confirmOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !saving) setConfirmOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [confirmOpen, saving]);

  useEffect(() => {
    if (confirmOpen && !dirty) setConfirmOpen(false);
  }, [confirmOpen, dirty]);

  const update = (field: keyof Draft, value: string) => {
    setDraft((current) => ({ ...current, [field]: value }));
  };

  const requestSave = () => {
    if (!dirty || saving) return;
    const required = [
      draft.supplierName,
      draft.supplierAddress,
      draft.supplierIco,
      draft.supplierDic,
      draft.supplierRegister,
      draft.iban,
      draft.swift,
    ];
    if (required.some((value) => !value.trim())) {
      toast.error('Vyplňte všetky údaje dodávateľa aj faktúry.');
      return;
    }
    setConfirmOpen(true);
  };

  const save = async () => {
    if (!dirty || saving) return;
    const required = [
      draft.supplierName,
      draft.supplierAddress,
      draft.supplierIco,
      draft.supplierDic,
      draft.supplierRegister,
      draft.iban,
      draft.swift,
    ];
    if (required.some((value) => !value.trim())) {
      toast.error('Vyplňte všetky údaje dodávateľa aj faktúry.');
      return;
    }
    const next = {
      supplierName: draft.supplierName.trim(),
      supplierAddress: draft.supplierAddress.trim(),
      supplierIco: draft.supplierIco.trim(),
      supplierDic: draft.supplierDic.trim(),
      supplierRegister: draft.supplierRegister.trim(),
      vatNote: 'Dodávateľ nie je platiteľom DPH.',
      itemName: keptItem.itemName,
      itemDescription: keptItem.itemDescription,
      iban: draft.iban.trim(),
      swift: draft.swift.trim(),
      dueDays: 0,
    };
    setSaving(true);
    const stored = await saveInvoiceSettings(next);
    setSaving(false);
    if (!stored) {
      toast.error('Nastavenia faktúry sa nepodarilo uložiť.');
      return;
    }
    const nextDraft = draftFrom(next);
    setDraft(nextDraft);
    setSaved(nextDraft);
    setConfirmOpen(false);
    toast.success('Nastavenia faktúry sú uložené.');
    onClose();
  };

  const field = (name: keyof Draft, label: string, maxLength: number) => (
    <label className="block min-w-0">
      <span className={labelClass}>{label}</span>
      <input
        value={draft[name]}
        onChange={(event) => update(name, event.target.value)}
        disabled={saving}
        maxLength={maxLength}
        className={fieldClass}
      />
    </label>
  );

  const saveClass = dirty
    ? 'bg-emerald-400 text-slate-950 shadow-[0_0_28px_rgba(52,211,153,0.95)] hover:bg-emerald-300 hover:shadow-[0_0_36px_rgba(52,211,153,1)]'
    : 'cursor-default bg-emerald-800/70 text-emerald-50/75 shadow-[0_0_8px_rgba(16,185,129,0.22)]';

  return createPortal(
    <div className="admin-invoice-settings-overlay fixed inset-0 z-[80] flex items-center justify-center overflow-y-auto bg-black/70 p-4">
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="invoice-settings-title"
      className="admin-invoice-settings-dialog w-full max-w-md rounded-xl border border-[#eab308]/45 bg-[#0c121c] p-4 shadow-[0_0_28px_rgba(234,179,8,0.18)]"
    >
      <div className="flex items-center justify-between gap-3">
        <h2 id="invoice-settings-title" className="text-sm font-bold uppercase tracking-[0.14em] text-[#5eead4]">Nastavenia faktúry</h2>
        <button
          type="button"
          onClick={onClose}
          disabled={saving}
          aria-label="Zavrieť"
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-none border border-red-400/80 bg-red-500/10 text-xl leading-none text-red-300 shadow-[0_0_12px_rgba(248,113,113,0.45)] transition-shadow hover:bg-red-500/20 disabled:opacity-60"
        >
          ×
        </button>
      </div>
      <div className="mt-3 grid gap-2">
        {field('supplierName', 'Názov firmy / Meno', 80)}
        {field('supplierAddress', 'Adresa', 120)}
        {field('supplierIco', 'IČO', 20)}
        {field('supplierDic', 'DIČ', 20)}
        {field('supplierRegister', 'Register / č. ŽR', 180)}
        {field('iban', 'IBAN', 42)}
        {field('swift', 'SWIFT / BIC', 11)}
      </div>
      <div className="mt-3 flex items-center gap-2">
        <button
          type="button"
          onClick={requestSave}
          disabled={!dirty || saving}
          className={`inline-flex h-9 items-center justify-center rounded-md px-3 text-xs font-black tracking-wide transition-[background-color,box-shadow,color] duration-200 disabled:opacity-100 ${saveClass}`}
        >
          ULOŽIŤ ZMENY
        </button>
        <button
          type="button"
          onClick={onClose}
          disabled={saving}
          className="inline-flex h-9 shrink-0 items-center justify-center whitespace-nowrap rounded-lg border border-primary bg-primary/20 px-3 text-sm font-semibold text-primary shadow-[0_0_18px_rgba(0,242,255,0.45)] transition-all duration-200 hover:border-[#00f2ff] hover:bg-primary/30 hover:shadow-[0_0_26px_rgba(0,242,255,0.72)] disabled:opacity-60"
        >
          Zavrieť
        </button>
      </div>
      {confirmOpen ? (
        <div className="fixed inset-0 z-[96] flex items-center justify-center bg-black/80 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="invoice-settings-confirm-title"
            className="w-full max-w-md rounded-xl border border-rose-400/80 bg-[#140c10] p-4 shadow-[0_0_32px_rgba(244,63,94,0.5),inset_0_0_22px_rgba(244,63,94,0.12)]"
            onClick={(event) => event.stopPropagation()}
          >
            <h3 id="invoice-settings-confirm-title" className="text-sm font-bold text-rose-100">Naozaj chcete zmeniť fakturačné údaje?</h3>
            <ul className="mt-3 max-h-[min(50vh,22rem)] space-y-2 overflow-auto">
              {changedKeys.map((key) => (
                <li key={key} className="rounded-md border border-rose-400/30 bg-black/30 px-2.5 py-1.5">
                  <p className="text-[10px] font-bold uppercase tracking-wide text-rose-200">{fieldLabels[key]}</p>
                  <p className="mt-0.5 break-words text-sm text-slate-200">
                    <span className="text-slate-400">{saved[key].trim() || '—'}</span>
                    <span className="px-1 text-rose-300">→</span>
                    <span>{draft[key].trim() || '—'}</span>
                  </p>
                </li>
              ))}
            </ul>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => setConfirmOpen(false)}
                className="inline-flex h-8 items-center rounded-md border border-slate-400/50 bg-slate-800/80 px-3 text-xs font-bold text-slate-100 transition-colors hover:bg-slate-700 disabled:opacity-50"
              >
                Nie
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void save()}
                className="inline-flex h-8 items-center rounded-md border border-rose-400 bg-rose-500/20 px-3 text-xs font-bold text-rose-100 shadow-[0_0_14px_rgba(244,63,94,0.4)] transition-colors hover:bg-rose-500/30 disabled:opacity-50"
              >
                Áno
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
    </div>,
    document.body,
  );
};

export default InvoiceSettingsPanel;
