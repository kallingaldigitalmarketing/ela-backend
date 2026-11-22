import "server-only";
import crypto from "node:crypto";
import type { PlanInterval, SubscriptionPlan, SubscriptionStatus } from "@prisma/client";
import { prisma } from "./db";
import { addCycle } from "./membership";
import { audit, type AuditActor } from "./audit";
import { notifyTicket } from "./notify";
import { CashfreeError, cashfreeApi, cashfreeMode, cashfreePhone } from "./cashfree";

/**
 * Memberships on Cashfree Subscriptions (AutoPay).
 *
 * Sign-up: the customer approves a UPI AutoPay or card mandate on Cashfree, and
 * that approval also takes the first period's price — so benefits start at
 * once. Cashfree then debits every period by itself (the plan is PERIODIC).
 *
 * Our record is never updated from what a browser or webhook *says*: every
 * change re-reads the subscription and its payments from Cashfree
 * (syncCashfreeMembership) — on the return from checkout, on each webhook and
 * daily from the cron — and each successful debit pays for one period.
 */

const INTERVAL: Record<PlanInterval, "WEEK" | "MONTH" | "YEAR"> = { WEEKLY: "WEEK", MONTHLY: "MONTH", YEARLY: "YEAR" };
// About ten years of billing, as for Razorpay.
const MAX_CYCLES: Record<PlanInterval, number> = { WEEKLY: 520, MONTHLY: 120, YEARLY: 10 };

type CfSubscription = { subscription_id: string; subscription_status: string; subscription_session_id?: string };
type CfSubscriptionPayment = {
  payment_id: string;
  cf_payment_id?: string | number;
  payment_type?: "AUTH" | "CHARGE";
  payment_status?: string;
  payment_amount?: number | string;
  payment_initiated_date?: string;
};

/** Cashfree status → ours. Anything not listed leaves our status as it is. */
const STATUS: Record<string, SubscriptionStatus> = {
  INITIALIZED: "CREATED",
  BANK_APPROVAL_PENDING: "CREATED",
  ACTIVE: "ACTIVE",
  ON_HOLD: "PAUSED", // a renewal failed
  PAUSED: "PAUSED",
  CUSTOMER_PAUSED: "PAUSED",
  CANCELLED: "CANCELLED",
  CUSTOMER_CANCELLED: "CANCELLED",
  COMPLETED: "EXPIRED",
  EXPIRED: "EXPIRED",
  CARD_EXPIRED: "EXPIRED",
  LINK_EXPIRED: "EXPIRED", // never approved
};

/** The id Cashfree knows a membership by (set before checkout opens). */
export const newCashfreeSubscriptionId = () => `ela-m-${crypto.randomBytes(9).toString("hex")}`;

/** One Cashfree plan per price and billing period, so a price change never alters existing mandates. */
export function cashfreePlanId(plan: Pick<SubscriptionPlan, "id" | "price" | "interval" | "intervalCount">): string {
  const h = crypto.createHash("sha256").update(`${plan.id}|${plan.price}|${plan.interval}|${plan.intervalCount}`).digest("hex");
  return `ela-${h.slice(0, 24)}`;
}

async function ensurePlan(plan: SubscriptionPlan): Promise<string> {
  const planId = cashfreePlanId(plan);
  try {
    await cashfreeApi("GET", `/plans/${planId}`);
    return planId;
  } catch (e) {
    if (!(e instanceof CashfreeError) || e.status < 400 || e.status >= 500) throw e;
  }
  try {
    await cashfreeApi("POST", "/plans", {
      plan_id: planId,
      plan_name: plan.name.slice(0, 40),
      plan_type: "PERIODIC",
      plan_currency: "INR",
      plan_recurring_amount: plan.price,
      plan_max_amount: plan.price,
      plan_max_cycles: MAX_CYCLES[plan.interval],
      plan_intervals: plan.intervalCount,
      plan_interval_type: INTERVAL[plan.interval],
      plan_note: `Ela & Co. ${plan.name} membership`.slice(0, 100),
    });
  } catch (e) {
    // Created meanwhile by another sign-up.
    if (!(e instanceof CashfreeError && (e.status === 409 || /exist/i.test(e.message)))) throw e;
  }
  return planId;
}

