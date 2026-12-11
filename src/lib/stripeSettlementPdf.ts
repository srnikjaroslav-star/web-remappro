import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import regularFont from '../assets/fonts/Roboto-Regular.ttf';
import boldFont from '../assets/fonts/Roboto-Bold.ttf';
import type { StripeSettlement } from '@/lib/stripeSettlement';

const fontCache = new Map<string, Promise<string>>();

const fontBase64 = (url: string) => {
  const cached = fontCache.get(url);
  if (cached) return cached;
  const pending = fetch(url)
    .then((response) => {
      if (!response.ok) throw new Error('Font sa nepodarilo načítať');
      return response.arrayBuffer();
    })
    .then((buffer) => {
      const bytes = new Uint8Array(buffer);
      let binary = '';
      const step = 0x8000;
      for (let offset = 0; offset < bytes.length; offset += step) {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + step));
      }
      return btoa(binary);
    });
  fontCache.set(url, pending);
  return pending;
};

const money = (value: number) => {
  const amount = Math.round((Number.isFinite(value) ? value : 0) * 100) / 100;
  const negative = amount < 0;
  const [whole, fraction] = Math.abs(amount).toFixed(2).split('.');
  return `${negative ? '-' : ''}${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ' ')},${fraction} €`;
};

const skDate = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return value || '—';
  return `${value.slice(8, 10)}.${value.slice(5, 7)}.${value.slice(0, 4)}`;
};

export type StripePdfDocument = {
  number: string;
  issuedAt: string;
  amount: number;
};

const issuedLabel = (value: string) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return skDate(value.slice(0, 10));
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Bratislava',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const pick = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? '';
  return `${pick('day')}.${pick('month')}.${pick('year')}`;
};

const savePdfFile = (doc: jsPDF, filename: string) => {
  const blob = doc.output('blob');
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
};

const useRoboto = async (doc: jsPDF) => {
  try {
    const [regular, bold] = await Promise.all([fontBase64(regularFont), fontBase64(boldFont)]);
    doc.addFileToVFS('Roboto-Regular.ttf', regular);
    doc.addFileToVFS('Roboto-Bold.ttf', bold);
    doc.addFont('Roboto-Regular.ttf', 'Roboto', 'normal');
    doc.addFont('Roboto-Bold.ttf', 'Roboto', 'bold');
    doc.setFont('Roboto', 'normal');
    return 'Roboto';
  } catch (error) {
    console.error('[stripe-pdf-font]', error);
    doc.setFont('helvetica', 'normal');
    return 'helvetica';
  }
};

export const downloadStripeSettlementPdf = async (input: {
  from: string;
  to: string;
  documents: StripePdfDocument[];
  documentGross: number;
  settlement: StripeSettlement | null;
}) => {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  const font = await useRoboto(doc);
  const loaded = input.settlement !== null;
  const settlement = input.settlement;
  const grossGap = loaded
    ? Math.round((settlement.gross - input.documentGross) * 100) / 100
    : null;
  doc.setFont(font, 'bold');
  doc.setFontSize(16);
  doc.setTextColor(8, 20, 32);
  doc.text('Stripe výplaty', 14, 18);
  doc.setFont(font, 'normal');
  doc.setFontSize(11);
  doc.text(`Obdobie ${skDate(input.from)} – ${skDate(input.to)}`, 14, 26);
  doc.setFontSize(10);
  const stripeValue = (value: number | null) => (loaded && value !== null ? money(value) : '—');
  const lines = [
    `Počet vystavených dokladov: ${input.documents.length}`,
    `Hrubé vystavené doklady za dobitie kreditov: ${money(input.documentGross)}`,
    `Stripe hrubé platby vo výplatách: ${stripeValue(settlement?.gross ?? null)}`,
    ...(grossGap ? [`Rozdiel hrubých platieb a dokladov: ${money(grossGap)}`] : []),
    `Poplatky Stripe: ${stripeValue(settlement?.fee ?? null)}`,
    `Čistá výplata na účet: ${stripeValue(settlement?.net ?? null)}`,
  ];
  lines.forEach((line, index) => {
    doc.text(line, 14, 36 + index * 6);
  });
  const note = !loaded
    ? 'Live výplaty a poplatky Stripe zatiaľ neboli načítané zo servera. Prehľad obsahuje vystavené doklady za zvolené obdobie.'
    : grossGap
      ? 'Rozdiel hrubých platieb a dokladov je položka vo výplate Stripe bez priradeného dokladu. Čistá výplata na účet je hrubé platby mínus poplatky.'
      : 'Čistá výplata na účet je hrubé platby Stripe mínus poplatky Stripe.';
  doc.setFontSize(9);
  doc.setTextColor(71, 85, 105);
  const noteY = 36 + lines.length * 6 + 2;
  const noteLines = doc.splitTextToSize(note, 182) as string[];
  doc.text(noteLines, 14, noteY);
  const tableStart = noteY + noteLines.length * 4 + 4;
  const tableFont = font === 'Roboto' ? 'Roboto' : 'helvetica';
  autoTable(doc, {
    startY: tableStart,
    head: [['Číslo dokladu', 'Dátum', 'Suma']],
    body: input.documents.length
      ? input.documents.map((row) => [row.number, issuedLabel(row.issuedAt), money(row.amount)])
      : [['—', '—', money(0)]],
    styles: { font: tableFont, fontSize: 9, textColor: [15, 23, 42] },
    headStyles: { font: tableFont, fontStyle: 'bold', fillColor: [8, 47, 73], textColor: [103, 232, 249] },
    columnStyles: { 2: { halign: 'right' } },
  });
  const afterDocuments = (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? tableStart + 20;
  autoTable(doc, {
    startY: afterDocuments + 8,
    head: [['ID výplaty', 'Dátum', 'Hrubé', 'Poplatok', 'Na účet']],
    body: settlement && settlement.payouts.length
      ? settlement.payouts.map((row) => [
        row.id,
        skDate(row.arrivalDate),
        money(row.gross),
        money(row.fee),
        money(row.net),
      ])
      : [['—', '—', '—', '—', '—']],
    styles: { font: tableFont, fontSize: 9, textColor: [15, 23, 42] },
    headStyles: { font: tableFont, fontStyle: 'bold', fillColor: [8, 47, 73], textColor: [253, 224, 71] },
    columnStyles: {
      2: { halign: 'right' },
      3: { halign: 'right' },
      4: { halign: 'right' },
    },
  });
  savePdfFile(doc, `stripe-vyplaty-${input.from}-${input.to}.pdf`);
};
