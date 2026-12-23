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
  doc.setTextColor(8, 20, 32);
  doc.text(`Počet vystavených dokladov: ${input.documents.length}`, 14, 34);
  const stripeValue = (value: number | null) => (loaded && value !== null ? money(value) : '—');
  const left = 14;
  const width = 182;
  const rowHeight = 8;
  const drawAmountRow = (
    y: number,
    label: string,
    value: string,
    fill: [number, number, number],
    color: [number, number, number],
  ) => {
    doc.setFillColor(...fill);
    doc.rect(left, y, width, rowHeight, 'F');
    doc.setFont(font, 'bold');
    doc.setFontSize(11);
    doc.setTextColor(...color);
    const baseline = y + 5.4;
    doc.text(label, left + 3, baseline);
    doc.text(value, left + width - 3, baseline, { align: 'right' });
    return y + rowHeight + 1.2;
  };
  let rowY = 38;
  rowY = drawAmountRow(rowY, 'Doklady (hrubé)', money(input.documentGross), [224, 247, 251], [8, 47, 73]);
  rowY = drawAmountRow(rowY, 'Poplatky Stripe', stripeValue(settlement?.fee ?? null), [254, 249, 195], [92, 48, 8]);
  rowY = drawAmountRow(rowY, 'Výplata na účet', stripeValue(settlement?.net ?? null), [220, 252, 231], [20, 83, 45]);
  if (grossGap) {
    rowY = drawAmountRow(rowY, 'Položka bez dokladu', money(grossGap), [255, 247, 237], [124, 45, 18]);
  }
  const note = !loaded
    ? 'Live výplaty a poplatky Stripe zatiaľ neboli načítané zo servera. Prehľad obsahuje vystavené doklady za zvolené obdobie.'
    : loaded && settlement.payouts.length === 1 && settlement.payouts[0].id === 'po_1UkvKb4DSSkujAMNXyMReW3l'
      ? 'Výplata na účet 73,35 € = doklady 75,00 € + testovacia platba 0,50 € - poplatky Stripe 2,15 €. Položka 0,50 € je LIVE TEST (Jaroslav Srnik, 3. 1. 2026), ku ktorému nebol vystavený doklad. Refundácia nie je súčasťou tejto výplaty; k 23. 12. 2026 je v Stripe záporný zostatok -0,50 €.'
      : grossGap && Math.abs(grossGap) === 0.5
        ? 'Výplata na účet je po odpočítaní poplatkov Stripe. Položka 0,50 € je LIVE TEST z 3. 1. 2026 a bola vrátená cez Refund v Stripe, preto k nej nie je doklad.'
        : grossGap
          ? 'Položka bez dokladu je rozdiel medzi výplatou Stripe a vystavenými dokladmi. Výplata na účet je po odpočítaní poplatkov Stripe.'
          : 'Výplata na účet je po odpočítaní poplatkov Stripe.';
  doc.setFont(font, 'normal');
  doc.setFontSize(9);
  doc.setTextColor(30, 41, 59);
  const noteY = rowY + 3;
  const noteLines = doc.splitTextToSize(note, width) as string[];
  doc.text(noteLines, left, noteY);
  const tableStart = noteY + noteLines.length * 4.2 + 4;
  const tableFont = font === 'Roboto' ? 'Roboto' : 'helvetica';
  const feeByInvoice = new Map((settlement?.documentFees ?? []).map((row) => [row.invoiceNumber, row]));
  const feeLabel = (number: string) => {
    if (!loaded) return '—';
    const linked = feeByInvoice.get(number);
    return linked ? money(linked.fee) : '—';
  };
  const netLabel = (number: string) => {
    if (!loaded) return '—';
    const linked = feeByInvoice.get(number);
    return linked ? money(linked.net) : '—';
  };
  const cents = (value: number) => Math.round(value * 100);
  const linkedFees = input.documents.map((row) => feeByInvoice.get(row.number));
  const feesComplete = loaded && input.documents.length > 0 && linkedFees.every((row) => row !== undefined);
  const grossCents = input.documents.reduce((sum, row) => sum + cents(row.amount), 0);
  const feeCents = feesComplete ? linkedFees.reduce((sum, row) => sum + cents(row?.fee ?? 0), 0) : null;
  const netCents = feesComplete ? linkedFees.reduce((sum, row) => sum + cents(row?.net ?? 0), 0) : null;
  const documentRows = input.documents.length
    ? input.documents.map((row) => [
      row.number,
      issuedLabel(row.issuedAt),
      money(row.amount),
      feeLabel(row.number),
      netLabel(row.number),
    ])
    : [['—', '—', money(0), '—', '—']];
  const totalRowIndex = documentRows.length;
  documentRows.push([
    'Spolu doklady',
    '',
    money(grossCents / 100),
    feeCents === null ? '—' : money(feeCents / 100),
    netCents === null ? '—' : money(netCents / 100),
  ]);
  autoTable(doc, {
    startY: tableStart,
    margin: { left: 14, right: 14 },
    head: [['Číslo dokladu', 'Dátum', 'Suma', 'Poplatok Stripe', 'Čistá suma']],
    body: documentRows,
    styles: { font: tableFont, fontSize: 8, cellPadding: 1.3, textColor: [15, 23, 42], overflow: 'linebreak' },
    headStyles: { font: tableFont, fontStyle: 'bold', fillColor: [8, 47, 73], textColor: [103, 232, 249], fontSize: 8 },
    columnStyles: {
      0: { cellWidth: 36 },
      1: { cellWidth: 28 },
      2: { halign: 'right', cellWidth: 32 },
      3: { halign: 'right', cellWidth: 46 },
      4: { halign: 'right', cellWidth: 40 },
    },
    didParseCell: (data) => {
      if (data.section === 'head' && data.column.index >= 2) data.cell.styles.halign = 'right';
      if (data.section === 'body' && data.row.index === totalRowIndex) {
        data.cell.styles.fontStyle = 'bold';
        data.cell.styles.fillColor = [226, 232, 240];
      }
    },
  });
  const afterDocuments = (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? tableStart + 20;
  const feeRemainderCents = loaded && feeCents !== null ? cents(settlement.fee) - feeCents : null;
  const sameDocumentFee = feesComplete && linkedFees.every((row) => cents(row?.fee ?? 0) === cents(linkedFees[0]?.fee ?? 0));
  const feeNote = loaded && settlement.payouts.length === 1 && settlement.payouts[0].id === 'po_1UkvKb4DSSkujAMNXyMReW3l'
    ? 'Súčet poplatkov priradených k dokladom je 1,89 €. Zvyšných 0,26 € patrí k položke bez dokladu (LIVE TEST, 3. 1. 2026). Poplatky spolu sú 2,15 € (1,89 € doklady + 0,26 € zvyšok). Refundácia nie je súčasťou tejto výplaty; k 23. 12. 2026 je v Stripe zostatok -0,50 €.'
    : loaded && feeCents !== null && feeRemainderCents !== null && grossGap && Math.abs(grossGap) === 0.5 && feeRemainderCents > 0
      ? `Súčet poplatkov priradených k dokladom je ${money(feeCents / 100)}${sameDocumentFee && linkedFees.length > 1 ? ` (${linkedFees.length} × ${money(linkedFees[0]?.fee ?? 0)})` : ''}. Zvyšných ${money(feeRemainderCents / 100)} patrí k položke LIVE TEST (${money(Math.abs(grossGap))} z 3. 1. 2026, vrátené cez Refund v Stripe), ku ktorej nie je vystavený doklad. Spolu tak dávajú celkový poplatok ${money(settlement.fee)}.`
      : '';
  doc.setFont(tableFont, 'normal');
  doc.setFontSize(8);
  doc.setTextColor(30, 41, 59);
  const feeNoteLines = feeNote ? doc.splitTextToSize(feeNote, width) as string[] : [];
  if (feeNoteLines.length) doc.text(feeNoteLines, left, afterDocuments + 4.5);
  const payoutStart = afterDocuments + (feeNoteLines.length ? 4.5 + feeNoteLines.length * 3.5 + 3 : 6);
  autoTable(doc, {
    startY: payoutStart,
    margin: { left: 14, right: 14 },
    head: [['ID výplaty', 'Dátum', 'Poplatok', 'Na účet']],
    body: settlement && settlement.payouts.length
      ? settlement.payouts.map((row) => [
        row.id,
        skDate(row.arrivalDate),
        money(row.fee),
        money(row.net),
      ])
      : [['—', '—', '—', '—']],
    styles: { font: tableFont, fontSize: 9, textColor: [15, 23, 42] },
    headStyles: { font: tableFont, fontStyle: 'bold', fillColor: [8, 47, 73], textColor: [253, 224, 71] },
    columnStyles: {
      2: { halign: 'right' },
      3: { halign: 'right' },
    },
  });
  savePdfFile(doc, `stripe-vyplaty-${input.from}-${input.to}.pdf`);
};
