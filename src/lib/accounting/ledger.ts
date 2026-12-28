/**
 * The books, worked out from what happened (double entry, whole paise).
 *
 * Pure functions only — no database — so every rule here can be tested. An
 * order's entries always follow its current state: cancelling it voids the
 * invoice, refunding it books the refund on the day it was refunded, and
 * deleting it takes it out of the books.
 */

export type AccountType = "ASSET" | "LIABILITY" | "EQUITY" | "INCOME" | "COGS" | "EXPENSE";
export type AccountRow = { id: string; key: string | null; code: string; name: string; type: AccountType; isMoney: boolean; active: boolean; description?: string | null };

export type EntryKind = "invoice" | "receipt" | "refund" | "membership" | "expense" | "bill" | "bill_payment" | "journal" | "transfer";
export const ENTRY_LABEL: Record<EntryKind, string> = {
  invoice: "Invoice",
  receipt: "Payment Received",
  refund: "Refund",
  membership: "Membership",
  expense: "Expense",
  bill: "Bill",
  bill_payment: "Bill Payment",
  journal: "Journal",
  transfer: "Transfer",
};

export type Line = { accountId: string; debit: number; credit: number };
export type Entry = { date: string; kind: EntryKind; ref: string; party: string; note: string; sourceId: string; lines: Line[] };

export type GstRule = { registered: boolean; rate: number; from: string | null };

/** Tax inside a tax-inclusive amount, for a sale on this date. */
export function gstInside(paise: number, date: string, gst: GstRule): number {
  if (!gst.registered || !gst.from || date < gst.from || gst.rate <= 0) return 0;
  return Math.round((paise * gst.rate) / (100 + gst.rate));
}

export type LedgerOrder = {
  id: string;
  invoiceNo: string | null;
  /** Invoice date, India time. */
  date: string;
  dueDate: string;
  customerName: string;
  status: string;
  paymentMethod: string;
  paymentStatus: string;
  /** Whole rupees, as orders are stored. */
  subtotal: number;
  deliveryFee: number;
  total: number;
  codConfirmPaid: number;
  codBalanceDue: number;
  hasGatewayPayment: boolean;
  refundAmount: number | null;
  refundDate: string | null;
  receipts: { id: string; date: string; amount: number; accountId: string; mode: string; reference: string | null }[];
};

export const invoiceRef = (o: { id: string; invoiceNo: string | null }) => o.invoiceNo ?? `#${o.id.slice(-6).toUpperCase()}`;

/** What the customer paid through the gateway for this order, in paise. */
export function gatewayPaid(o: LedgerOrder): number {
  if (!["PAID", "PARTIAL", "REFUNDED"].includes(o.paymentStatus)) return 0;
  if (o.paymentMethod === "manual") return 0;
  if (o.paymentMethod === "cod") return (o.codConfirmPaid || (o.hasGatewayPayment && o.codBalanceDue === 0 ? o.total : 0)) * 100;
  return o.hasGatewayPayment || o.receipts.length === 0 ? o.total * 100 : 0;
}

/** Manual invoices saved as "paid" with no receipt behind them: counted as cash. */
export function impliedCash(o: LedgerOrder): number {
  return o.paymentMethod === "manual" && ["PAID", "REFUNDED"].includes(o.paymentStatus) && o.receipts.length === 0 ? o.total * 100 : 0;
}

export type InvoiceStatus = "PAID" | "PARTIAL" | "UNPAID" | "OVERDUE" | "VOID" | "REFUNDED";

/** Where an invoice stands: total, received, refunded and what is still owed (paise). */
export function invoiceState(o: LedgerOrder, today: string) {
  const isVoid = o.status === "CANCELLED";
  const total = o.total * 100;
  const received = gatewayPaid(o) + impliedCash(o) + o.receipts.reduce((n, r) => n + r.amount, 0);
  const refunded = o.paymentStatus === "REFUNDED" ? (o.refundAmount ?? 0) * 100 : 0;
  const balance = isVoid ? 0 : Math.max(0, total - received);
  // Money held that no longer belongs to an invoice: a paid order that was cancelled, or paid twice.
  const credit = isVoid ? received - refunded : Math.max(0, received - total);
  const status: InvoiceStatus = isVoid ? "VOID" : balance > 0 ? (o.dueDate < today ? "OVERDUE" : received > 0 ? "PARTIAL" : "UNPAID") : refunded > 0 ? "REFUNDED" : "PAID";
  return { total, received, refunded, balance, credit, status };
}

