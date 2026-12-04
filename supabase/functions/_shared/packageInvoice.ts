import { jsPDF } from "npm:jspdf@2.5.1";
import autoTable from "npm:jspdf-autotable@5.0.9";
import { LOGO_BASE64, LOGO_NATURAL_HEIGHT, LOGO_NATURAL_WIDTH } from "./invoiceLogo.ts";
import { ROBOTO_BOLD } from "./fonts/bold.ts";
import { ROBOTO_REGULAR } from "./fonts/regular.ts";
import {
  PACKAGE_ITEM_DESCRIPTION,
  SUPPLIER_VAT_NOTE,
  SUPPLIER_VAT_NOTE_EN,
  packageItemName,
} from "./creditPackages.ts";

export type PackageInvoiceInput = {
  invoiceNumber: string;
  issuedAt?: Date;
  credits: number;
  price: number;
  topupId: string;
  buyerName: string;
  buyerContact?: string;
  buyerStreet?: string;
  buyerPostal?: string;
  buyerCity?: string;
  buyerEmail?: string;
  buyerPhone?: string;
  buyerIco?: string;
  buyerDic?: string;
  language?: "SK" | "EN";
  settings?: unknown;
};

const BLUE: [number, number, number] = [14, 99, 196];
const INK: [number, number, number] = [15, 23, 42];
const MUTED: [number, number, number] = [71, 85, 105];
const SOFT: [number, number, number] = [191, 219, 254];
const LABEL: [number, number, number] = BLUE;
const WASH: [number, number, number] = [239, 246, 255];

type InvoiceSupplierSettings = {
  supplierName: string;
  supplierAddress: string;
  supplierIco: string;
  supplierDic: string;
  supplierRegister: string;
  vatNote: string;
  itemName: string;
  itemDescription: string;
  iban: string;
  swift: string;
};

const defaultInvoiceSettings = (): InvoiceSupplierSettings => ({
  supplierName: "REMAPPRO",
  supplierAddress: "J.Kráľa 2683/29, 990 01 Veľký Krtíš",
  supplierIco: "41281471",
  supplierDic: "1041196607",
  supplierRegister: "Živnostenský register Okresného úradu Veľký Krtíš, č. ŽR: 660-5049",
  vatNote: SUPPLIER_VAT_NOTE,
  itemName: "Elektronická diagnostika a nastavenie systémov vozidla",
  itemDescription: PACKAGE_ITEM_DESCRIPTION,
  iban: "SK46 7500 0000 0040 2556 6439",
  swift: "CEKOSKBX",
});

const invoiceSettingsFromRecord = (value: unknown): InvoiceSupplierSettings => {
  const fallback = defaultInvoiceSettings();
  const record = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const text = (key: keyof InvoiceSupplierSettings) => {
    const raw = record[key];
    return typeof raw === "string" && raw.trim() ? raw.trim() : fallback[key];
  };
  return {
    supplierName: text("supplierName"),
    supplierAddress: text("supplierAddress"),
    supplierIco: text("supplierIco"),
    supplierDic: text("supplierDic"),
    supplierRegister: text("supplierRegister"),
    vatNote: text("vatNote"),
    itemName: text("itemName"),
    itemDescription: text("itemDescription"),
    iban: text("iban"),
    swift: text("swift"),
  };
};

export const invoiceFooterText = (value: unknown) => {
  const invoiceSettings = invoiceSettingsFromRecord(value);
  return [
    invoiceSettings.supplierName,
    invoiceSettings.supplierAddress,
    `IČO: ${invoiceSettings.supplierIco}`,
    `DIČ: ${invoiceSettings.supplierDic}`,
    "info@remappro.eu",
  ].filter((part) => part.trim()).join(" | ");
};

const money = (value: number) => {
  const amount = Math.round((Number.isFinite(value) ? value : 0) * 100) / 100;
  const negative = amount < 0;
  const [whole, fraction] = Math.abs(amount).toFixed(2).split(".");
  return `${negative ? "-" : ""}${whole.replace(/\B(?=(\d{3})+(?!\d))/g, " ")},${fraction} €`;
};

