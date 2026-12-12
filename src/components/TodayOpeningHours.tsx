import { useEffect, useState } from 'react';
import { currentDayKey, useSystemOnline, type DayKey } from '@/components/SystemStatus';
import { useLanguage } from '@/i18n/LanguageContext';
import type { TranslationKey } from '@/i18n/translations';

const DAY_LABEL: Record<DayKey, TranslationKey> = {
  mon: 'dayMon',
  tue: 'dayTue',
  wed: 'dayWed',
  thu: 'dayThu',
  fri: 'dayFri',
  sat: 'daySat',
  sun: 'daySun',
};

const clockMinutes = (value: string) => {
  const [hour, minute] = value.split(':').map(Number);
  if (!Number.isInteger(hour) || !Number.isInteger(minute)) return null;
  return hour * 60 + minute;
};

const bratislavaClock = () => {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Bratislava',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date());
  const hour = Number(parts.find((part) => part.type === 'hour')?.value ?? '0');
  const minute = Number(parts.find((part) => part.type === 'minute')?.value ?? '0');
  return { hour, minute, now: hour * 60 + minute };
};

const minutesUntilClose = (from: string, to: string, now: number) => {
  const start = clockMinutes(from);
  const end = clockMinutes(to);
  if (start === null || end === null || start === end) return null;
  const inside = start < end ? now >= start && now < end : now >= start || now < end;
  if (!inside) return null;
  if (start < end) return end - now;
  if (now >= start) return 24 * 60 - now + end;
  return end - now;
};

const ClockFace = ({ hour, minute }: { hour: number; minute: number }) => {
  const hourAngle = (hour % 12) * 30 + minute * 0.5;
  const minuteAngle = minute * 6;
  return (
    <svg viewBox="0 0 64 64" className="h-full w-auto shrink-0" aria-hidden="true">
      <defs>
        <radialGradient id="today-hours-glow" cx="34%" cy="28%" r="72%">
          <stop offset="0%" stopColor="currentColor" stopOpacity="0.5" />
          <stop offset="46%" stopColor="currentColor" stopOpacity="0.1" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx="32" cy="32" r="30" fill="none" stroke="currentColor" strokeOpacity="0.35" strokeWidth="1" />
      <circle cx="32" cy="32" r="26.2" fill="url(#today-hours-glow)" stroke="currentColor" strokeWidth="2.5" />
      <g stroke="currentColor" strokeLinecap="round">
        <line x1="32" y1="32" x2="32" y2="18.5" strokeWidth="3.1" transform={`rotate(${hourAngle} 32 32)`} />
        <line x1="32" y1="32" x2="32" y2="11" strokeWidth="2" transform={`rotate(${minuteAngle} 32 32)`} />
      </g>
      <circle cx="32" cy="32" r="2.2" fill="currentColor" />
    </svg>
  );
};

const TodayOpeningHours = () => {
  const { language, t } = useLanguage();
  const { ready, mode, schedule } = useSystemOnline();
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const interval = window.setInterval(() => setTick((value) => value + 1), 15000);
    return () => window.clearInterval(interval);
  }, []);

  if (!ready) return null;

  void tick;
  const key = currentDayKey();
  const day = schedule[key];
  const clock = bratislavaClock();
  const remaining = mode === 'offline' || !day.open ? null : minutesUntilClose(day.from, day.to, clock.now);
  const tone = remaining === null ? 'closed' : remaining > 60 ? 'open' : 'closing';
  const dayName = t(DAY_LABEL[key]);
  const closedLabel = `${t('openingClosed')} — ${dayName}`;
  const hours = `${day.from} – ${day.to}`;
  const closingNote = language === 'en' ? `Closes in 1h · ${dayName}` : `Zatvára o 1h · ${dayName}`;
  const status = tone === 'closing' ? closingNote : dayName;
  const label = tone === 'closed' ? closedLabel : tone === 'closing' ? closingNote : t('openingToday', { day: dayName, hours });
  const toneClass = tone === 'open'
    ? 'border-emerald-400 bg-emerald-400/10 text-emerald-300'
    : tone === 'closing'
      ? 'border-amber-300 bg-amber-300/10 text-amber-200'
      : 'border-red-400 bg-red-400/10 text-red-300';

  return (
    <p
      className={`order-today-hours box-border flex h-8 w-max max-w-full min-w-0 items-center gap-1 self-center whitespace-nowrap rounded-md border px-1 leading-none md:h-9 sm:ml-auto ${toneClass}`}
      title={label}
    >
      <ClockFace hour={clock.hour} minute={clock.minute} />
      <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-current" aria-hidden="true" />
      {tone === 'closed' ? (
        <span className="text-base font-semibold leading-none">{closedLabel}</span>
      ) : (
        <>
          <span className="text-xl font-bold leading-none tabular-nums">{hours}</span>
          <span className="text-base font-semibold leading-none">{status}</span>
        </>
      )}
    </p>
  );
};

export default TodayOpeningHours;
