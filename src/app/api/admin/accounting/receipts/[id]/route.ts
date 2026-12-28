import { prisma } from "@/lib/db";
import { audit } from "@/lib/audit";
import { AccountingError, adminRoute, assertOpen, rs } from "@/lib/accounting/guard";
import { dateKeyFromDb } from "@/lib/delivery";

export const runtime = "nodejs";

/** DELETE — takes back a payment recorded by mistake; the invoice is owed again. */
export const DELETE = adminRoute<{ id: string }>(async ({ req, params, actor }) => {
  const r = await prisma.orderPayment.findUnique({ where: { id: params.id }, include: { order: true } });
  if (!r) throw new AccountingError("Payment not found — it may already have been deleted.", 404);
  if (r.order.paymentStatus === "REFUNDED") throw new AccountingError("This invoice has been refunded, so its payment can't be removed.", 409);
  await assertOpen(dateKeyFromDb(r.date));
  await prisma.$transaction([
    prisma.orderPayment.delete({ where: { id: r.id } }),
    prisma.order.updateMany({ where: { id: r.orderId, paymentStatus: "PAID" }, data: { paymentStatus: r.order.codConfirmPaid > 0 ? "PARTIAL" : "UNPAID" } }),
  ]);
  await audit({ actor, action: "accounting.payment_deleted", entityType: "order", entityId: r.orderId, summary: `Removed a payment of ${rs(r.amount)} from ${r.order.invoiceNo ?? `#${r.orderId.slice(-6).toUpperCase()}`}`, metadata: { payment: { date: dateKeyFromDb(r.date), amount: r.amount, mode: r.mode, reference: r.reference } }, req });
  return { ok: true };
});
