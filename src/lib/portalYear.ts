export type YearFilter = number | 'all';

export const portalCalendarYear = (date = new Date()) => {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Bratislava',
    year: 'numeric',
  }).formatToParts(date);
  const year = Number(parts.find((part) => part.type === 'year')?.value);
  return Number.isInteger(year) && year > 0 ? year : date.getFullYear();
};

export const yearOfTimestamp = (value?: string | null) => {
  if (!value) return 0;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 0;
  return portalCalendarYear(date);
};

export const portalYearChoices = (currentYear = portalCalendarYear()) => {
  const years = new Set<number>([currentYear, 2027, 2026]);
  return [...years].sort((left, right) => right - left);
};

export const matchesYearFilter = (value: string | null | undefined, filter: YearFilter) => {
  if (filter === 'all') return true;
  return yearOfTimestamp(value) === filter;
};

export const yearFilterForTimestamp = (value: string | null | undefined, choices = portalYearChoices()): YearFilter => {
  const year = yearOfTimestamp(value);
  return choices.includes(year) ? year : 'all';
};
