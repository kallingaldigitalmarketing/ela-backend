import { prisma } from "@/lib/db";
import { audit } from "@/lib/audit";
import { adminRoute, assertOpen, readBody, rs } from "@/lib/accounting/guard";
import { expenseData, expenseSchema } from "@/lib/accounting/purchases";
import { dateKeyFromDb } from "@/lib/delivery";

export const runtime = "nodejs";

export const PATCH = adminRoute<{ id: string }>(async ({ req, params, actor }) => {
  const d = await readBody(req, expenseSchema);
  const before = await prisma.expense.findUniqueOrThrow({ where: { id: params.id } });
  await assertOpen(d.date, dateKeyFromDb(before.date));
  const expense = await prisma.expense.update({ where: { id: params.id }, data: await expenseData(d), include: { account: true } });
  await audit({ actor, action: "accounting.expense_updated", entityType: "expense", entityId: expense.id, summary: `Expense changed: ${rs(before.amount)} → ${rs(expense.amount)} — ${expense.account.name}`, metadata: { before }, req });
  return { expense };
});

export const DELETE = adminRoute<{ id: string }>(async ({ req, params, actor }) => {
  const e = await prisma.expense.findUniqueOrThrow({ where: { id: params.id }, include: { account: true } });
  await assertOpen(dateKeyFromDb(e.date));
  await prisma.expense.delete({ where: { id: e.id } });
  await audit({ actor, action: "accounting.expense_deleted", entityType: "expense", entityId: e.id, summary: `Deleted expense of ${rs(e.amount)} — ${e.account.name}`, metadata: { expense: e }, req });
  return { ok: true };
});
