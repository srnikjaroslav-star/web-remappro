import type { ReactNode } from 'react';

const iconClass = 'h-4 w-4';

export const AuthEyeIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" className={iconClass} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
);

export const AuthEyeOffIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" className={iconClass} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d="M3 3l18 18" />
    <path d="M10.6 6.2A10.8 10.8 0 0 1 12 6c6.5 0 10 6 10 6a18.5 18.5 0 0 1-4.2 4.7" />
    <path d="M6.1 6.8C3.6 8.5 2 12 2 12s3.5 6 10 6c1.3 0 2.5-.3 3.6-.7" />
    <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
  </svg>
);

export const AuthCheckIcon = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
    <path d="M5 12.5 9.2 17 19 7" />
  </svg>
);

type PasswordFieldProps = {
  id: string;
  label: string;
  value: string;
  shown: boolean;
  disabled?: boolean;
  autoComplete: 'current-password' | 'new-password';
  showLabel: string;
  hideLabel: string;
  onChange: (value: string) => void;
  onToggle: () => void;
};

export const AuthPasswordField = ({
  id,
  label,
  value,
  shown,
  disabled,
  autoComplete,
  showLabel,
  hideLabel,
  onChange,
  onToggle,
}: PasswordFieldProps) => (
  <label className="mb-4 block" htmlFor={id}>
    <span className="mb-1.5 block text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{label}</span>
    <span className="relative block">
      <input
        id={id}
        name="password"
        type={shown ? 'text' : 'password'}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        autoComplete={autoComplete}
        required
        minLength={6}
        disabled={disabled}
        className="auth-portal-input !pr-11"
      />
      <button
        type="button"
        aria-label={shown ? hideLabel : showLabel}
        aria-pressed={shown}
        disabled={disabled}
        onClick={onToggle}
        className="absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-[#00f2ff]/70 transition-colors hover:text-[#00f2ff] disabled:opacity-50"
      >
        {shown ? <AuthEyeOffIcon /> : <AuthEyeIcon />}
      </button>
    </span>
  </label>
);

type RememberFieldProps = {
  checked: boolean;
  disabled?: boolean;
  label: string;
  onChange: (checked: boolean) => void;
};

export const AuthRememberField = ({ checked, disabled, label, onChange }: RememberFieldProps) => (
  <label className="relative mb-5 flex cursor-pointer items-center gap-2.5">
    <input
      type="checkbox"
      checked={checked}
      onChange={(event) => onChange(event.target.checked)}
      disabled={disabled}
      className="peer sr-only"
    />
    <span
      aria-hidden="true"
      className="auth-remember-box peer-checked:border-[#00f2ff] peer-checked:bg-[#00f2ff]/15 peer-checked:shadow-[0_0_14px_rgba(0,242,255,0.7)] peer-focus-visible:outline peer-focus-visible:outline-1 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[#00f2ff] peer-disabled:opacity-60 [&>svg]:opacity-0 peer-checked:[&>svg]:opacity-100"
    >
      <AuthCheckIcon />
    </span>
    <span className="text-sm font-medium text-[#00f2ff]">{label}</span>
  </label>
);

export const AuthPortalCard = ({ children }: { children: ReactNode }) => (
  <div className="auth-portal-card">{children}</div>
);
