import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { audit, type AuditActor } from "./audit";
import { AccountingError, lockDate } from "./accounting/guard";
import { deleteOrder, OrderDeleteError } from "./order-delete";

/**
 * Clearing trial records before going live (Settings → Clear Records). The
 * menu, prices, website, settings, staff, coupons, AI training, WhatsApp
 * opt-outs and the audit log are never touched. Only what existed when the
 * admin looked is removed, so an order arriving meanwhile is safe.
 */
export const GROUPS = ["orders", "customers", "chats", "complaints", "campaigns", "accounting"] as const;
export type Group = (typeof GROUPS)[number];

const LIVE_SUB = { status: { in: ["ACTIVE", "PAUSED"] } } satisfies Prisma.SubscriptionWhereInput;
const paidOnline: Prisma.OrderWhereInput = { OR: [{ cashfreePaymentId: { not: null } }, { razorpayPaymentId: { not: null } }], paymentStatus: { not: "REFUNDED" } };

export async function recordCounts() {
  const [orders, paid, customers, members, chats, complaints, campaigns, expenses, bills, journals] = await Promise.all([
    prisma.order.count(),
    prisma.order.findMany({ where: paidOnline, orderBy: { createdAt: "desc" }, take: 50, select: { id: true, invoiceNo: true, customerName: true, total: true } }),
    prisma.customer.count(),
    prisma.customer.count({ where: { subscriptions: { some: LIVE_SUB } } }),
    prisma.waConversation.count(),
    prisma.ticket.count(),
    prisma.waCampaign.count(),
    prisma.expense.count(),
    prisma.bill.count(),
    prisma.journalEntry.count(),
  ]);
  return { asOf: new Date(), counts: { orders, customers, chats, complaints, campaigns, accounting: expenses + bills + journals }, paid, members };
}

/** Deletes the chosen groups. Orders go one by one with every usual check; `more` asks the caller to continue. */
export async function clearRecords(o: { groups: Group[]; asOf: Date; paidHandled: boolean; restock: boolean; actor: AuditActor; req: Request }) {
  const has = (g: Group) => o.groups.includes(g);
  const old = { createdAt: { lte: o.asOf } };
  const removed: Partial<Record<Group, number>> = {};
  const kept: string[] = [];
  if (has("accounting") && (await lockDate())) throw new AccountingError("The books are locked. Remove the lock date in Accounting → Settings first.", 409);

  if (has("orders")) {
    const stop = Date.now() + 20_000;
    const list = await prisma.order.findMany({ where: old, orderBy: { createdAt: "asc" }, select: { id: true, invoiceNo: true, customerName: true } });
    removed.orders = 0;
    for (const x of list) {
      if (Date.now() > stop) return { removed, kept: [], more: true };
      try {
        await deleteOrder({ orderId: x.id, reason: "Clear Records", restock: o.restock, actor: o.actor, req: o.req, paidHandled: o.paidHandled });
        removed.orders++;
      } catch (e) {
        if (!(e instanceof OrderDeleteError)) throw e;
        if (e.httpStatus !== 404) kept.push(`${x.invoiceNo ?? `#${x.id.slice(-6).toUpperCase()}`} (${x.customerName}): ${e.message}`);
      }
    }
  }
  if (has("complaints")) removed.complaints = (await prisma.ticket.deleteMany({ where: old })).count;
  if (has("chats")) removed.chats = (await prisma.waConversation.deleteMany({ where: { ...old, OR: [{ lastMessageAt: null }, { lastMessageAt: { lte: o.asOf } }] } })).count;
  if (has("campaigns")) {
    removed.campaigns = (await prisma.waCampaign.deleteMany({ where: { ...old, status: { notIn: ["SENDING"] } } })).count;
    if (await prisma.waCampaign.count({ where: { ...old, status: "SENDING" } })) kept.push("A bulk message that is still sending. Stop it first.");
  }
  if (has("customers")) {
    removed.customers = (await prisma.customer.deleteMany({ where: { ...old, orders: { none: {} }, subscriptions: { none: LIVE_SUB } } })).count;
    const left = await prisma.customer.findMany({ where: old, select: { name: true, phone: true, subscriptions: { where: LIVE_SUB, select: { id: true } } } });
    for (const c of left) kept.push(`${c.name || c.phone}: ${c.subscriptions.length ? "has a running membership. Cancel it first, so AutoPay stops too." : "still has orders."}`);
  }
  if (has("accounting")) {
    const [bills, expenses, journals] = await prisma.$transaction([prisma.bill.deleteMany({ where: old }), prisma.expense.deleteMany({ where: old }), prisma.journalEntry.deleteMany({ where: old })]);
    removed.accounting = bills.count + expenses.count + journals.count;
  }
  await audit({ actor: o.actor, action: "records.cleared", entityType: "storeSetting", summary: `Cleared records: ${Object.entries(removed).map(([k, n]) => `${n} ${k}`).join(", ")}`, metadata: { groups: o.groups, removed, kept, paidHandled: o.paidHandled }, req: o.req });
  return { removed, kept, more: false };
}