/**
 * Opens a Cashfree subscription for a membership row (status CREATED) and
 * returns the session for Cashfree.js's subscriptionsCheckout.
 */
export async function startCashfreeMembership(
  sub: { customerId: string; cashfreeSubscriptionId: string },
  plan: SubscriptionPlan,
  customer: { phone: string; name: string | null },
  returnUrl: string,
): Promise<{ sessionId: string; mode: "sandbox" | "production" }> {
  const planId = await ensurePlan(plan);
  const now = new Date();
  const digits = customer.phone.replace(/\D/g, "");
  const r = await cashfreeApi<CfSubscription>(
    "POST",
    "/subscriptions",
    {
      subscription_id: sub.cashfreeSubscriptionId,
      customer_details: {
        customer_name: (customer.name?.trim() || "Ela & Co. member").slice(0, 100),
        // Required by Cashfree; customers sign in with WhatsApp and have no email
        // with us, and Cashfree is told to notify them by SMS only.
        customer_email: `member+${digits}@elaandco.com`,
        customer_phone: cashfreePhone(customer.phone),
      },
      plan_details: { plan_id: planId },
      // The approval takes the first period's price (kept, not refunded);
      // Cashfree's own debits start one period later.
      authorization_details: { authorization_amount: plan.price, authorization_amount_refund: false, payment_methods: ["upi", "card"] },
      subscription_meta: { return_url: returnUrl, notification_channel: ["SMS"] },
      subscription_first_charge_time: addCycle(now, plan.interval, plan.intervalCount).toISOString(),
      subscription_expiry_time: addCycle(now, plan.interval, plan.intervalCount * MAX_CYCLES[plan.interval]).toISOString(),
      subscription_tags: { customerId: sub.customerId, planId: plan.id, psp_note: `Ela & Co. ${plan.name} membership`.slice(0, 255) },
    },
    sub.cashfreeSubscriptionId,
  );
  if (!r?.subscription_session_id) throw new CashfreeError("Cashfree didn't return a checkout session.");
  return { sessionId: r.subscription_session_id, mode: cashfreeMode() };
}

/**
 * Brings a Cashfree membership in line with Cashfree: its status, and its paid
 * periods (each successful debit adds one; replays add nothing). Returns null
 * for memberships that aren't on Cashfree.
 */