const formatDate = (date: Date) => {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Bratislava",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).formatToParts(date);
  const pick = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  const day = pick("day").padStart(2, "0");
  const month = pick("month").padStart(2, "0");
  return `${day}.${month}.${pick("year")}`;
};

const filled = (value?: string) => value?.trim() || "";

const pairLines = (value: string): [string, string] => {
  const text = value.trim();
  const splitAt = text.indexOf(",");
  if (splitAt < 0) return [text, ""];
  return [text.slice(0, splitAt).trim(), text.slice(splitAt + 1).trim()];
};

const card = (doc: jsPDF, x: number, y: number, width: number, height: number) => {
  doc.setDrawColor(...SOFT);
  doc.setLineWidth(0.35);
  doc.roundedRect(x, y, width, height, 2.2, 2.2);
};

const fitText = (doc: jsPDF, text: string, width: number, size: number, bold = false) => {
  doc.setFont("Roboto", bold ? "bold" : "normal");
  let next = size;
  doc.setFontSize(next);
  while (next > 7 && doc.getTextWidth(text) > width) {
    next -= 0.4;
    doc.setFontSize(next);
  }
  return next;
};

const pdfFilename = (documentNumber: string) => `${documentNumber.replace(/[^\w.-]+/g, "_")}.pdf`;

