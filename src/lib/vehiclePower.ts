const kwToken = /(\d+(?:[.,]\d+)?)\s*kw\b/gi;

export const compactKwText = (value: string) =>
  value.replace(kwToken, (_, amount: string) => `${amount}kW`).replace(/[ \t]{2,}/g, ' ').trim();

const dedupeKwText = (value: string) => {
  const seen = new Set<string>();
  return value
    .replace(/\d+(?:[.,]\d+)?kW\b/g, (token) => {
      const key = token.toLowerCase();
      if (seen.has(key)) return '';
      seen.add(key);
      return token;
    })
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
};

export const vehiclePowerLine = (parts: Array<string | number | null | undefined>) =>
  dedupeKwText(compactKwText(parts.map((part) => String(part ?? '').trim()).filter(Boolean).join(' ')));

export const powerAmount = (value: string) =>
  value.replace(/kw\b/gi, '').replace(/\s+/g, '').trim();

export const splitEnginePower = (value: string) => {
  const trimmed = value.trim();
  const match = trimmed.match(/^(.*?)(?:\s+)?(\d+(?:[.,]\d+)?)\s*kw\s*$/i);
  if (!match) return { engine: trimmed, powerKw: '' };
  return { engine: match[1].trim(), powerKw: match[2] };
};

export const joinEnginePower = (engine: string, powerKw: string) => {
  const content = engine.replace(kwToken, '').replace(/[ \t]{2,}/g, ' ').trim();
  const amount = powerAmount(powerKw);
  if (!amount) return content;
  return [content, `${amount}kW`].filter(Boolean).join(' ');
};
