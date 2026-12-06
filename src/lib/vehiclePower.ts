const kwToken = /(\d+(?:[.,]\d+)?)(\s*)kw\b/gi;

export const compactKwText = (value: string) =>
  value.replace(kwToken, (_, amount: string) => `${amount}kW`).replace(/[ \t]{2,}/g, ' ').trim();

export const textHasKw = (value: string) => /(\d+(?:[.,]\d+)?)\s*kw\b/i.test(value);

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

export const vehiclePowerLine = (parts: Array<string | number | null | undefined>) => {
  const text = dedupeKwText(compactKwText(parts.map((part) => String(part ?? '').trim()).filter(Boolean).join(' ')));
  return { text, missingKw: text.length > 0 && !textHasKw(text) };
};
