import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { addCycle } from "@/lib/membership";
import { razorpay } from "@/lib/razorpay";
import { isTest } from "@/lib/test-token";
import { audit, actorFrom } from "@/lib/audit";
import { addDays, istDateKey, toDbDate } from "@/lib/delivery";
import { activeGateway } from "@/lib/payments";
import { newCashfreeSubscriptionId, startCashfreeMembership, syncCashfreeMembership } from "@/lib/cashfree-memberships";
import { limit } from "@/lib/security";
import { Prisma, SubscriptionStatus } from "@prisma/client";

export const runtime = "nodejs";

// Razorpay requires a finite cycle count; ~10 years of billing.
const TOTAL_COUNT: Record<string, number> = { WEEKLY: 520, MONTHLY: 120, YEARLY: 10 };

// GET /api/subscriptions — customer: own. admin: all (with filters).
export async function GET(req: Request) {
  const s = await getSession();
  if (!s) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const status = searchParams.get("status") || "";

  if (s.role === "customer") {
    // A sign-up still waiting for Cashfree's approval: ask Cashfree before showing it.
    const waiting = await prisma.subscription.findMany({
      where: { customerId: s.sub, status: "CREATED", cashfreeSubscriptionId: { not: null }, createdAt: { gt: new Date(Date.now() - 3 * 86_400_000) } },
      select: { id: true },
      take: 3,
    });
    for (const w of waiting) await syncCashfreeMembership(w.id, actorFrom(s)).catch(() => null);
  }

  const where: Prisma.SubscriptionWhereInput = s.role === "customer" ? { customerId: s.sub } : {};
  if (s.role !== "customer" && status in SubscriptionStatus) where.status = status as SubscriptionStatus;

  const subscriptions = await prisma.subscription.findMany({
    where,
    include: {
      plan: { include: { mealItems: { include: { menuItem: { select: { id: true, name: true } } } } } },
      charges: { orderBy: { paidAt: "desc" } },
      deliveryLocation: { select: { id: true, name: true } },
      deliverySlot: { select: { id: true, label: true } },
      _count: { select: { orders: true } },
      ...(s.role === "customer" ? {} : { customer: { select: { id: true, name: true, phone: true } } }),
    },
    orderBy: { createdAt: "desc" },
    take: 300,
  });

  return NextResponse.json({ subscriptions });
}

