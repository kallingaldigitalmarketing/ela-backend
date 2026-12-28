import { prisma } from "@/lib/db";
import { audit } from "@/lib/audit";
import { adminRoute, assertOpen, readBody, rs } from "@/lib/accounting/guard";
import { expenseData, expenseSchema } from "@/lib/accounting/purchases";
import { loadExpenses } from "@/lib/accounting/books";
import { toDbDate } from "@/lib/delivery";

export const runtime = "nodejs";

/** GET ?from&to&account&q */
export const GET = adminRoute(async ({ query }) => {
  const from = query.get("from");
  const to = query.get("to");
  const q = (query.get("q") || "").trim();
  const rows = await loadExpenses({
    ...(from || to ? { date: { ...(from ? { gte: toDbDate(from) } : {}), ...(to ? { lte: toDbDate(to) } : {}) } } : {}),
    ...(query.get("account") ? { accountId: query.get("account")! } : {}),
    ...(q ? { OR: [{ reference: { contains: q, mode: "insensitive" } }, { notes: { contains: q, mode: "insensitive" } }, { vendor: { name: { contains: q, mode: "insensitive" } } }] } : {}),
  });
  return { rows: rows.slice(0, 1000), count: rows.length, total: rows.reduce((n, r) => n + r.amount, 0) };
});

export const POST = adminRoute(async ({ req, actor }) => {
  const d = await readBody(req, expenseSchema);
  await assertOpen(d.date);
  const expense = await prisma.expense.create({ data: { ...(await expenseData(d)), createdBy: actor.label }, include: { account: true } });
  await audit({ actor, action: "accounting.expense_created", entityType: "expense", entityId: expense.id, summary: `Expense of ${rs(expense.amount)} — ${expense.account.name}`, req });
  return { expense };
}, 201);