type Keys = (key: string) => string;
const dr = (accountId: string, amount: number): Line => ({ accountId, debit: amount, credit: 0 });
const cr = (accountId: string, amount: number): Line => ({ accountId, debit: 0, credit: amount });
/** Zero lines dropped; a negative amount moves to the other side. */
const tidy = (lines: Line[]) =>
  lines
    .map((l) => {
      const net = l.debit - l.credit;
      return { accountId: l.accountId, debit: Math.max(0, net), credit: Math.max(0, -net) };
    })
    .filter((l) => l.debit || l.credit);

export function orderEntries(o: LedgerOrder, key: Keys, gst: GstRule): Entry[] {
  const out: Entry[] = [];
  const base = { ref: invoiceRef(o), party: o.customerName, sourceId: o.id };
  const add = (kind: EntryKind, date: string, note: string, lines: Line[]) => {
    const t = tidy(lines);
    if (t.length) out.push({ ...base, kind, date, note, lines: t });
  };

  if (o.status !== "CANCELLED") {
    const total = o.total * 100;
    const delivery = Math.min(o.deliveryFee * 100, total);
    const goods = total - delivery;
    const discount = o.subtotal * 100 - goods;
    const tax = gstInside(total, o.date, gst);
    const deliveryTax = gstInside(delivery, o.date, gst);
    add("invoice", o.date, `Order ${base.ref}`, [
      dr(key("receivable"), total),
      dr(key("discounts"), discount),
      cr(key("sales"), o.subtotal * 100 - (tax - deliveryTax)),
      cr(key("delivery_income"), delivery - deliveryTax),
      cr(key("output_gst"), tax),
    ]);
  }

  const online = gatewayPaid(o);
  const cash = impliedCash(o);
  if (online) add("receipt", o.date, "Paid online", [dr(key("gateway"), online), cr(key("receivable"), online)]);
  if (cash) add("receipt", o.date, "Marked as paid", [dr(key("cash"), cash), cr(key("receivable"), cash)]);
  for (const r of o.receipts) add("receipt", r.date, [r.mode, r.reference].filter(Boolean).join(" · "), [dr(r.accountId, r.amount), cr(key("receivable"), r.amount)]);

  const refund = o.paymentStatus === "REFUNDED" ? (o.refundAmount ?? 0) * 100 : 0;
  if (refund) {
    const from = online ? key("gateway") : (o.receipts[0]?.accountId ?? key("cash"));
    const date = o.refundDate ?? o.date;
    if (o.status === "CANCELLED") {
      // The invoice is void: the money simply goes back.
      add("refund", date, "Refund of a cancelled order", [dr(key("receivable"), refund), cr(from, refund)]);
    } else {
      const tax = gstInside(refund, o.date, gst);
      add("refund", date, "Refund", [dr(key("refunds"), refund - tax), dr(key("output_gst"), tax), cr(from, refund)]);
    }
  }
  return out;
}

export type LedgerCharge = { id: string; date: string; amount: number; customerName: string; planName: string };
export function chargeEntry(c: LedgerCharge, key: Keys, gst: GstRule): Entry {
  const total = c.amount * 100;
  const tax = gstInside(total, c.date, gst);
  return {
    date: c.date,
    kind: "membership",
    ref: `SUB-${c.id.slice(-6).toUpperCase()}`,
    party: c.customerName,
    note: `${c.planName} membership`,
    sourceId: c.id,
    lines: tidy([dr(key("gateway"), total), cr(key("membership"), total - tax), cr(key("output_gst"), tax)]),
  };
}

export type LedgerExpense = { id: string; date: string; accountId: string; paidFromId: string; amount: number; taxAmount: number; taxClaimed: boolean; vendor: string; reference: string | null; notes: string | null };
export function expenseEntry(e: LedgerExpense, key: Keys): Entry {
  const claimed = e.taxClaimed ? e.taxAmount : 0;
  return {
    date: e.date,
    kind: "expense",
    ref: e.reference || `EXP-${e.id.slice(-6).toUpperCase()}`,
    party: e.vendor,
    note: e.notes ?? "",
    sourceId: e.id,
    lines: tidy([dr(e.accountId, e.amount - claimed), dr(key("input_gst"), claimed), cr(e.paidFromId, e.amount)]),
  };
}

