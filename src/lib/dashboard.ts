import "server-only";
import { prisma, table } from "./db";
import { addDays, istDateKey, toDbDate } from "./delivery";
import { BOOKED_ORDERS, loadBooks } from "./accounting/books";
import { invoiceState } from "./accounting/ledger";

/**
 * The admin home page: the whole business in one set of figures. Money comes
 * from the books, so it always agrees with Accounting. Everything is in
 * restaurant (India) time; amounts are whole rupees.
 */
export const RANGES = ["today", "7d", "30d", "90d", "12m"] as const;
export type DashRange = (typeof RANGES)[number];

export type Slice = { label: string; value: number };
export type Bucket = { key: string; label: string; full: string };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const LOW_STOCK = 5;

const dayLabel = (k: string) => `${Number(k.slice(8))} ${MONTHS[Number(k.slice(5, 7)) - 1]}`;
const hourLabel = (h: number) => `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}`;
const istHour = (d: Date) => new Date(d.getTime() + 330 * 60_000).getUTCHours();
const istMidnight = (key: string) => new Date(`${key}T00:00:00+05:30`);
const daysBetween = (a: string, b: string) => Math.round((toDbDate(b).getTime() - toDbDate(a).getTime()) / 86_400_000);

/** The columns of every chart over time, and which one a moment falls in. */
function timeline(range: DashRange, today: string) {
  if (range === "today") {
    const buckets = Array.from({ length: 24 }, (_, h) => ({ key: String(h), label: hourLabel(h), full: `${hourLabel(h)} – ${hourLabel((h + 1) % 24)}` }));
    return { start: today, buckets, of: (_: string, hour: number) => hour };
  }
  if (range === "12m") {
    const [y, m] = today.split("-").map(Number);
    const keys = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(y, m - 12 + i, 1)).toISOString().slice(0, 7));
    const at = new Map(keys.map((k, i) => [k, i]));
    return { start: `${keys[0]}-01`, buckets: keys.map((k) => ({ key: k, label: MONTHS[Number(k.slice(5)) - 1], full: `${MONTHS[Number(k.slice(5)) - 1]} ${k.slice(0, 4)}` })), of: (d: string) => at.get(d.slice(0, 7)) ?? -1 };
  }
  const days = { "7d": 7, "30d": 30, "90d": 91 }[range];
  const step = range === "90d" ? 7 : 1;
  const start = addDays(today, -(days - 1));
  const buckets = Array.from({ length: days / step }, (_, i) => {
    const k = addDays(start, i * step);
    return { key: k, label: dayLabel(k), full: step === 1 ? dayLabel(k) : `${dayLabel(k)} – ${dayLabel(addDays(k, step - 1))}` };
  });
  return { start, buckets, of: (d: string) => Math.floor(daysBetween(start, d) / step) };
}

const METHOD: Record<string, string> = { cod: "Cash On Delivery", manual: "Recorded By Staff" };
const SOURCE: Record<string, string> = { web: "Website", whatsapp: "WhatsApp", manual: "Added By Staff" };
const STATUS: [string, string][] = [["PLACED", "New"], ["PREPARING", "Preparing"], ["OUT_FOR_DELIVERY", "Out For Delivery"], ["DELIVERED", "Delivered"], ["CANCELLED", "Cancelled"]];

/** Biggest first; past `max` they are added together as Other. */
function slices(m: Map<string, number>, max = 4): Slice[] {
  const all = [...m].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  const top = all.slice(0, all.length > max + 1 ? max : max + 1).map(([label, value]) => ({ label, value }));
  const rest = all.slice(top.length).reduce((n, [, v]) => n + v, 0);
  return rest ? [...top, { label: "Other", value: rest }] : top;
}
const bump = (m: Map<string, number>, k: string, n = 1) => m.set(k, (m.get(k) ?? 0) + n);

