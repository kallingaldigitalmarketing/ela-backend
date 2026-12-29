import { z } from "zod";
import { prisma, table } from "@/lib/db";
import { audit } from "@/lib/audit";
import { AccountingError, adminRoute, assertAccount, assertNotFuture, assertOpen, day, money, readBody, rs, text } from "@/lib/accounting/guard";
import { loadBooks, orderSelect, toLedgerOrder } from "@/lib/accounting/books";
import { gatewayPaid, impliedCash, invoiceRef, invoiceState } from "@/lib/accounting/ledger";
import { istDateKey, toDbDate } from "@/lib/delivery";

export const runtime = "nodejs";

const schema = z.object({
  orderIds: z.array(z.string().min(1)).min(1, "Choose at least one invoice.").max(500, "Up to 500 invoices at a time."),
  /** Only for a single invoice; otherwise each one is paid in full. */
  amount: money.optional(),
  /** Blank = each invoice's own due (delivery) date. */
  date: day.nullish(),
  accountId: z.string().min(1, "Choose where the money went."),
  mode: z.enum(["Cash", "UPI", "Bank Transfer", "Card", "Cheque"]).default("Cash"),
  reference: text(80),
});

/** GET ?from&to — every payment received: by hand, online, and memberships. */
export const GET = adminRoute(async ({ query }) => {
  const from = query.get("from");
  const to = query.get("to");
  const b = await loadBooks();
  const names = new Map(b.accounts.map((a) => [a.id, a.name]));
  const gateway = b.accounts.find((a) => a.key === "gateway")?.name ?? "";
  const cash = b.accounts.find((a) => a.key === "cash")?.name ?? "";
  const rows = [
    ...b.invoices.flatMap((o) => {
      const base = { orderId: o.id as string | null, ref: invoiceRef(o), customer: o.customerName };
      const online = gatewayPaid(o);
      const implied = impliedCash(o);
      return [
        ...(online ? [{ ...base, id: `online-${o.id}`, receiptId: null as string | null, date: o.date, amount: online, mode: "Online", account: gateway, reference: "" }] : []),
        ...(implied ? [{ ...base, id: `cash-${o.id}`, receiptId: null, date: o.date, amount: implied, mode: "Cash", account: cash, reference: "Marked as paid" }] : []),
        ...o.receipts.map((r) => ({ ...base, id: r.id, receiptId: r.id as string | null, date: r.date, amount: r.amount, mode: r.mode, account: names.get(r.accountId) ?? "", reference: r.reference ?? "" })),
        ...(o.paymentStatus === "REFUNDED" && o.refundAmount ? [{ ...base, id: `refund-${o.id}`, receiptId: null, date: o.refundDate ?? o.date, amount: -o.refundAmount * 100, mode: "Refund", account: online ? gateway : cash, reference: "" }] : []),
      ];
    }),
    ...b.charges.map((c) => ({ id: c.id, receiptId: null, orderId: null, ref: `SUB-${c.id.slice(-6).toUpperCase()}`, customer: c.customerName, date: c.date, amount: c.amount * 100, mode: "Online", account: gateway, reference: c.planName })),
  ]
    .filter((r) => (!from || r.date >= from) && (!to || r.date <= to))
    .sort((x, y) => y.date.localeCompare(x.date));
  return { rows: rows.slice(0, 1000), count: rows.length, total: rows.reduce((n, r) => n + r.amount, 0) };
});

/** POST — records money received by hand for one invoice, or for many paid in full. */
export const POST = adminRoute(async ({ req, actor }) => {
  const d = await readBody(req, schema);
  const ids = [...new Set(d.orderIds)];
  if (d.amount !== undefined && ids.length > 1) throw new AccountingError("An amount can only be given for one invoice at a time.");
  const account = await assertAccount(d.accountId, "money");
  if (d.date) assertNotFuture(d.date);
  const today = istDateKey();

  const done = await prisma.$transaction(
    async (tx) => {
      // Locked in a fixed order, so the same cash can't be recorded twice by two clicks.
      await tx.$queryRaw`SELECT "id" FROM ${table("Order")} WHERE "id" = ANY(${ids}) ORDER BY "id" FOR UPDATE`;
      const orders = (await tx.order.findMany({ where: { id: { in: ids } }, select: orderSelect })).map(toLedgerOrder);
      if (orders.length !== ids.length) throw new AccountingError("One of these invoices no longer exists. Refresh and try again.", 404);
      const out: { ref: string; amount: number }[] = [];
      const dates: string[] = [];
      for (const o of orders) {
        const s = invoiceState(o, today);
        const ref = invoiceRef(o);
        if (o.status === "PENDING" && !o.invoiceNo) throw new AccountingError(`${ref} is still waiting for its online payment.`, 409);
        if (s.balance <= 0) throw new AccountingError(`Nothing is owed on ${ref} any more.`, 409);
        const amount = d.amount ?? s.balance;
        if (amount > s.balance) throw new AccountingError(`Only ${rs(s.balance)} is owed on ${ref}.`);
        const date = d.date ?? (o.dueDate > today ? today : o.dueDate);
        if (date < o.date) throw new AccountingError(`${ref} is dated ${o.date}, so it can't have been paid before that.`);
        dates.push(date);
        await tx.orderPayment.create({ data: { orderId: o.id, date: toDbDate(date), amount, accountId: d.accountId, mode: d.mode, reference: d.reference, createdBy: actor.label } });
        if (amount === s.balance) await tx.order.update({ where: { id: o.id }, data: { paymentStatus: "PAID" } });
        out.push({ ref, amount });
      }
      await assertOpen(...dates);
      return out;
    },
    { timeout: 30_000 },
  );

  const total = done.reduce((n, x) => n + x.amount, 0);
  await audit({
    actor,
    action: "accounting.payment_received",
    entityType: "order",
    entityId: ids.length === 1 ? ids[0] : undefined,
    summary: `${rs(total)} received into ${account.name} for ${done.length === 1 ? done[0].ref : `${done.length} invoices`}`,
    metadata: { mode: d.mode, reference: d.reference, payments: done },
    req,
  });
  return { recorded: done.length, total };
}, 201);
