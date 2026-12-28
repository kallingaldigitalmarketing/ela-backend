import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db";
import { dateKeyFromDb, istDateKey } from "../delivery";
import {
  billEntries,
  chargeEntry,
  expenseEntry,
  orderEntries,
  type AccountRow,
  type Entry,
  type GstRule,
  type LedgerBill,
  type LedgerCharge,
  type LedgerExpense,
  type LedgerOrder,
} from "./ledger";

/** Loads what happened from the database and turns it into the books. */

/** Orders that count as a sale: everything invoiced, plus orders staff confirmed by hand. */
export const BOOKED_ORDERS: Prisma.OrderWhereInput = {
  source: { not: "subscription" }, // prepaid: the income is on the membership charge
  OR: [{ invoiceNo: { not: null } }, { status: { in: ["PLACED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"] } }],
};

export const orderSelect = {
  id: true,
  invoiceNo: true,
  customerId: true,
  customerName: true,
  customerPhone: true,
  source: true,
  status: true,
  paymentMethod: true,
  paymentStatus: true,
  subtotal: true,
  deliveryFee: true,
  total: true,
  codConfirmPaid: true,
  codBalanceDue: true,
  razorpayPaymentId: true,
  cashfreePaymentId: true,
  refundAmount: true,
  refundedAt: true,
  deliveryDate: true,
  placedAt: true,
  createdAt: true,
  receipts: { orderBy: [{ date: "asc" as const }, { createdAt: "asc" as const }] },
} satisfies Prisma.OrderSelect;

export type BookedOrder = Prisma.OrderGetPayload<{ select: typeof orderSelect }>;
export type InvoiceDoc = LedgerOrder & { customerId: string | null; customerPhone: string; source: string };

export function toLedgerOrder(o: BookedOrder): InvoiceDoc {
  const date = istDateKey(o.placedAt ?? o.createdAt);
  const due = o.deliveryDate ? dateKeyFromDb(o.deliveryDate) : date;
  return {
    ...o,
    date,
    dueDate: due < date ? date : due,
    hasGatewayPayment: !!(o.razorpayPaymentId || o.cashfreePaymentId),
    refundDate: o.refundedAt ? istDateKey(o.refundedAt) : null,
    receipts: o.receipts.map((r) => ({ id: r.id, date: dateKeyFromDb(r.date), amount: r.amount, accountId: r.accountId, mode: r.mode, reference: r.reference })),
  };
}

export type Settings = { gst: GstRule; gstin: string | null; legalName: string | null; claimInputTax: boolean; lockDate: string | null };

export async function loadSettings(): Promise<Settings> {
  const s = await prisma.accountingSetting.findUnique({ where: { id: 1 } });
  return {
    gst: { registered: s?.gstRegistered ?? false, rate: s?.gstRate ?? 5, from: s?.gstFrom ? dateKeyFromDb(s.gstFrom) : null },
    gstin: s?.gstin ?? null,
    legalName: s?.legalName ?? null,
    claimInputTax: s?.claimInputTax ?? false,
    lockDate: s?.lockDate ? dateKeyFromDb(s.lockDate) : null,
  };
}

export async function loadAccounts(): Promise<AccountRow[]> {
  return prisma.account.findMany({ orderBy: { code: "asc" }, select: { id: true, key: true, code: true, name: true, type: true, isMoney: true, active: true, description: true } });
}

export function keyLookup(accounts: AccountRow[]) {
  const byKey = new Map(accounts.filter((a) => a.key).map((a) => [a.key!, a.id]));
  return (key: string) => {
    const id = byKey.get(key);
    if (!id) throw new Error(`The chart of accounts is missing its "${key}" account.`);
    return id;
  };
}

export async function loadInvoices(where: Prisma.OrderWhereInput = {}): Promise<InvoiceDoc[]> {
  const rows = await prisma.order.findMany({ where: { AND: [BOOKED_ORDERS, where] }, select: orderSelect });
  return rows.map(toLedgerOrder).sort((a, b) => (a.date === b.date ? (b.invoiceNo ?? b.id).localeCompare(a.invoiceNo ?? a.id) : b.date.localeCompare(a.date)));
}

export async function loadCharges(): Promise<(LedgerCharge & { phone: string; customerId: string })[]> {
  const rows = await prisma.subscriptionCharge.findMany({ include: { subscription: { select: { customer: { select: { id: true, name: true, phone: true } }, plan: { select: { name: true } } } } } });
  return rows.map((c) => ({
    id: c.id,
    date: istDateKey(c.paidAt),
    amount: c.amount,
    customerName: c.subscription.customer.name ?? "Member",
    phone: c.subscription.customer.phone,
    customerId: c.subscription.customer.id,
    planName: c.subscription.plan.name,
  }));
}

export async function loadExpenses(where: Prisma.ExpenseWhereInput = {}): Promise<(LedgerExpense & { vendorId: string | null; receiptUrl: string | null })[]> {
  const rows = await prisma.expense.findMany({ where, include: { vendor: { select: { name: true } } }, orderBy: [{ date: "desc" }, { createdAt: "desc" }] });
  return rows.map((e) => ({ ...e, date: dateKeyFromDb(e.date), vendor: e.vendor?.name ?? "" }));
}

export type BillDoc = LedgerBill & { notes: string | null; receiptUrl: string | null; lines: { id: string; accountId: string; amount: number; description: string }[] };
export async function loadBills(where: Prisma.BillWhereInput = {}): Promise<BillDoc[]> {
  const rows = await prisma.bill.findMany({
    where,
    include: { vendor: { select: { name: true } }, lines: true, payments: { orderBy: { date: "asc" } } },
    orderBy: [{ date: "desc" }, { createdAt: "desc" }],
  });
  return rows.map((b) => ({ ...b, vendor: b.vendor.name, date: dateKeyFromDb(b.date), dueDate: dateKeyFromDb(b.dueDate), payments: b.payments.map((p) => ({ ...p, date: dateKeyFromDb(p.date) })) }));
}

export type Books = { accounts: AccountRow[]; settings: Settings; entries: Entry[]; invoices: InvoiceDoc[]; bills: BillDoc[]; expenses: Awaited<ReturnType<typeof loadExpenses>>; charges: Awaited<ReturnType<typeof loadCharges>>; today: string };

/** Everything, oldest entry first. */
export async function loadBooks(): Promise<Books> {
  const [accounts, settings, invoices, charges, expenses, bills, journals] = await Promise.all([
    loadAccounts(),
    loadSettings(),
    loadInvoices(),
    loadCharges(),
    loadExpenses(),
    loadBills(),
    prisma.journalEntry.findMany({ include: { lines: true } }),
  ]);
  const key = keyLookup(accounts);
  const entries: Entry[] = [
    ...invoices.flatMap((o) => orderEntries(o, key, settings.gst)),
    ...charges.map((c) => chargeEntry(c, key, settings.gst)),
    ...expenses.map((e) => expenseEntry(e, key)),
    ...bills.flatMap((b) => billEntries(b, key)),
    ...journals.map((j): Entry => ({
      date: dateKeyFromDb(j.date),
      kind: j.kind === "TRANSFER" ? "transfer" : "journal",
      ref: j.number,
      party: "",
      note: j.notes,
      sourceId: j.id,
      lines: j.lines.map((l) => ({ accountId: l.accountId, debit: l.debit, credit: l.credit })),
    })),
  ].sort((a, b) => a.date.localeCompare(b.date));
  return { accounts, settings, entries, invoices, bills, expenses, charges, today: istDateKey() };
}