export async function dashboard(range: DashRange) {
  const now = new Date();
  const today = istDateKey(now);
  const line = timeline(range, today);
  const length = daysBetween(line.start, today) + 1;
  const prevStart = addDays(line.start, -length);
  const from = istMidnight(line.start);
  const prevFrom = istMidnight(prevStart);
  // The earlier period stops at the same point, so a half-finished day is compared with a half day.
  const prevTo = new Date(now.getTime() - length * 86_400_000);
  const soldBetween = (a: Date, b?: Date) => ({ OR: [{ placedAt: { gte: a, ...(b ? { lte: b } : {}) } }, { placedAt: null, createdAt: { gte: a, ...(b ? { lte: b } : {}) } }] });
  const waT = table("WaMessage");

  const [orders, books, newCustomers, prevCustomers, messages, calls, active, chats, followUps, tickets, lowStock, dishes] = await Promise.all([
    prisma.order.findMany({
      where: { AND: [BOOKED_ORDERS, soldBetween(prevFrom)] },
      select: { status: true, paymentStatus: true, paymentMethod: true, source: true, total: true, customerPhone: true, placedAt: true, createdAt: true, deliveryLocation: { select: { name: true } }, items: { select: { name: true, qty: true } } },
    }),
    loadBooks(),
    prisma.customer.count({ where: { createdAt: { gte: from } } }),
    prisma.customer.count({ where: { createdAt: { gte: prevFrom, lte: prevTo } } }),
    prisma.$queryRaw<{ day: string; hour: number; direction: string; n: number }[]>`
      SELECT to_char(t, 'YYYY-MM-DD') AS day, (CASE WHEN ${range === "today"} THEN extract(hour FROM t) ELSE 0 END)::int AS hour, direction, count(*)::int AS n
      FROM (SELECT "createdAt" + interval '330 minutes' AS t, "direction" AS direction FROM ${waT} WHERE "createdAt" >= ${from}) m
      GROUP BY 1, 2, 3`,
    prisma.customerActivity.groupBy({ by: ["direction", "outcome"], where: { kind: "CALL", at: { gte: from } }, _count: { _all: true } }),
    prisma.order.count({ where: { status: { in: ["PLACED", "PREPARING", "OUT_FOR_DELIVERY"] } } }),
    prisma.waConversation.count({ where: { state: { in: ["REQUIRES_ATTENTION", "HUMAN_HANDLING"] } } }),
    prisma.customerActivity.count({ where: { followUpDoneAt: null, followUpOn: { lte: toDbDate(today) } } }),
    prisma.ticket.count({ where: { status: { in: ["OPEN", "IN_PROGRESS", "WAITING_CUSTOMER"] } } }),
    prisma.menuItem.count({ where: { available: true, stock: { not: null, lte: LOW_STOCK } } }),
    prisma.menuItem.count({ where: { available: true } }),
  ]);

  const when = (o: (typeof orders)[number]) => o.placedAt ?? o.createdAt;
  const sold = (o: (typeof orders)[number]) => o.status !== "CANCELLED" && o.paymentStatus !== "REFUNDED";
  const current = orders.filter((o) => when(o) >= from);
  const sales = current.filter(sold);
  const before = orders.filter((o) => when(o) <= prevTo && when(o) < from && sold(o));
  const sum = (xs: { total: number }[]) => xs.reduce((n, o) => n + o.total, 0);

  const zero = () => line.buckets.map(() => 0);
  const [salesBy, ordersBy, income, expense, wIn, wOut] = [zero(), zero(), zero(), zero(), zero(), zero()];
  const add = (row: number[], day: string, hour: number, n: number) => {
    const i = line.of(day, hour);
    if (i >= 0 && i < row.length) row[i] += n;
  };
  const [byMethod, bySource, byArea, byDish] = [new Map<string, number>(), new Map<string, number>(), new Map<string, number>(), new Map<string, number>()];
  const hours = Array.from({ length: 24 }, () => 0);
  for (const o of sales) {
    const [day, hour] = [istDateKey(when(o)), istHour(when(o))];
    add(salesBy, day, hour, o.total);
    add(ordersBy, day, hour, 1);
    hours[hour]++;
    bump(byMethod, METHOD[o.paymentMethod] ?? "Paid Online", o.total);
    bump(bySource, SOURCE[o.source] ?? "Other", o.total);
    bump(byArea, o.deliveryLocation?.name ?? "No Area");
    for (const i of o.items) bump(byDish, i.name, i.qty);
  }

  // A customer is returning if they had ordered before this period.
  const earlier = new Set(
    (await prisma.order.findMany({ where: { AND: [BOOKED_ORDERS, { status: { not: "CANCELLED" }, customerPhone: { in: [...new Set(sales.map((o) => o.customerPhone))] } }, { OR: [{ placedAt: { lt: from } }, { placedAt: null, createdAt: { lt: from } }] }] }, distinct: ["customerPhone"], select: { customerPhone: true } })).map((o) => o.customerPhone),
  );
  const buyers = new Set(sales.map((o) => o.customerPhone));
  const returning = [...buyers].filter((p) => earlier.has(p)).length;

  const type = new Map(books.accounts.map((a) => [a.id, a]));
  const costs = new Map<string, number>();
  let [incomeTotal, expenseTotal] = [0, 0];
  for (const e of books.entries) {
    if (e.date < line.start || e.date > today) continue;
    for (const l of e.lines) {
      const a = type.get(l.accountId);
      if (a?.type === "INCOME") {
        incomeTotal += l.credit - l.debit;
        add(income, e.date, 0, l.credit - l.debit);
      } else if (a?.type === "COGS" || a?.type === "EXPENSE") {
        expenseTotal += l.debit - l.credit;
        add(expense, e.date, 0, l.debit - l.credit);
        bump(costs, a.name, l.debit - l.credit);
      }
    }
  }
  const rupees = (paise: number) => Math.round(paise / 100);
  for (const m of messages) add(m.direction === "in" ? wIn : wOut, m.day, m.hour, m.n);
  const callMap = new Map<string, number>();
  for (const c of calls) bump(callMap, c.outcome === "MISSED" ? "Missed" : c.direction === "OUTGOING" ? "We Called" : "Customer Called", c._count._all);
  const statusCount = new Map<string, number>();
  for (const o of current) bump(statusCount, o.status);

  const owed = books.invoices.reduce((n, o) => n + Math.max(0, invoiceState(o, today).balance), 0);
  return {
    range,
    from: line.start,
    to: today,
    buckets: line.buckets,
    kpis: {
      sales: { now: sum(sales), before: sum(before) },
      orders: { now: sales.length, before: before.length },
      average: { now: sales.length ? Math.round(sum(sales) / sales.length) : 0, before: before.length ? Math.round(sum(before) / before.length) : 0 },
      customers: { now: newCustomers, before: prevCustomers },
      income: rupees(incomeTotal),
      expense: rupees(expenseTotal),
      profit: rupees(incomeTotal) - rupees(expenseTotal),
    },
    attention: { active, chats, followUps, tickets, lowStock, dishes, owed: rupees(owed) },
    sales: salesBy,
    orders: ordersBy,
    // Entries in the books have a day but no time, so there is nothing to draw by the hour.
    money: range === "today" ? null : { income: income.map(rupees), expense: expense.map(rupees) },
    whatsapp: { received: wIn, sent: wOut },
    hours: hours.map((value, h) => ({ label: hourLabel(h), full: `${hourLabel(h)} – ${hourLabel((h + 1) % 24)}`, value })),
    status: STATUS.map(([k, label]) => ({ label, value: statusCount.get(k) ?? 0 })),
    methods: slices(byMethod),
    sources: slices(bySource),
    areas: slices(byArea),
    dishes: [...byDish].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([label, value]) => ({ label, value })),
    buyers: [{ label: "New", value: buyers.size - returning }, { label: "Returning", value: returning }],
    costs: slices(new Map([...costs].map(([k, v]) => [k, rupees(v)]))),
    calls: ["Customer Called", "We Called", "Missed"].map((label) => ({ label, value: callMap.get(label) ?? 0 })),
  };
}
export type DashboardData = Awaited<ReturnType<typeof dashboard>>;
