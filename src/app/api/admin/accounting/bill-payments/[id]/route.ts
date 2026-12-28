import { prisma } from "@/lib/db";
import { audit } from "@/lib/audit";
import { adminRoute, assertOpen, rs } from "@/lib/accounting/guard";
import { dateKeyFromDb } from "@/lib/delivery";

export const runtime = "nodejs";

export const DELETE = adminRoute<{ id: string }>(async ({ req, params, actor }) => {
  const p = await prisma.billPayment.findUniqueOrThrow({ where: { id: params.id }, include: { bill: { include: { vendor: true } } } });
  await assertOpen(dateKeyFromDb(p.date));
  await prisma.billPayment.delete({ where: { id: p.id } });
  await audit({ actor, action: "accounting.bill_payment_deleted", entityType: "bill", entityId: p.billId, summary: `Removed a payment of ${rs(p.amount)} from bill ${p.bill.billNo} (${p.bill.vendor.name})`, req });
  return { ok: true };
});
