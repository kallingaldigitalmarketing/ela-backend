import { prisma } from "@/lib/db";
import { audit } from "@/lib/audit";
import { AccountingError, adminRoute, assertOpen, readBody, rs } from "@/lib/accounting/guard";
import { billData, billSchema } from "@/lib/accounting/purchases";
import { dateKeyFromDb } from "@/lib/delivery";

export const runtime = "nodejs";

export const PATCH = adminRoute<{ id: string }>(async ({ req, params, actor }) => {
  const d = await readBody(req, billSchema);
  const before = await prisma.bill.findUniqueOrThrow({ where: { id: params.id }, include: { payments: true, lines: true } });
  await assertOpen(d.date, dateKeyFromDb(before.date));
  const { bill: data, lines } = await billData(d, params.id);
  const paid = before.payments.reduce((n, p) => n + p.amount, 0);
  if (data.total < paid) throw new AccountingError(`${rs(paid)} has already been paid on this bill, so it can't be less than that.`, 409);
  const bill = await prisma.bill.update({ where: { id: params.id }, data: { ...data, lines: { deleteMany: {}, create: lines } }, include: { vendor: true } });
  await audit({ actor, action: "accounting.bill_updated", entityType: "bill", entityId: bill.id, summary: `Bill ${bill.billNo} from ${bill.vendor.name} changed: ${rs(before.total)} → ${rs(bill.total)}`, metadata: { before }, req });
  return { bill };
});

export const DELETE = adminRoute<{ id: string }>(async ({ req, params, actor }) => {
  const b = await prisma.bill.findUniqueOrThrow({ where: { id: params.id }, include: { vendor: true, lines: true, payments: true } });
  if (b.payments.length) throw new AccountingError("This bill has payments. Delete the payments first.", 409);
  await assertOpen(dateKeyFromDb(b.date));
  await prisma.bill.delete({ where: { id: b.id } });
  await audit({ actor, action: "accounting.bill_deleted", entityType: "bill", entityId: b.id, summary: `Deleted bill ${b.billNo} from ${b.vendor.name} (${rs(b.total)})`, metadata: { bill: b }, req });
  return { ok: true };
});
