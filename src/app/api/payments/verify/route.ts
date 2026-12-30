import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { verifyPaymentSignature } from "@/lib/razorpay";
import { onlineAmountDue, settleOrderPayment } from "@/lib/payments";
import { audit, actorFrom } from "@/lib/audit";

export const runtime = "nodejs";

const id = z.string().trim().min(1).max(200);
const schema = z.object({ razorpay_order_id: id, razorpay_payment_id: id, razorpay_signature: id });

export async function POST(req: Request) {
  const s = await getSession();
  if (!s || s.role !== "customer") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Missing payment fields" }, { status: 400 });
  const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = parsed.data;

  const valid = verifyPaymentSignature({
    orderId: razorpay_order_id,
    paymentId: razorpay_payment_id,
    signature: razorpay_signature,
  });

  if (!valid) {
    // Signature mismatch — do NOT mark as paid.
    // Only an unpaid order can be marked failed — a bad or replayed callback
    // must never downgrade an order that was already paid.
    await prisma.order.updateMany({
      where: { razorpayOrderId: razorpay_order_id, customerId: s.sub, paymentStatus: "UNPAID" },
      data: { paymentStatus: "FAILED" },
    });
    await audit({ actor: actorFrom(s), action: "order.payment_failed", entityType: "order", summary: "Payment signature verification FAILED", metadata: { razorpay_order_id, razorpay_payment_id }, req });
    return NextResponse.json({ error: "Payment verification failed" }, { status: 400 });
  }

  const order = await prisma.order.findFirst({
    where: { razorpayOrderId: razorpay_order_id, customerId: s.sub },
  });
  if (!order) {
    return NextResponse.json({ error: "Order not found" }, { status: 404 });
  }

  // The signature proves Razorpay took the payment for this Razorpay order,
  // whose amount we fixed when creating it. A retried or doubled callback is
  // confirmed without touching the order again or messaging anyone twice.
  const r = await settleOrderPayment({
    orderId: order.id,
    gateway: "razorpay",
    paymentId: razorpay_payment_id,
    amount: onlineAmountDue(order),
    gatewayOrderId: razorpay_order_id,
    via: "checkout",
    actor: actorFrom(s),
    req,
  });
  if (!r.ok) return NextResponse.json({ error: "Payment verification failed" }, { status: 400 });
  return NextResponse.json({ ok: true, order: r.order, ...(r.already ? { alreadyVerified: true } : {}) });
}