const createSchema = z.object({
  planId: z.string().trim().min(1),
  // Meal plans need standing delivery preferences for the auto-generated orders.
  deliveryLocationId: z.string().trim().min(1).optional(),
  deliverySlotId: z.string().trim().min(1).optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

// POST /api/subscriptions — customer starts a membership with AutoPay, on the
// gateway chosen in Settings → Payments (Cashfree Subscriptions or Razorpay).
export async function POST(req: Request) {
  const s = await getSession();
  if (!s || s.role !== "customer") return NextResponse.json({ error: "Please log in to subscribe." }, { status: 401 });

  const parsed = createSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });

  const plan = await prisma.subscriptionPlan.findFirst({ where: { id: parsed.data.planId, active: true } });
  if (!plan) return NextResponse.json({ error: "That plan is not available." }, { status: 404 });
  const isMeal = plan.kind === "MEAL";
  if (isMeal) {
    const { deliveryLocationId, deliverySlotId, startDate } = parsed.data;
    if (!deliveryLocationId) {
      return NextResponse.json({ error: "Please choose where your meals should be delivered." }, { status: 400 });
    }
    const location = await prisma.deliveryLocation.findFirst({ where: { id: deliveryLocationId, active: true } });
    if (!location) return NextResponse.json({ error: "We don't deliver to that area any more. Please pick another." }, { status: 400 });
    if (deliverySlotId) {
      const slot = await prisma.deliverySlot.findFirst({ where: { id: deliverySlotId, active: true } });
      if (!slot) return NextResponse.json({ error: "That delivery time is no longer offered. Please pick another." }, { status: 400 });
    }
    if (startDate) {
      const today = istDateKey();
      if (startDate < today || startDate > addDays(today, 60)) {
        return NextResponse.json({ error: "Please choose a start date within the next two months." }, { status: 400 });
      }
    }
  }
  // One active membership at a time.
  const existing = await prisma.subscription.findFirst({ where: { customerId: s.sub, status: "ACTIVE" } });
  if (existing) return NextResponse.json({ error: "You already have an active membership." }, { status: 409 });

  const customer = await prisma.customer.findUnique({ where: { id: s.sub } });
  if (!customer) return NextResponse.json({ error: "Customer not found" }, { status: 404 });

  const blocked = await limit({ name: "subscribe", id: s.sub, max: 10, seconds: 3600 });
  if (blocked) return blocked;

  const gateway = await activeGateway();
  if (!gateway) return NextResponse.json({ error: "Online payment isn't available right now. Please try again later." }, { status: 503 });

  // Service window: starts today (or the chosen date) and runs for the plan's
  // configured duration, if any. Delivery preferences only mean something for meal plans.
  const startKey = parsed.data.startDate || istDateKey();
  const endKey = plan.durationDays ? addDays(startKey, plan.durationDays - 1) : null;
  const mealFields = {
    deliveryLocationId: isMeal ? (parsed.data.deliveryLocationId ?? null) : null,
    deliverySlotId: isMeal ? (parsed.data.deliverySlotId ?? null) : null,
    startDate: isMeal ? toDbDate(startKey) : null,
    endDate: isMeal && endKey ? toDbDate(endKey) : null,
  };

  // Test Mode: active at once, with no AutoPay set up anywhere.
  if (isTest()) {
    const now = new Date();
    const subscription = await prisma.subscription.create({
      data: { customerId: customer.id, planId: plan.id, status: "ACTIVE", startedAt: now, currentEnd: addCycle(now, plan.interval, plan.intervalCount), ...mealFields, charges: { create: { amount: plan.price } } },
    });
    await audit({ actor: actorFrom(s), action: "subscription.activated", entityType: "subscription", entityId: subscription.id, summary: `Test membership "${plan.name}" activated`, req });
    return NextResponse.json({ subscription, gateway: "test" });
  }

  if (gateway === "cashfree") {
    const subscription = await prisma.subscription.create({
      data: { customerId: customer.id, planId: plan.id, status: "CREATED", cashfreeSubscriptionId: newCashfreeSubscriptionId(), ...mealFields },
    });
    try {
      // Cashfree sends the customer back here after approving; that re-reads the subscription from Cashfree.
      const returnUrl = `${new URL(req.url).origin}/api/subscriptions/cashfree/return?s=${subscription.id}`;
      const session = await startCashfreeMembership(
        { customerId: customer.id, cashfreeSubscriptionId: subscription.cashfreeSubscriptionId! },
        plan,
        customer,
        returnUrl,
      );
      await audit({
        actor: actorFrom(s),
        action: "subscription.created",
        entityType: "subscription",
        entityId: subscription.id,
        summary: `Started checkout for "${plan.name}" membership (Cashfree AutoPay)`,
        metadata: { planId: plan.id, cashfreeSubscriptionId: subscription.cashfreeSubscriptionId },
        req,
      });
      return NextResponse.json({ subscription, gateway: "cashfree", cashfree: session });
    } catch (e) {
      await prisma.subscription.delete({ where: { id: subscription.id } }).catch(() => {});
      const msg = String((e as Error)?.message || e).slice(0, 500);
      // eslint-disable-next-line no-console
      console.error("[Cashfree] membership start failed:", msg);
      await audit({
        actor: actorFrom(s),
        action: "payment.start_failed",
        entityType: "subscription",
        entityId: subscription.id,
        summary: `Couldn't start Cashfree AutoPay for "${plan.name}": ${msg.slice(0, 200)}`,
        metadata: { gateway: "cashfree", reason: msg, status: (e as { status?: number })?.status ?? null, code: (e as { code?: string })?.code ?? null },
        req,
      });
      return NextResponse.json({ error: "Could not start the membership. Please try again." }, { status: 502 });
    }
  }

  if (!plan.razorpayPlanId) {
    return NextResponse.json(
      { error: "This plan isn't ready for online billing yet. Please contact us." },
      { status: 503 },
    );
  }

  try {
    const rp = await razorpay().subscriptions.create({
      plan_id: plan.razorpayPlanId,
      total_count: TOTAL_COUNT[plan.interval] ?? 120,
      quantity: 1,
      customer_notify: 1,
      notes: { customerId: customer.id, phone: customer.phone, planId: plan.id },
    });

    const subscription = await prisma.subscription.create({
      data: { customerId: customer.id, planId: plan.id, status: "CREATED", razorpaySubscriptionId: rp.id, ...mealFields },
    });

    await audit({
      actor: actorFrom(s),
      action: "subscription.created",
      entityType: "subscription",
      entityId: subscription.id,
      summary: `Started checkout for "${plan.name}" membership`,
      metadata: { planId: plan.id, razorpaySubscriptionId: rp.id },
      req,
    });

    return NextResponse.json({
      subscription,
      razorpay: {
        subscriptionId: rp.id,
        keyId: process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID,
        planName: plan.name,
        amount: plan.price * 100,
      },
    });
  } catch (e) {
    const msg = String((e as { error?: { description?: string } })?.error?.description || e);
    // eslint-disable-next-line no-console
    console.error("[Razorpay] subscription create failed:", msg);
    return NextResponse.json({ error: "Could not start the membership. Please try again." }, { status: 502 });
  }
}
