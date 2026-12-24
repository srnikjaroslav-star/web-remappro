export type CreditLinkTopup = {
  user_id: string;
  invoice_number: string | null;
  credits: number | null;
  amount: number | null;
  created_at: string;
};

export type CreditLinkTx = {
  id: string;
  user_id: string;
  amount: number;
  order_id: string | null;
  note: string | null;
  created_at: string;
};

export type CreditLinkOrder = {
  id: string;
  user_id: string | null;
  order_number: string | null;
  status: string | null;
  credit_note_number: string | null;
  created_at: string;
  external_ref?: string | null;
};

export type CreditOrderLinkRow = {
  order_id: string;
  user_id: string;
  display_number: string;
  external_ref: string;
  invoice_number: string;
  manual: boolean;
  cancelled: boolean;
  document_label: string;
};

type Lot = {
  key: string;
  kind: "invoice" | "manual";
  invoiceNumber: string;
  year: number;
  remaining: number;
};

const MANUAL_LABEL = "Bez dokladu (manuálny kredit)";
const OLD_ORDER = /^RP-[A-Z0-9]+$/i;

const num = (value: unknown) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

const text = (value: unknown) => String(value ?? "").trim();

const bratislavaYear = (value: string) => {
  const date = new Date(value);
  const year = Number(new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/Bratislava",
    year: "numeric",
  }).format(Number.isNaN(date.getTime()) ? new Date() : date));
  return Number.isInteger(year) && year >= 2000 ? year : new Date().getFullYear();
};

const pad = (serial: number) => String(serial).padStart(2, "0");

const cancelledOrder = (order: CreditLinkOrder | undefined) =>
  Boolean(order && (order.status === "cancelled" || text(order.credit_note_number)));

const topupCredits = (row: CreditLinkTopup) => {
  const credits = num(row.credits);
  return credits > 0 ? credits : num(row.amount);
};

export const buildCreditOrderLinks = (
  topups: CreditLinkTopup[],
  transactions: CreditLinkTx[],
  orders: CreditLinkOrder[],
): CreditOrderLinkRow[] => {
  const ordersById = new Map(orders.map((row) => [row.id, row]));
  const topupsByUser = new Map<string, CreditLinkTopup[]>();
  for (const row of topups) {
    const userId = text(row.user_id);
    if (!userId) continue;
    const list = topupsByUser.get(userId) ?? [];
    list.push(row);
    topupsByUser.set(userId, list);
  }
  for (const list of topupsByUser.values()) {
    list.sort((left, right) => left.created_at.localeCompare(right.created_at));
  }

  const txByUser = new Map<string, CreditLinkTx[]>();
  for (const row of transactions) {
    const userId = text(row.user_id);
    if (!userId) continue;
    const list = txByUser.get(userId) ?? [];
    list.push(row);
    txByUser.set(userId, list);
  }

  const links: CreditOrderLinkRow[] = [];

  for (const [userId, rows] of txByUser) {
    rows.sort((left, right) => left.created_at.localeCompare(right.created_at) || left.id.localeCompare(right.id));
    const unusedTopups = [...(topupsByUser.get(userId) ?? [])];
    const lots: Lot[] = [];
    const spends = new Map<string, { allocations: { lot: Lot; amount: number }[] }>();
    const invoiceSerial = new Map<string, number>();
    const manualSerial = new Map<number, number>();

    const takeTopup = (amount: number, createdAt: string) => {
      const stamp = Date.parse(createdAt);
      let best = -1;
      let bestDelta = Number.POSITIVE_INFINITY;
      unusedTopups.forEach((row, index) => {
        if (Math.abs(topupCredits(row) - amount) >= 0.001) return;
        const delta = Math.abs(Date.parse(row.created_at) - stamp);
        if (delta < bestDelta) {
          best = index;
          bestDelta = delta;
        }
      });
      if (best < 0) return null;
      const [matched] = unusedTopups.splice(best, 1);
      return matched ?? null;
    };

    for (const tx of rows) {
      const amount = num(tx.amount);
      const orderId = text(tx.order_id);
      if (amount > 0 && orderId) {
        const spend = spends.get(orderId);
        if (spend) {
          for (const part of spend.allocations) part.lot.remaining = Math.round((part.lot.remaining + part.amount) * 100) / 100;
        }
        continue;
      }
      if (amount > 0) {
        const packageTopup = /dobitie bal/i.test(text(tx.note));
        const matched = packageTopup || unusedTopups.some((row) => Math.abs(topupCredits(row) - amount) < 0.001)
          ? takeTopup(amount, tx.created_at)
          : null;
        const invoiceNumber = text(matched?.invoice_number);
        const year = bratislavaYear(tx.created_at);
        if (invoiceNumber) {
          lots.push({
            key: `invoice:${invoiceNumber}`,
            kind: "invoice",
            invoiceNumber,
            year,
            remaining: amount,
          });
        } else {
          lots.push({
            key: `manual:${tx.id}`,
            kind: "manual",
            invoiceNumber: "",
            year,
            remaining: amount,
          });
        }
        continue;
      }
      if (amount >= 0 || !orderId) continue;

      let left = Math.round(-amount * 100) / 100;
      const allocations: { lot: Lot; amount: number }[] = [];
      for (const lot of lots) {
        if (left <= 0) break;
        if (lot.remaining <= 0) continue;
        const take = Math.min(lot.remaining, left);
        lot.remaining = Math.round((lot.remaining - take) * 100) / 100;
        left = Math.round((left - take) * 100) / 100;
        allocations.push({ lot, amount: take });
      }
      spends.set(orderId, { allocations });

      const order = ordersById.get(orderId);
      const source = allocations[0]?.lot;
      const year = bratislavaYear(order?.created_at || tx.created_at);
      let displayNumber = "";
      let invoiceNumber = "";
      let manual = false;
      if (source?.kind === "invoice" && source.invoiceNumber) {
        const next = (invoiceSerial.get(source.invoiceNumber) ?? 0) + 1;
        invoiceSerial.set(source.invoiceNumber, next);
        displayNumber = `RP${source.invoiceNumber}-${pad(next)}`;
        invoiceNumber = source.invoiceNumber;
      } else {
        const next = (manualSerial.get(year) ?? 0) + 1;
        manualSerial.set(year, next);
        displayNumber = `RP-MAN-${year}-${pad(next)}`;
        manual = true;
      }

      const storedNumber = text(order?.order_number);
      const storedExternal = text(order?.external_ref);
      const externalRef = storedExternal || (OLD_ORDER.test(storedNumber) ? storedNumber.toUpperCase() : storedNumber);
      links.push({
        order_id: orderId,
        user_id: userId,
        display_number: displayNumber,
        external_ref: externalRef,
        invoice_number: invoiceNumber,
        manual,
        cancelled: cancelledOrder(order),
        document_label: manual ? MANUAL_LABEL : invoiceNumber,
      });
    }
  }

  return links;
};
