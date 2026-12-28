import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { dateKeyFromDb, istDateKey } from "./delivery";
import { normalizePhone, inr } from "./utils";
import { STATUS_LABEL, type OrderStatus } from "./order-status";
import { AccountingError } from "./accounting/guard";
import { gatewayPaid, impliedCash, invoiceRef } from "./accounting/ledger";
import { orderSelect, toLedgerOrder } from "./accounting/books";

/**
 * The CRM: one card per phone number. Registered customers, people who only
 * chatted on WhatsApp and names on hand-made invoices all meet on the same
 * number, so nobody appears twice.
 */

export const phoneKey = (raw: string) => normalizePhone(raw) ?? raw.replace(/\D/g, "");
/** The ways one number may have been typed on an order or complaint. */
const spellings = (key: string) => {
  const local = key.length === 12 && key.startsWith("91") ? key.slice(2) : null;
  return [key, `+${key}`, ...(local ? [local, `0${local}`, `+91 ${local}`, `${local.slice(0, 5)} ${local.slice(5)}`, `+91 ${local.slice(0, 5)} ${local.slice(5)}`] : [])];
};
const REAL: Prisma.OrderWhereInput = { status: { not: "PENDING" } };
const ACTIVE = ["PLACED", "PREPARING", "OUT_FOR_DELIVERY"];

/** Every card, most recently active first. */
export async function crmList(q: string) {
  const orderLite = { createdAt: true, customerName: true, customerPhone: true, total: true, paymentMethod: true, paymentStatus: true, refundAmount: true, status: true } as const;
  const [customers, conversations, looseOrders, tickets] = await Promise.all([
    prisma.customer.findMany({
      include: {
        orders: { where: REAL, orderBy: { createdAt: "desc" }, select: orderLite },
        subscriptions: { where: { status: { not: "CREATED" } }, orderBy: { createdAt: "desc" }, include: { plan: { select: { name: true, price: true, interval: true } }, charges: { select: { amount: true } } } },
        activities: { orderBy: { at: "desc" }, select: { kind: true, at: true, followUpOn: true, followUpDoneAt: true } },
      },
    }),
    prisma.waConversation.findMany({ select: { phone: true, profileName: true, unreadCount: true, lastMessageAt: true, createdAt: true } }),
    prisma.order.findMany({ where: { ...REAL, customerId: null }, orderBy: { createdAt: "desc" }, select: orderLite }),
    prisma.ticket.findMany({ select: { customerName: true, customerPhone: true, status: true, updatedAt: true, createdAt: true } }),
  ]);

  type Orders = (typeof looseOrders)[number][];
  type Person = { customer: (typeof customers)[number] | null; chat: (typeof conversations)[number] | null; orders: Orders; tickets: typeof tickets };
  const people = new Map<string, Person>();
  const at = (phone: string) => {
    const key = phoneKey(phone);
    if (!key) return null;
    let p = people.get(key);
    if (!p) people.set(key, (p = { customer: null, chat: null, orders: [], tickets: [] }));
    return p;
  };
  for (const c of customers) {
    const p = at(c.phone);
    if (p) Object.assign(p, { customer: c, orders: [...c.orders] });
  }
  for (const c of conversations) {
    const p = at(c.phone);
    if (p) p.chat = c;
  }
  for (const o of looseOrders) at(o.customerPhone)?.orders.push(o);
  for (const t of tickets) at(t.customerPhone)?.tickets.push(t);

  const today = istDateKey();
  const rows = [...people].map(([phone, p]) => {
    const c = p.customer;
    const orders = p.orders.sort((a, b) => +b.createdAt - +a.createdAt);
    const methods: Record<string, number> = {};
    for (const o of orders) methods[o.paymentMethod] = (methods[o.paymentMethod] || 0) + 1;
    const sub = c?.subscriptions.find((s) => s.status === "ACTIVE") ?? null;
    const latest = sub ?? c?.subscriptions[0] ?? null;
    const followUps = (c?.activities ?? []).filter((a) => a.followUpOn && !a.followUpDoneAt).map((a) => dateKeyFromDb(a.followUpOn!)).sort();
    const seen = [c?.createdAt, c?.lastLoginAt, c?.activities[0]?.at, orders[0]?.createdAt, p.chat?.lastMessageAt, ...p.tickets.map((t) => t.updatedAt)].filter((d): d is Date => !!d);
    const first = [c?.createdAt, p.chat?.createdAt, orders.at(-1)?.createdAt, ...p.tickets.map((t) => t.createdAt)].filter((d): d is Date => !!d);
    return {
      id: c?.id ?? null,
      phone,
      name: c?.name || p.chat?.profileName || orders[0]?.customerName || p.tickets[0]?.customerName || null,
      registered: !!c && c.source !== "staff",
      address: c?.address ?? null,
      notes: c?.notes ?? null,
      createdAt: first.length ? new Date(Math.min(...first.map(Number))) : null,
      lastLoginAt: c?.lastLoginAt ?? null,
      lastActivityAt: seen.length ? new Date(Math.max(...seen.map(Number))) : null,
      totalOrders: orders.length,
      currentOrders: orders.filter((o) => ACTIVE.includes(o.status)).length,
      totalSpent: orders.filter((o) => o.status !== "CANCELLED").reduce((n, o) => n + o.total - (o.paymentStatus === "REFUNDED" ? (o.refundAmount ?? 0) : 0), 0),
      lastOrderAt: orders[0]?.createdAt ?? null,
      preferredMethod: Object.entries(methods).sort((a, b) => b[1] - a[1])[0]?.[0] || "—",
      subscriptionStatus: latest?.status ?? "NONE",
      planName: latest?.plan.name ?? null,
      renewsAt: sub?.currentEnd ?? null,
      subscriptionPaid: (c?.subscriptions ?? []).flatMap((s) => s.charges).reduce((n, x) => n + x.amount, 0),
      hasChat: !!p.chat,
      unread: p.chat?.unreadCount ?? 0,
      calls: (c?.activities ?? []).filter((a) => a.kind === "CALL").length,
      openTickets: p.tickets.filter((t) => !["RESOLVED", "CLOSED"].includes(t.status)).length,
      followUpOn: followUps[0] ?? null,
      followUpDue: !!followUps[0] && followUps[0] <= today,
    };
  });

  const words = q.trim().toLowerCase();
  const digits = words.replace(/\D/g, "");
  return rows
    .filter((r) => !words || (r.name ?? "").toLowerCase().includes(words) || (/^[\d\s+()-]+$/.test(words) && digits.length > 0 && r.phone.includes(digits)))
    .sort((a, b) => Number(b.lastActivityAt ?? 0) - Number(a.lastActivityAt ?? 0));
}