export const renderPackageInvoice = (input: PackageInvoiceInput) => {
  const doc = new jsPDF({ unit: "mm", format: "a4", compress: true });
  doc.addFileToVFS("Roboto-Regular.ttf", ROBOTO_REGULAR);
  doc.addFileToVFS("Roboto-Bold.ttf", ROBOTO_BOLD);
  doc.addFont("Roboto-Regular.ttf", "Roboto", "normal");
  doc.addFont("Roboto-Bold.ttf", "Roboto", "bold");
  doc.setFont("Roboto", "normal");

  const margin = 18;
  const right = 192;
  const issued = input.issuedAt ?? new Date();
  const invoiceSettings = invoiceSettingsFromRecord(input.settings);
  const language = input.language === "EN" ? "en" : "sk";
  const itemName = packageItemName(input.credits);
  const itemDescription = invoiceSettings.itemDescription.trim() || PACKAGE_ITEM_DESCRIPTION;

  doc.setProperties({
    title: input.invoiceNumber,
    creator: "REMAPPRO B2B",
  });

  const logoHeight = 18;
  const logoWidth = logoHeight * (LOGO_NATURAL_WIDTH / LOGO_NATURAL_HEIGHT);
  const headerTop = 14;
  doc.addImage(LOGO_BASE64, "JPEG", margin, headerTop, logoWidth, logoHeight);

  const kind = "FAKTÚRA";
  doc.setFont("Roboto", "bold");
  const kindSize = fitText(doc, kind, 78, 7);
  doc.setFontSize(kindSize);
  doc.setTextColor(...LABEL);
  const kindWidth = doc.getTextWidth(kind) + 6;
  doc.setDrawColor(...SOFT);
  doc.roundedRect(right - kindWidth, headerTop - 1.2, kindWidth, 5.4, 1.3, 1.3);
  doc.text(kind, right - 3, headerTop + 2.4, { align: "right" });
  doc.setFont("Roboto", "bold");
  doc.setFontSize(15);
  doc.setTextColor(...INK);
  doc.text(`FAKTÚRA Č. ${input.invoiceNumber}`, right, headerTop + 11, { align: "right" });

  const contentWidth = right - margin;
  const mid = margin + contentWidth / 2;
  const pad = 4;
  const columnText = contentWidth / 2 - pad * 2;
  const partiesY = headerTop + logoHeight + 10;
  const lineStep = 4.5;
  const supplierLines = 8;
  const buyerRows = [
    filled(input.buyerName) || "Zákazník",
    filled(input.buyerContact),
    filled(input.buyerStreet),
    [input.buyerPostal, input.buyerCity].map((part) => part?.trim()).filter(Boolean).join(" "),
    filled(input.buyerPhone) ? `Tel.: ${filled(input.buyerPhone)}` : "",
    filled(input.buyerEmail) ? `E-mail: ${filled(input.buyerEmail)}` : "",
    filled(input.buyerIco) ? `IČO: ${filled(input.buyerIco)}` : "",
    filled(input.buyerDic) ? `DIČ: ${filled(input.buyerDic)}` : "",
  ].filter(Boolean);
  const partiesHeight = 8 + Math.max(supplierLines, buyerRows.length) * lineStep + 5;
  card(doc, margin, partiesY, contentWidth, partiesHeight);
  doc.setDrawColor(...SOFT);
  doc.setLineWidth(0.3);
  doc.line(mid, partiesY + 2.2, mid, partiesY + partiesHeight - 2.2);

  const heading = (text: string, role: string, x: number, columnRight: number) => {
    doc.setFont("Roboto", "bold");
    doc.setFontSize(8);
    doc.setTextColor(...LABEL);
    doc.text(text, x, partiesY + 6);
    doc.setFont("Roboto", "normal");
    doc.setFontSize(7.5);
    doc.text(role, columnRight - pad, partiesY + 6, { align: "right" });
  };
  heading("DODÁVATEĽ", "Vyhotovil", margin + pad, mid);
  heading("ODBERATEĽ", "Klient B2B", mid + pad, right);
  doc.setDrawColor(...SOFT);
  doc.setLineWidth(0.3);
  const partiesRuleY = partiesY + 8.3;
  doc.line(margin + pad, partiesRuleY, mid - pad, partiesRuleY);
  doc.line(mid + pad, partiesRuleY, right - pad, partiesRuleY);

  let cursor = partiesY + 12;
  const [addressLine, addressRest] = pairLines(invoiceSettings.supplierAddress);
  const [registerLine, registerRest] = pairLines(invoiceSettings.supplierRegister);
  const supplierVatNote = invoiceSettings.vatNote.trim() || SUPPLIER_VAT_NOTE;
  const supplierBody = [
    { text: invoiceSettings.supplierName || "REMAPPRO", bold: true, size: 11 },
    { text: addressLine, bold: false, size: 9 },
    { text: addressRest, bold: false, size: 9 },
  ];
  supplierBody.forEach((line) => {
    const size = fitText(doc, line.text, columnText, line.size, line.bold);
    doc.setFont("Roboto", line.bold ? "bold" : "normal");
    doc.setFontSize(size);
    doc.setTextColor(...INK);
    doc.text(line.text, margin + pad, cursor);
    cursor += lineStep;
  });
  const idValue = (label: string, value: string) => {
    doc.setFont("Roboto", "normal");
    doc.setFontSize(9);
    doc.setTextColor(...INK);
    doc.text(label, margin + pad, cursor);
    doc.text(value, margin + pad + 14, cursor);
    cursor += lineStep;
  };
  idValue("IČO:", invoiceSettings.supplierIco);
  idValue("DIČ:", invoiceSettings.supplierDic);
  [supplierVatNote, registerLine, registerRest].forEach((line) => {
    const size = fitText(doc, line, columnText, 8.5);
    doc.setFont("Roboto", "normal");
    doc.setFontSize(size);
    doc.setTextColor(...INK);
    doc.text(line, margin + pad, cursor);
    cursor += lineStep;
  });

  let buyerCursor = partiesY + 12;
  buyerRows.forEach((line, index) => {
    const size = fitText(doc, line, columnText, index === 0 ? 11 : 9, index === 0);
    doc.setFont("Roboto", index === 0 ? "bold" : "normal");
    doc.setFontSize(size);
    doc.setTextColor(...INK);
    doc.text(line, mid + pad, buyerCursor);
    buyerCursor += lineStep;
  });

  const paymentLabel = input.topupId ? "Uhradené kartou" : "Bankový prevod";
  const factsY = partiesY + partiesHeight + 4;
  const factsHeight = 30;
  card(doc, margin, factsY, contentWidth, factsHeight);
  doc.setDrawColor(...SOFT);
  doc.setLineWidth(0.3);
  doc.line(mid, factsY + 2.2, mid, factsY + factsHeight - 2.2);
  const factsRuleY = factsY + 8.3;
  doc.line(margin + pad, factsRuleY, mid - pad, factsRuleY);
  doc.line(mid + pad, factsRuleY, right - pad, factsRuleY);
  const labelAt = (text: string, x: number, y: number) => {
    doc.setFont("Roboto", "bold");
    doc.setFontSize(7);
    doc.setTextColor(...LABEL);
    doc.text(text, x, y);
  };
  const valueAt = (text: string, x: number, y: number, width: number, size = 9) => {
    const fitted = fitText(doc, text, width, size, true);
    doc.setFont("Roboto", "bold");
    doc.setFontSize(fitted);
    doc.setTextColor(...INK);
    doc.text(text, x, y);
  };
  labelAt("PLATOBNÉ ÚDAJE", margin + pad, factsY + 6);
  labelAt("IBAN", margin + pad, factsY + 12);
  valueAt(invoiceSettings.iban, margin + pad, factsY + 16.5, columnText, 9);
  labelAt("SWIFT / BIC", margin + pad, factsY + 22);
  labelAt("FORMA ÚHRADY", margin + contentWidth / 4, factsY + 22);
  valueAt(invoiceSettings.swift, margin + pad, factsY + 26.2, columnText / 2 - 2, 9);
  valueAt(paymentLabel, margin + contentWidth / 4, factsY + 26.2, columnText / 2 - 2, 9);

  labelAt("IDENTIFIKÁCIA A DÁTUMY", mid + pad, factsY + 6);
  labelAt("VARIABILNÝ SYMBOL", mid + pad, factsY + 12);
  labelAt("ČÍSLO FAKTÚRY", mid + contentWidth / 4, factsY + 12);
  valueAt(input.invoiceNumber, mid + pad, factsY + 16.5, columnText / 2 - 2, 8.5);
  valueAt(input.invoiceNumber, mid + contentWidth / 4, factsY + 16.5, columnText / 2 - 2, 8.5);
  const dateY = factsY + 22;
  labelAt("DÁTUM VYSTAVENIA", mid + pad, dateY);
  labelAt("DÁTUM SPLATNOSTI", mid + contentWidth / 4, dateY);
  valueAt(formatDate(issued), mid + pad, dateY + 4.2, columnText / 2 - 2, 9);
  valueAt(formatDate(issued), mid + contentWidth / 4, dateY + 4.2, columnText / 2 - 2, 9);

  const tableWidth = contentWidth;
  autoTable(doc, {
    startY: factsY + factsHeight + 4,
    margin: { left: margin, right: margin },
    theme: "grid",
    head: [["P.Č.", "NÁZOV POLOŽKY / SLUŽBY", "MNOŽSTVO", "CENA SPOLU"]],
    body: [["1.", itemName, "1 ks", money(input.price)]],
    styles: {
      font: "Roboto",
      fontStyle: "normal",
      fontSize: 9,
      textColor: INK,
      fillColor: [255, 255, 255],
      lineColor: SOFT,
      lineWidth: 0.2,
      cellPadding: { top: 2.2, right: 2, bottom: 10, left: 2 },
      valign: "top",
    },
    headStyles: {
      fontStyle: "bold",
      fontSize: 7.5,
      fillColor: WASH,
      textColor: LABEL,
      lineColor: SOFT,
      lineWidth: 0.2,
      cellPadding: 2.2,
    },
    columnStyles: {
      0: { cellWidth: 14, halign: "center" },
      1: { cellWidth: tableWidth - 14 - 28 - 34 },
      2: { cellWidth: 28, halign: "center" },
      3: { cellWidth: 34, halign: "right", fontStyle: "bold" },
    },
    didDrawCell: (data) => {
      if (data.section !== "body" || data.column.index !== 1) return;
      const packageDescription = invoiceSettings.itemName.trim()
        || invoiceSettings.itemDescription.trim()
        || PACKAGE_ITEM_DESCRIPTION;
      const description = itemDescription.trim() || packageDescription;
      doc.setFont("Roboto", "normal");
      doc.setFontSize(7.5);
      doc.setTextColor(...BLUE);
      const lines = doc.splitTextToSize(description, data.cell.width - 4);
      doc.text(lines, data.cell.x + 2, data.cell.y + data.cell.height - 2.2 - (lines.length - 1) * 3.2);
    },
  });

  const tableEnd = (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? factsY + factsHeight + 24;
  const summaryY = tableEnd + 6;
  const summaryWidth = 92;
  card(doc, right - summaryWidth, summaryY, summaryWidth, 18);
  doc.setFont("Roboto", "bold");
  doc.setFontSize(7);
  doc.setTextColor(...LABEL);
  doc.text("REKAPITULÁCIA", right - summaryWidth + 4, summaryY + 5.5);
  doc.text("EUR", right - 4, summaryY + 5.5, { align: "right" });
  doc.setFontSize(9);
  doc.setTextColor(...INK);
  doc.text("Celková suma na úhradu:", right - summaryWidth + 4, summaryY + 12.5);
  doc.setFontSize(12);
  doc.text(money(input.price), right - 4, summaryY + 12.5, { align: "right" });
  const localizedVatNote = language === "en" ? SUPPLIER_VAT_NOTE_EN : supplierVatNote;
  const noteBody = localizedVatNote === supplierVatNote ? "" : localizedVatNote;
  if (noteBody.trim()) {
    doc.setFont("Roboto", "bold");
    doc.setFontSize(8);
    doc.setTextColor(...LABEL);
    doc.text(language === "en" ? "Note:" : "Poznámka:", margin, summaryY + 5);
    const noteWidth = Math.max(48, right - summaryWidth - margin - 5);
    const noteTop = summaryY + 9.2;
    const noteBottom = doc.internal.pageSize.getHeight() - 22;
    doc.setFont("Roboto", "normal");
    doc.setTextColor(...INK);
    let size = 8;
    doc.setFontSize(size);
    let lines = doc.splitTextToSize(noteBody, noteWidth);
    let lineHeight = doc.getLineHeightFactor() * size / doc.internal.scaleFactor;
    while (noteTop + lines.length * lineHeight > noteBottom && size > 6.5) {
      size = Math.round((size - 0.3) * 10) / 10;
      doc.setFontSize(size);
      lines = doc.splitTextToSize(noteBody, noteWidth);
      lineHeight = doc.getLineHeightFactor() * size / doc.internal.scaleFactor;
    }
    const maxLines = Math.max(1, Math.floor((noteBottom - noteTop) / lineHeight));
    doc.text(lines.slice(0, maxLines), margin, noteTop);
  }

  const pageHeight = doc.internal.pageSize.getHeight();
  const footerY = pageHeight - 12;
  doc.setDrawColor(...BLUE);
  doc.setLineWidth(0.45);
  doc.line(margin, footerY - 6, right, footerY - 6);
  doc.setFont("Roboto", "normal");
  doc.setTextColor(...MUTED);
  const invoiceFooter = invoiceFooterText(invoiceSettings);
  let footerSize = 7.2;
  doc.setFontSize(footerSize);
  while (footerSize > 5.4 && doc.getTextWidth(invoiceFooter) > right - margin) {
    footerSize -= 0.2;
    doc.setFontSize(footerSize);
  }
  doc.text(invoiceFooter, (margin + right) / 2, footerY, { align: "center" });

  const dataUri = doc.output("datauristring");
  const content = dataUri.includes(",") ? dataUri.split(",")[1] : "";
  return { filename: pdfFilename(input.invoiceNumber), content };
};
