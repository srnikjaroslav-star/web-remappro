import { useEffect, useState } from 'react';
import { currentDayKey, useSystemOnline, type DayHours, type DayKey } from '@/components/SystemStatus';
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

const LAST_HOUR_SECONDS = 60 * 60;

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
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date());
  const read = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? '0');
  const hour = read('hour');
  const minute = read('minute');
  const second = read('second');
  return { hour, minute, second, totalSeconds: hour * 3600 + minute * 60 + second };
};

const secondsUntilClose = (from: string, to: string, now: number) => {
  const start = clockMinutes(from);
  const end = clockMinutes(to);
  if (start === null || end === null || start === end) return null;
  const startSec = start * 60;
  const endSec = end * 60;
  const day = 24 * 60 * 60;
  const inside = start < end ? now >= startSec && now < endSec : now >= startSec || now < endSec;
  if (!inside) return null;
  if (start < end) return endSec - now;
  if (now >= startSec) return day - now + endSec;
  return endSec - now;
};

const countdownText = (totalSeconds: number) => {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
};

const closedAfterHours = (day: DayHours, nowMinutes: number) => {
  if (!day.open) return false;
  const start = clockMinutes(day.from);
  const end = clockMinutes(day.to);
  if (start === null || end === null || start === end) return false;
  if (start < end) return nowMinutes >= end;
  return nowMinutes >= end && nowMinutes < start;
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
  const { t } = useLanguage();
  const { ready, mode, schedule } = useSystemOnline();
  const [clock, setClock] = useState(bratislavaClock);

  useEffect(() => {
    const interval = window.setInterval(() => setClock(bratislavaClock()), 1000);
    return () => window.clearInterval(interval);
  }, []);

  if (!ready) return null;

  const key = currentDayKey();
  const day = schedule[key];
  const secondsLeft = mode === 'offline' || !day.open ? null : secondsUntilClose(day.from, day.to, clock.totalSeconds);
  const portalOnline = mode === 'online' || secondsLeft !== null;
  const tone = !portalOnline ? 'closed' : secondsLeft !== null && secondsLeft <= LAST_HOUR_SECONDS ? 'closing' : 'open';
  const dayName = t(DAY_LABEL[key]);
  const closedLabel = closedAfterHours(day, clock.hour * 60 + clock.minute)
    ? t('openingClosed')
    : `${t('openingClosed')} — ${dayName}`;
  const hours = `${day.from} – ${day.to}`;
  const countdown = secondsLeft !== null ? countdownText(secondsLeft) : '';
  const closingNote = t('openingCountdown', { time: countdown });
  const label = tone === 'closed'
    ? closedLabel
    : tone === 'closing'
      ? t('openingCountdownTitle', { time: countdown })
      : t('openingToday', { day: dayName, hours });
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
          <span className={`text-base font-semibold leading-none ${tone === 'closing' ? 'tabular-nums' : ''}`}>{tone === 'closing' ? closingNote : dayName}</span>
        </>
      )}
    </p>
  );
};

export default TodayOpeningHours;
