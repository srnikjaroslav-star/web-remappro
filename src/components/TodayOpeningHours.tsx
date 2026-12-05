import { useEffect, useState } from 'react';
import { currentDayKey, isSystemOnline, useSystemOnline, type DayKey } from '@/components/SystemStatus';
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

const TodayOpeningHours = () => {
  const { t } = useLanguage();
  const { ready, mode, schedule } = useSystemOnline();
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const interval = window.setInterval(() => setTick((value) => value + 1), 60000);
    return () => window.clearInterval(interval);
  }, []);

  if (!ready) return null;

  void tick;
  const key = currentDayKey();
  const day = schedule[key];
  const openNow = isSystemOnline(mode, schedule) && day.open;
  const hours = day.open ? `${day.from} – ${day.to}` : t('openingClosed');
  const label = t('openingToday', { day: t(DAY_LABEL[key]), hours });

  return (
    <p
      className={`order-today-hours max-w-full min-w-0 self-center rounded-md border px-2 py-0.5 text-center text-[11px] font-semibold leading-4 max-sm:mt-1 max-sm:basis-full sm:ml-auto sm:w-auto sm:whitespace-nowrap sm:px-2.5 sm:text-left ${
        openNow
          ? 'border-emerald-400 text-emerald-400'
          : 'border-red-400 text-red-400'
      }`}
      title={label}
    >
      {label}
    </p>
  );
};

export default TodayOpeningHours;
