import { adminRoute } from "@/lib/accounting/guard";
import { loadCharges, loadInvoices } from "@/lib/accounting/books";
import { invoiceRef, invoiceState } from "@/lib/accounting/ledger";
import { istDateKey, toDbDate, addDays } from "@/lib/delivery";
import { normalizePhone } from "@/lib/utils";
import type { Prisma } from "@prisma/client";

export const runtime = "nodejs";

const PAGE = 50;

/** GET ?status&q&from&to&method&customer&page — invoices with what is received and owed. */
export const GET = adminRoute(async ({ query }) => {
  const q = (query.get("q") || "").trim();
  const from = query.get("from");
  const to = query.get("to");
  const status = query.get("status") || "";
  const method = query.get("method") || "";
  const customer = query.get("customer") || "";
  const today = istDateKey();

  const and: Prisma.OrderWhereInput[] = [];
  if (method === "online") and.push({ paymentMethod: { in: ["razorpay", "cashfree"] } });
  else if (method) and.push({ paymentMethod: method });
  if (q) {
    const digits = q.replace(/\D/g, "");
    and.push({
      OR: [
        { invoiceNo: { contains: q, mode: "insensitive" } },
        { customerName: { contains: q, mode: "insensitive" } },
        { id: { endsWith: q.replace(/^#/, "").toLowerCase() } },
        ...(digits.length >= 4 ? [{ customerPhone: { contains: digits } }] : []),
      ],
    });
  }
  // A generous window in the query; the exact India-time day is checked below.
  if (from) and.push({ createdAt: { gte: toDbDate(addDays(from, -31)) } });

  const all = (await loadInvoices({ AND: and }))
    .filter((o) => (!from || o.date >= from) && (!to || o.date <= to) && (!customer || (normalizePhone(o.customerPhone) ?? o.customerPhone) === customer))
    .map((o) => ({ o, s: invoiceState(o, today) }));

  const open = (s: string) => s === "UNPAID" || s === "PARTIAL" || s === "OVERDUE";
  const matching = all.filter(({ o, s }) => !status || (status === "OPEN" ? open(s.status) : status === "COLLECT" ? s.balance > 0 && o.status === "DELIVERED" : s.status === status));
  const page = Math.max(1, Number(query.get("page")) || 1);
  const showAll = query.get("all") === "1";
  const rows = matching.slice(showAll ? 0 : (page - 1) * PAGE, showAll ? undefined : page * PAGE);

  return {
    rows: rows.map(({ o, s }) => ({ id: o.id, ref: invoiceRef(o), date: o.date, dueDate: o.dueDate, customerName: o.customerName, customerPhone: o.customerPhone, method: o.paymentMethod, orderStatus: o.status, source: o.source, ...s })),
    count: matching.length,
    pages: Math.max(1, Math.ceil(matching.length / PAGE)),
    page,
    summary: {
      invoiced: all.reduce((n, { s }) => n + (s.status === "VOID" ? 0 : s.total), 0),
      received: all.reduce((n, { s }) => n + s.received - s.refunded, 0),
      outstanding: all.reduce((n, { s }) => n + s.balance, 0),
      overdue: all.reduce((n, { s }) => n + (s.status === "OVERDUE" ? s.balance : 0), 0),
      // Delivered but the cash hasn't been recorded yet.
      toCollect: all.filter(({ o, s }) => s.balance > 0 && o.status === "DELIVERED").length,
    },
    memberships: query.get("memberships") === "1" ? await loadCharges() : undefined,
  };
});
