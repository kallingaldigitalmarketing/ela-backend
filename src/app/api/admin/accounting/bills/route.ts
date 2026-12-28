import { prisma } from "@/lib/db";
import { audit } from "@/lib/audit";
import { adminRoute, assertOpen, readBody, rs } from "@/lib/accounting/guard";
import { billData, billSchema } from "@/lib/accounting/purchases";
import { loadAccounts, loadBills } from "@/lib/accounting/books";
import { billState } from "@/lib/accounting/ledger";
import { istDateKey } from "@/lib/delivery";

export const runtime = "nodejs";

/** GET ?status&q&vendor */
export const GET = adminRoute(async ({ query }) => {
  const q = (query.get("q") || "").trim();
  const status = query.get("status") || "";
  const today = istDateKey();
  const [bills, accounts] = await Promise.all([
    loadBills({ ...(query.get("vendor") ? { vendorId: query.get("vendor")! } : {}), ...(q ? { OR: [{ billNo: { contains: q, mode: "insensitive" } }, { vendor: { name: { contains: q, mode: "insensitive" } } }] } : {}) }),
    loadAccounts(),
  ]);
  const names = new Map(accounts.map((a) => [a.id, a.name]));
  const all = bills.map((b) => ({ ...b, ...billState(b, today), payments: b.payments.map((p) => ({ ...p, account: names.get(p.accountId) })), lines: b.lines.map((l) => ({ ...l, account: names.get(l.accountId) })) }));
  const rows = all.filter((b) => !status || (status === "OPEN" ? b.balance > 0 : b.status === status));
  return {
    rows: rows.slice(0, 1000),
    count: rows.length,
    summary: { total: all.reduce((n, b) => n + b.total, 0), payable: all.reduce((n, b) => n + b.balance, 0), overdue: all.reduce((n, b) => n + (b.status === "OVERDUE" ? b.balance : 0), 0) },
  };
});

export const POST = adminRoute(async ({ req, actor }) => {
  const d = await readBody(req, billSchema);
  await assertOpen(d.date);
  const { bill: data, lines } = await billData(d);
  const bill = await prisma.bill.create({ data: { ...data, createdBy: actor.label, lines: { create: lines } }, include: { vendor: true } });
  await audit({ actor, action: "accounting.bill_created", entityType: "bill", entityId: bill.id, summary: `Bill ${bill.billNo} from ${bill.vendor.name} for ${rs(bill.total)}`, req });
  return { bill };
}, 201);