export type LedgerBill = {
  id: string;
  billNo: string;
  date: string;
  dueDate: string;
  vendorId: string;
  vendor: string;
  total: number;
  taxAmount: number;
  taxClaimed: boolean;
  lines: { accountId: string; amount: number }[];
  payments: { id: string; date: string; amount: number; accountId: string; reference: string | null }[];
};

/** Splits an amount over the lines in proportion; the last line takes the rounding. */
export function spread(amount: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  let left = amount;
  return weights.map((w, i) => {
    const part = i === weights.length - 1 ? left : sum ? Math.round((amount * w) / sum) : 0;
    left -= part;
    return part;
  });
}

export function billEntries(b: LedgerBill, key: Keys): Entry[] {
  const base = { ref: b.billNo, party: b.vendor, sourceId: b.id };
  // Tax that can't be claimed is part of what the goods cost.
  const extra = b.taxClaimed ? b.lines.map(() => 0) : spread(b.taxAmount, b.lines.map((l) => l.amount));
  return [
    {
      ...base,
      date: b.date,
      kind: "bill",
      note: "",
      lines: tidy([...b.lines.map((l, i) => dr(l.accountId, l.amount + extra[i])), dr(key("input_gst"), b.taxClaimed ? b.taxAmount : 0), cr(key("payable"), b.total)]),
    },
    ...b.payments.map((p): Entry => ({ ...base, date: p.date, kind: "bill_payment", note: p.reference ?? "", lines: tidy([dr(key("payable"), p.amount), cr(p.accountId, p.amount)]) })),
  ];
}

export type BillStatus = "PAID" | "PARTIAL" | "OPEN" | "OVERDUE";
export function billState(b: Pick<LedgerBill, "total" | "dueDate" | "payments">, today: string) {
  const paid = b.payments.reduce((n, p) => n + p.amount, 0);
  const balance = b.total - paid;
  const status: BillStatus = balance <= 0 ? "PAID" : b.dueDate < today ? "OVERDUE" : paid > 0 ? "PARTIAL" : "OPEN";
  return { paid, balance, status };
}

// ---------- totals ----------

export type Totals = Map<string, { debit: number; credit: number }>;

/** Debits and credits per account between two days (inclusive; blank = no limit). */
export function totals(entries: Entry[], from: string | null, to: string | null): Totals {
  const m: Totals = new Map();
  for (const e of entries) {
    if ((from && e.date < from) || (to && e.date > to)) continue;
    for (const l of e.lines) {
      const cur = m.get(l.accountId) ?? { debit: 0, credit: 0 };
      cur.debit += l.debit;
      cur.credit += l.credit;
      m.set(l.accountId, cur);
    }
  }
  return m;
}

export const debitNatured = (t: AccountType) => t === "ASSET" || t === "COGS" || t === "EXPENSE";

/** An account's balance on its natural side: assets and costs as debits, the rest as credits. */
export function balanceOf(t: Totals, a: { id: string; type: AccountType }): number {
  const x = t.get(a.id);
  if (!x) return 0;
  return debitNatured(a.type) ? x.debit - x.credit : x.credit - x.debit;
}

export function sumType(t: Totals, accounts: AccountRow[], ...types: AccountType[]): number {
  return accounts.filter((a) => types.includes(a.type)).reduce((n, a) => n + balanceOf(t, a), 0);
}

export const netProfit = (t: Totals, accounts: AccountRow[]) => sumType(t, accounts, "INCOME") - sumType(t, accounts, "COGS", "EXPENSE");

/** First day of the Indian financial year (1 April) a day falls in. */
export function fiscalYearStart(day: string): string {
  const [y, m] = day.split("-").map(Number);
  return `${m >= 4 ? y : y - 1}-04-01`;
}

export const AGE_BUCKETS = ["Current", "1–15 Days", "16–30 Days", "31–45 Days", "Over 45 Days"] as const;
export function ageBucket(dueDate: string, today: string): number {
  const days = Math.round((Date.parse(today) - Date.parse(dueDate)) / 86_400_000);
  return days <= 0 ? 0 : days <= 15 ? 1 : days <= 30 ? 2 : days <= 45 ? 3 : 4;
}