export type ThreadMessage = { id: string; at: Date; mine: boolean; who: string; body: string; failed?: boolean };
type EventBase = { id: string; at: Date; title: string; detail?: string | null; amount?: number; href?: string; bad?: boolean };
export type CrmEvent =
  | (EventBase & { kind: "order" | "payment" | "member" })
  | (EventBase & { kind: "whatsapp" | "support"; messages: ThreadMessage[] })
  | (EventBase & { kind: "call" | "note"; activity: { direction: string | null; channel: string | null; outcome: string | null; minutes: number | null; body: string | null; followUpOn: string | null; followUpDone: boolean; by: string | null } });

const MAX_MESSAGES = 1000;

/** Everything known about one phone number. Null when nobody has used it. */
export async function crmCard(rawPhone: string) {
  const phone = phoneKey(rawPhone);
  const customer = await prisma.customer.findFirst({ where: { phone: { in: spellings(phone) } } });
  const mine = { OR: [...(customer ? [{ customerId: customer.id }] : []), { customerId: null, customerPhone: { in: spellings(phone) } }] };
  const [orders, subs, tickets, chat, activities, broadcasts] = await Promise.all([
    prisma.order.findMany({ where: { AND: [REAL, mine] }, orderBy: { createdAt: "desc" }, select: { ...orderSelect, address: true, items: { select: { name: true, qty: true } } } }),
    customer
      ? prisma.subscription.findMany({ where: { customerId: customer.id, status: { not: "CREATED" } }, orderBy: { createdAt: "desc" }, include: { plan: true, charges: { orderBy: { paidAt: "desc" } } } })
      : [],
    prisma.ticket.findMany({ where: mine, orderBy: { createdAt: "desc" }, include: { messages: { orderBy: { createdAt: "asc" } } } }),
    prisma.waConversation.findUnique({ where: { phone }, include: { messages: { orderBy: { createdAt: "desc" }, take: MAX_MESSAGES + 1 } } }),
    customer ? prisma.customerActivity.findMany({ where: { customerId: customer.id }, orderBy: { at: "desc" } }) : [],
    prisma.waCampaignRecipient.findMany({ where: { phone, sentAt: { not: null } }, orderBy: { sentAt: "desc" }, take: 200, select: { id: true, body: true, sentAt: true, status: true } }),
  ]);
  if (!customer && !orders.length && !tickets.length && !chat && !broadcasts.length) return null;
  const updates = await prisma.orderNotification.findMany({ where: { orderId: { in: orders.map((o) => o.id) }, status: { in: ["SENT", "FAILED"] } }, orderBy: { createdAt: "desc" }, take: 500 });

  const events: CrmEvent[] = [];
  const onDay = (key: string, created: Date) => (istDateKey(created) === key ? created : new Date(`${key}T12:00:00+05:30`));

  for (const o of orders) {
    const ref = invoiceRef(o);
    const href = o.invoiceNo ? `/orders/${o.id}/invoice` : undefined;
    const placed = o.placedAt ?? o.createdAt;
    events.push({ id: `o-${o.id}`, kind: "order", at: placed, title: `Order ${ref}`, detail: `${STATUS_LABEL[o.status as OrderStatus]} · ${o.items.map((i) => `${i.qty}× ${i.name}`).join(", ")}`, amount: o.total, href, bad: o.status === "CANCELLED" });
    const l = toLedgerOrder(o);
    const online = gatewayPaid(l);
    const cash = impliedCash(l);
    if (o.paymentMethod !== "subscription" && online) events.push({ id: `p-${o.id}`, kind: "payment", at: placed, title: "Paid Online", detail: ref, amount: online / 100, href });
    if (cash) events.push({ id: `p-${o.id}`, kind: "payment", at: placed, title: "Marked As Paid", detail: ref, amount: cash / 100, href });
    for (const r of o.receipts) events.push({ id: `r-${r.id}`, kind: "payment", at: onDay(dateKeyFromDb(r.date), r.createdAt), title: `Paid By ${r.mode}`, detail: [ref, r.reference].filter(Boolean).join(" · "), amount: r.amount / 100, href });
    if (o.paymentStatus === "REFUNDED" && o.refundAmount) events.push({ id: `f-${o.id}`, kind: "payment", at: o.refundedAt ?? placed, title: "Refunded", detail: ref, amount: -o.refundAmount, href, bad: true });
  }
  for (const s of subs) {
    events.push({ id: `s-${s.id}`, kind: "member", at: s.startedAt ?? s.createdAt, title: `Joined ${s.plan.name}`, detail: `${inr(s.plan.price)} ${s.plan.interval.toLowerCase()}` });
    if (s.cancelledAt) events.push({ id: `x-${s.id}`, kind: "member", at: s.cancelledAt, title: `Cancelled ${s.plan.name}`, bad: true });
    for (const c of s.charges) events.push({ id: `c-${c.id}`, kind: "payment", at: c.paidAt, title: "Membership Payment", detail: s.plan.name, amount: c.amount });
  }
  for (const t of tickets) {
    events.push({
      id: `t-${t.id}`,
      kind: "support",
      at: t.createdAt,
      title: t.subject,
      detail: `${t.ticketNo} · ${t.category} · ${t.status.replace("_", " ").toLowerCase()}`,
      href: "/admin/complaints",
      messages: t.messages.map((m) => ({ id: m.id, at: m.createdAt, mine: m.authorType !== "customer", who: m.internal ? "Internal note" : m.authorType === "customer" ? "Customer" : m.authorLabel || "Staff", body: m.body || (m.attachments.length ? "[attachment]" : "") })),
    });
  }
  for (const a of activities) {
    const activity = { direction: a.direction, channel: a.channel, outcome: a.outcome, minutes: a.minutes, body: a.body, followUpOn: a.followUpOn ? dateKeyFromDb(a.followUpOn) : null, followUpDone: !!a.followUpDoneAt, by: a.createdBy };
    if (a.kind === "CALL")
      events.push({ id: a.id, kind: "call", at: a.at, title: `${a.outcome === "MISSED" ? (a.direction === "INCOMING" ? "Missed" : "Unanswered") : a.direction === "INCOMING" ? "Incoming" : "Outgoing"} ${a.channel === "WHATSAPP" ? "WhatsApp" : "Phone"} Call`, detail: a.body, bad: a.outcome === "MISSED", activity });
    else events.push({ id: a.id, kind: "note", at: a.at, title: "Note", detail: a.body, activity });
  }

  // WhatsApp: chat messages, order updates and offers, one entry per day.
  const WHO: Record<string, string> = { CUSTOMER: "Customer", AI: "AI assistant", STAFF: "Staff", SYSTEM: "System" };
  const messages: ThreadMessage[] = [
    ...(chat?.messages ?? []).slice(0, MAX_MESSAGES).map((m) => ({ id: m.id, at: m.createdAt, mine: m.direction === "out", who: (m.sender === "STAFF" && m.staffLabel) || WHO[m.sender], body: m.body, failed: m.status === "failed" })),
    ...updates.map((u) => ({ id: u.id, at: u.sentAt ?? u.createdAt, mine: true, who: "Order update", body: u.body, failed: u.status === "FAILED" || u.deliveryStatus === "failed" })),
    ...broadcasts.map((b) => ({ id: b.id, at: b.sentAt!, mine: true, who: "Bulk message", body: b.body ?? "", failed: b.status === "FAILED" })),
  ].sort((a, b) => +a.at - +b.at);
  const days = new Map<string, ThreadMessage[]>();
  for (const m of messages) {
    const k = istDateKey(m.at);
    days.set(k, [...(days.get(k) ?? []), m]);
  }
  for (const [day, list] of days) {
    const last = list[list.length - 1];
    events.push({ id: `w-${day}`, kind: "whatsapp", at: last.at, title: "WhatsApp", detail: `${last.who}: ${last.body}`, messages: list });
  }
  events.sort((a, b) => +b.at - +a.at);

  const kept = orders.filter((o) => o.status !== "CANCELLED");
  const spent = kept.reduce((n, o) => n + o.total - (o.paymentStatus === "REFUNDED" ? (o.refundAmount ?? 0) : 0), 0);
  const current = subs.find((s) => s.status === "ACTIVE" || s.status === "PAUSED") ?? null;
  const firsts = [customer?.createdAt, chat?.createdAt, orders.at(-1)?.createdAt, tickets.at(-1)?.createdAt].filter((d): d is Date => !!d);
  return {
    id: customer?.id ?? null,
    phone,
    name: customer?.name || chat?.profileName || orders[0]?.customerName || tickets[0]?.customerName || null,
    registered: !!customer && customer.source !== "staff",
    address: customer?.address ?? orders.find((o) => o.source !== "manual")?.address ?? null,
    notes: customer?.notes ?? null,
    since: firsts.length ? new Date(Math.min(...firsts.map(Number))) : null,
    lastLoginAt: customer?.lastLoginAt ?? null,
    orders: orders.length,
    spent,
    average: kept.length ? Math.round(spent / kept.length) : 0,
    lastOrderAt: orders[0] ? (orders[0].placedAt ?? orders[0].createdAt) : null,
    membership: current && { plan: current.plan.name, status: current.status as string, renewsAt: current.currentEnd },
    chat: chat && { unread: chat.unreadCount, truncated: chat.messages.length > MAX_MESSAGES },
    events,
  };
}
export type CrmCard = NonNullable<Awaited<ReturnType<typeof crmCard>>>;

/** The customer record behind a number, created the first time staff write on the card. */
export async function customerFor(rawPhone: string, name?: string | null) {
  const phone = normalizePhone(rawPhone);
  if (!phone) throw new AccountingError("Enter a valid phone number.");
  const before = await prisma.customer.findFirst({ where: { phone: { in: spellings(phone) } } });
  if (before) return { customer: before, created: false };
  const chat = await prisma.waConversation.findUnique({ where: { phone }, select: { profileName: true } });
  // Two people saving the same number at once still make one customer.
  const { count } = await prisma.customer.createMany({ data: [{ phone, name: name || chat?.profileName || null, source: "staff" }], skipDuplicates: true });
  const customer = await prisma.customer.findUniqueOrThrow({ where: { phone } });
  await prisma.waConversation.updateMany({ where: { phone, customerId: null }, data: { customerId: customer.id } });
  return { customer, created: count === 1 };
}
