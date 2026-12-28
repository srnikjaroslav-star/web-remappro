import { formatCreditUnits } from '@/lib/creditUnits';
import type { CatalogService } from '@/lib/serviceCatalog';

export type StageOption = {
  id: string;
  years: string;
  price: number;
};

export type StageGroup = {
  id: string;
  label: string;
  options: StageOption[];
};

export const CATEGORY_TCU = 'TCU';
export const CATEGORY_STAGE_DIESEL = 'Stage 1 Diesel';
export const CATEGORY_STAGE_PETROL = 'Stage 1 Petrol';

const DIESEL = /^stage\s*1\s*diesel\s*[·|:–—-]\s*(.+)$/i;
const PETROL = /^stage\s*1\s*(?:gasoline\s*\/\s*petrol|gasoline|petrol)\s*[·|:–—-]\s*(.+)$/i;

const yearStart = (years: string) => Number(years.match(/\d{4}/)?.[0] ?? 9999);

const stageKind = (service: { name: string; category: string }) => {
  if (service.category === CATEGORY_STAGE_DIESEL) return 'stage1-diesel';
  if (service.category === CATEGORY_STAGE_PETROL) return 'stage1-petrol';
  if (service.category !== 'Performance') return null;
  const name = service.name.trim();
  if (DIESEL.test(name)) return 'stage1-diesel';
  if (PETROL.test(name)) return 'stage1-petrol';
  return null;
};

const collect = (services: CatalogService[], kind: 'stage1-diesel' | 'stage1-petrol', pattern: RegExp) =>
  services
    .filter((service) => stageKind(service) === kind)
    .map((service) => ({
      id: service.id,
      years: service.name.trim().match(pattern)?.[1]?.trim() ?? service.name.trim(),
      price: service.price,
    }))
    .sort((a, b) => yearStart(a.years) - yearStart(b.years) || a.years.localeCompare(b.years, 'sk'));

export const stageGroupsFromCatalog = (services: CatalogService[]): StageGroup[] => {
  const groups = [
    { id: 'stage1-diesel', label: 'Stage 1 Diesel', options: collect(services, 'stage1-diesel', DIESEL) },
    { id: 'stage1-petrol', label: 'Stage 1 Gasoline / Petrol', options: collect(services, 'stage1-petrol', PETROL) },
  ];
  return groups.filter((group) => group.options.length > 0);
};

export const isStageDropdownService = (service: { name: string; category: string }) =>
  stageKind(service) !== null;

export const isLegacyStage1 = (service: { name: string; category: string }) =>
  service.category === 'Performance'
  && /stage\s*1/i.test(service.name)
  && !isStageDropdownService(service);

export const stageGroupSelection = (group: StageGroup, selectedIds: string[]) =>
  group.options.find((option) => selectedIds.includes(option.id))?.id ?? '';

export const formatCredits = (price: number, language: 'sk' | 'en' = 'sk') =>
  formatCreditUnits(price, language);