export async function syncCashfreeMembership(subscriptionId: string, actor: AuditActor = { type: "system", label: "cashfree" }): Promise<{ status: SubscriptionStatus; activated: boolean } | null> {
  const sub = await prisma.subscription.findUnique({ where: { id: subscriptionId }, include: { plan: true, customer: { select: { phone: true } } } });
  if (!sub?.cashfreeSubscriptionId) return null;
  const path = `/subscriptions/${encodeURIComponent(sub.cashfreeSubscriptionId)}`;
  const [cf, payments] = await Promise.all([cashfreeApi<CfSubscription>("GET", path), cashfreeApi<CfSubscriptionPayment[]>("GET", `${path}/payments`)]);

  // A period is paid by the approval (it carries the full price) or by a renewal debit.
  const paid = (Array.isArray(payments) ? payments : [])
    .filter((p) => p.payment_status === "SUCCESS" && (p.payment_type === "CHARGE" || Number(p.payment_amount) >= sub.plan.price))
    .map((p) => ({ id: String(p.cf_payment_id ?? p.payment_id), amount: Math.round(Number(p.payment_amount) || sub.plan.price), at: p.payment_initiated_date ? new Date(p.payment_initiated_date) : null }))
    .map((p) => ({ ...p, at: p.at && !Number.isNaN(p.at.getTime()) ? p.at : new Date() }))
    .sort((a, b) => a.at.getTime() - b.at.getTime());
  for (const p of paid) {
    // Unique on the payment id: each debit is recorded once.
    await prisma.subscriptionCharge.create({ data: { subscriptionId: sub.id, amount: p.amount, cashfreePaymentId: p.id, paidAt: p.at } }).catch(() => {});
  }

  const startedAt = sub.startedAt ?? paid[0]?.at ?? null;
  const currentEnd = startedAt && paid.length ? addCycle(startedAt, sub.plan.interval, sub.plan.intervalCount * paid.length) : sub.currentEnd;
  let status = STATUS[cf.subscription_status] ?? sub.status;
  if (status === "ACTIVE" && !paid.length) status = "CREATED"; // approved, nothing paid yet
  if (sub.status === "CANCELLED") status = "CANCELLED"; // cancelled with us stays cancelled

  await prisma.subscription.update({ where: { id: sub.id }, data: { cashfreeStatus: cf.subscription_status, startedAt, currentEnd } });
  // The status changes once, even when a webhook and the customer's return arrive together.
  const moved = await prisma.subscription.updateMany({
    where: { id: sub.id, status: { not: status } },
    data: { status, ...(status === "CANCELLED" ? { cancelledAt: new Date() } : {}) },
  });
  const activated = moved.count > 0 && status === "ACTIVE";
  if (moved.count > 0) {
    await audit({
      actor,
      action: activated ? "subscription.activated" : `subscription.${status.toLowerCase()}`,
      entityType: "subscription",
      entityId: sub.id,
      summary: `Membership "${sub.plan.name}" ${activated ? `active (₹${sub.plan.price} via Cashfree AutoPay)` : `now ${status.toLowerCase()} (Cashfree: ${cf.subscription_status})`}`,
      metadata: { cashfreeSubscriptionId: sub.cashfreeSubscriptionId, cashfreeStatus: cf.subscription_status, paidPeriods: paid.length, renewsAt: currentEnd },
    });
  }
  if (activated && sub.status === "CREATED" && currentEnd) {
    await notifyTicket(sub.customer.phone, `🌟 Welcome to *${sub.plan.name}*! Your Ela & Co. membership is active. Renews on ${currentEnd.toLocaleDateString("en-IN")}.`).catch(() => {});
  }
  return { status, activated };
}

/** Stops future debits. The membership's own status is set by the caller. */
export async function cancelCashfreeMembership(cashfreeSubscriptionId: string): Promise<void> {
  await cashfreeApi("POST", `/subscriptions/${encodeURIComponent(cashfreeSubscriptionId)}/manage`, { subscription_id: cashfreeSubscriptionId, action: "CANCEL" });
}

/**
 * Daily safety net for missed webhooks: re-reads memberships still waiting for
 * approval (for 3 days) and every active or paused one.
 */
export async function syncCashfreeMemberships(): Promise<{ checked: number; failed: number }> {
  const subs = await prisma.subscription.findMany({
    where: {
      cashfreeSubscriptionId: { not: null },
      OR: [{ status: { in: ["ACTIVE", "PAUSED"] } }, { status: "CREATED", createdAt: { gt: new Date(Date.now() - 3 * 86_400_000) } }],
    },
    select: { id: true },
    // Soonest renewals first; a run stays well inside the function's time limit.
    orderBy: { currentEnd: "asc" },
    take: 60,
  });
  let failed = 0;
  for (const s of subs) {
    try {
      await syncCashfreeMembership(s.id, { type: "system", label: "cashfree-daily" });
    } catch (e) {
      failed++;
      // eslint-disable-next-line no-console
      console.error("[Cashfree] membership sync failed:", s.id, (e as Error).message);
    }
  }
  return { checked: subs.length, failed };
}
