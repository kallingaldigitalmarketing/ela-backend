import "server-only";
import { Prisma } from "@prisma/client";
import { prisma, table } from "./db";
import { audit, type AuditActor } from "./audit";
import { istDateKey } from "./delivery";
import { lockDate } from "./accounting/guard";
import { gatewayAvailability, reconcilePayment } from "./payments";

export class OrderDeleteError extends Error {
  constructor(
    message: string,
    public httpStatus = 409,
  ) {
    super(message);
    this.name = "OrderDeleteError";
  }
}

/**
 * Deletes an order for good (admins only). The complete order is kept in the
 * audit trail, its coupon use is given back, and its dishes return to stock
 * when asked.
 *
 * Refused while a customer's online money is attached to it: once the order is
 * gone, nothing in the software could refund that payment any more.
 */
export async function deleteOrder(opts: { orderId: string; reason: string; restock: boolean; actor: AuditActor; req?: Request; /** The admin has dealt with the online payment at the gateway. */ paidHandled?: boolean }) {
  const seen = await prisma.order.findUnique({ where: { id: opts.orderId } });
  if (!seen) throw new OrderDeleteError("Order not found — it may already have been deleted.", 404);

  // An unpaid order may have been paid a moment ago without us hearing of it yet.
  const gw = gatewayAvailability();
  const checkable = (seen.cashfreeOrderId && gw.cashfree.configured) || (seen.razorpayOrderId && gw.razorpay.configured);
  if ((seen.paymentStatus === "UNPAID" || seen.paymentStatus === "FAILED") && checkable) {
    const check = await reconcilePayment(seen, opts.actor, "admin-check", opts.req).catch(() => null);
    if (!check) throw new OrderDeleteError("Couldn't check with the payment gateway whether this order was paid. Please try again in a minute.", 503);
    if (check.status === "PENDING") throw new OrderDeleteError("A payment for this order is still going through. Please try again in a few minutes.");
  }

  const lock = await lockDate();

  const { order, restocked } = await prisma.$transaction(async (tx) => {
    // Hold the row, so a payment arriving now waits and then finds no order.
    await tx.$queryRaw(Prisma.sql`SELECT "id" FROM ${table("Order")} WHERE "id" = ${opts.orderId} FOR UPDATE`);
    const order = await tx.order.findUnique({ where: { id: opts.orderId }, include: { items: true, receipts: true, tickets: { select: { ticketNo: true } } } });
    if (!order) throw new OrderDeleteError("Order not found — it may already have been deleted.", 404);

    const heldOnline = (order.cashfreePaymentId || order.razorpayPaymentId) && order.paymentStatus !== "REFUNDED";
    if (order.refundStatus === "REQUESTED" || order.refundStatus === "PENDING") throw new OrderDeleteError("A refund for this order is still going through. Delete it once the refund is complete.");
    if (heldOnline && !opts.paidHandled) throw new OrderDeleteError("The customer paid for this order online. Refund it first, then delete it.");
    if (lock && order.invoiceNo && istDateKey(order.placedAt ?? order.createdAt) <= lock) throw new OrderDeleteError("This order is in a locked accounting period. Change the lock date in Accounting → Settings first.");

    let restocked = false;
    // Only an order that got its invoice ever took dishes out of stock.
    if (opts.restock && order.invoiceNo) {
      for (const it of order.items) {
        if (!it.menuItemId) continue;
        const r = await tx.menuItem.updateMany({ where: { id: it.menuItemId, stock: { not: null } }, data: { stock: { increment: it.qty } } });
        restocked ||= r.count > 0;
      }
    }
    if (order.couponCode) await tx.coupon.updateMany({ where: { code: order.couponCode, usedCount: { gt: 0 } }, data: { usedCount: { decrement: 1 } } });
    await tx.waOrderDraft.updateMany({ where: { orderId: order.id }, data: { orderId: null, step: "BROWSING" } });
    await tx.order.delete({ where: { id: order.id } });
    return { order, restocked };
  });

  const ref = `#${order.id.slice(-6).toUpperCase()}`;
  await audit({
    actor: opts.actor,
    action: "order.deleted",
    entityType: "order",
    entityId: order.id,
    summary: `Deleted order ${ref}${order.invoiceNo ? ` (${order.invoiceNo})` : ""} — ${order.customerName}, ₹${order.total}${opts.reason ? `: ${opts.reason}` : ""}`,
    metadata: { reason: opts.reason || null, restocked, order: JSON.parse(JSON.stringify(order)) },
    req: opts.req,
  });
  return { ref, invoiceNo: order.invoiceNo, restocked };
}

/** Money that arrives for an order an admin has deleted must not vanish silently. */
export async function noteDeletedOrderPayment(orderId: string, p: { gateway: string; paymentId: string; amount: number }) {
  const deleted = await prisma.auditLog.findFirst({ where: { action: "order.deleted", entityId: orderId }, select: { id: true } });
  if (!deleted) return;
  const already = await prisma.auditLog.findFirst({ where: { action: "order.payment_after_delete", entityId: orderId, metadata: { path: ["paymentId"], equals: p.paymentId } }, select: { id: true } });
  if (already) return;
  await audit({
    actor: { type: "system", label: "payments" },
    action: "order.payment_after_delete",
    entityType: "order",
    entityId: orderId,
    summary: `₹${p.amount} arrived for deleted order #${orderId.slice(-6).toUpperCase()} — refund payment ${p.paymentId} from the ${p.gateway} dashboard`,
    metadata: p,
  });
}
