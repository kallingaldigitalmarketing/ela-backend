"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowDownRight, ArrowUpRight, ChevronRight, RefreshCw } from "lucide-react";
import { inr } from "@/lib/utils";
import type { DashboardData, DashRange } from "@/lib/dashboard";
import { Notice, useApi } from "@/components/staff/accounting/ui";
import { PillGlider, pillItem } from "@/components/staff/PillGlider";
import { ChartCard, count, Donut, HUES, RankedBars, REST, TimeChart } from "@/components/staff/dash/charts";
import { SignInAlerts } from "@/components/staff/dash/SignInAlerts";

const RANGES: { key: DashRange; label: string; before: string }[] = [
  { key: "today", label: "Today", before: "yesterday by now" },
  { key: "7d", label: "7 Days", before: "the 7 days before" },
  { key: "30d", label: "30 Days", before: "the 30 days before" },
  { key: "90d", label: "90 Days", before: "the 90 days before" },
  { key: "12m", label: "12 Months", before: "the 12 months before" },
];
const STATUS_COLORS = [HUES[1], HUES[2], HUES[3], HUES[0], REST];
const rupee = (n: number) => (n < 0 ? `−${inr(-n)}` : inr(n));

/** The admin home page: the whole business at a glance. */
export function Dashboard() {
  const [range, setRange] = useState<DashRange>("30d");
  const { data: fresh, error, loading, reload } = useApi<DashboardData>(`/api/admin/dashboard?range=${range}`);
  // While another period loads, the last one stays on screen, dimmed.
  const kept = useRef<DashboardData | null>(null);
  if (fresh) kept.current = fresh;
  const d = kept.current;

  useEffect(() => {
    const tick = () => document.visibilityState === "visible" && void reload();
    const t = setInterval(tick, 60_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [reload]);

  const before = RANGES.find((r) => r.key === d?.range)?.before ?? "";
  const slot = d?.range === "today" ? "Hour" : d?.range === "90d" ? "Week" : d?.range === "12m" ? "Month" : "Day";
  const pairs = (xs: { label: string; value: number }[], f = count) => xs.map((x) => [x.label, f(x.value)]);

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
        <h1 className="font-serif text-3xl text-foreground">Dashboard</h1>
        <div className="flex min-w-0 max-w-full items-center gap-2">
          <PillGlider label="Period" className="inline-flex min-w-0 bg-muted">
            {RANGES.map((r) => (
              <button key={r.key} onClick={() => setRange(r.key)} data-on={range === r.key} aria-pressed={range === r.key} className={pillItem(range === r.key)}>
                {r.label}
              </button>
            ))}
          </PillGlider>
          <button onClick={() => void reload()} aria-label="Refresh" className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-border bg-card hover:bg-muted">
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      <SignInAlerts />

      {error && (
        <div className="mt-4">
          <Notice tone="bad">{error}</Notice>
        </div>
      )}

      {!d ? (
        !error && (
          <div className="mt-6 grid gap-4 lg:grid-cols-3">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="h-56 animate-pulse rounded-2xl bg-muted" />
            ))}
          </div>
        )
      ) : (
        <div className={`mt-6 space-y-4 transition-opacity ${d.range !== range ? "opacity-50" : ""}`}>
          <Attention a={d.attention} />

          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3 xl:grid-cols-6">
            <Tile label="Sales" value={inr(d.kpis.sales.now)} now={d.kpis.sales.now} before={d.kpis.sales.before} versus={before} />
            <Tile label="Orders" value={count(d.kpis.orders.now)} now={d.kpis.orders.now} before={d.kpis.orders.before} versus={before} />
            <Tile label="Average Order" value={inr(d.kpis.average.now)} now={d.kpis.average.now} before={d.kpis.average.before} versus={before} />
            <Tile label="New Customers" value={count(d.kpis.customers.now)} now={d.kpis.customers.now} before={d.kpis.customers.before} versus={before} />
            <Tile label="Expenses" value={rupee(d.kpis.expense)} note="From Accounting" />
            <Tile label="Profit" value={rupee(d.kpis.profit)} note="Income less expenses" />
          </div>

          <div className="grid grid-flow-row-dense gap-4 md:grid-cols-2 xl:grid-cols-3">
            <ChartCard className="md:col-span-2" title="Sales" about={`Order value by ${slot.toLowerCase()}, without cancelled or refunded orders`} head={[slot, "Sales", "Orders"]} rows={d.buckets.map((b, i) => [b.full, inr(d.sales[i]), d.orders[i]])}>
              <TimeChart kind="bars" height={270} label="Sales" points={d.buckets} series={[{ name: "Sales", values: d.sales, color: HUES[0] }]} format={inr} extra={(i) => `${count(d.orders[i])} ${d.orders[i] === 1 ? "order" : "orders"}`} empty="No sales in this period" />
            </ChartCard>
            <ChartCard title="Order Status" head={["Status", "Orders"]} rows={pairs(d.status)}>
              <Donut data={d.status} colors={STATUS_COLORS} total="Orders" empty="No orders in this period" />
            </ChartCard>

            <ChartCard title="How Customers Pay" about="By order value" head={["Payment", "Sales"]} rows={pairs(d.methods, inr)}>
              <Donut data={d.methods} format={inr} total="Sales" empty="No sales in this period" />
            </ChartCard>
            <ChartCard title="Where Orders Come From" about="By order value" head={["Source", "Sales"]} rows={pairs(d.sources, inr)}>
              <Donut data={d.sources} format={inr} total="Sales" empty="No sales in this period" />
            </ChartCard>
            <ChartCard title="Delivery Areas" about="By number of orders" head={["Area", "Orders"]} rows={pairs(d.areas)}>
              <Donut data={d.areas} total="Orders" empty="No orders in this period" />
            </ChartCard>

            <ChartCard title="Best Sellers" about="Portions sold" head={["Dish", "Sold"]} rows={pairs(d.dishes)}>
              <RankedBars data={d.dishes} empty="No dishes sold in this period" />
            </ChartCard>
            <ChartCard title="Busy Hours" about="Orders by the hour they were placed" head={["Hour", "Orders"]} rows={d.hours.map((h) => [h.full, h.value])}>
              <TimeChart kind="bars" label="Busy Hours" points={d.hours} series={[{ name: "Orders", values: d.hours.map((h) => h.value), color: HUES[0] }]} empty="No orders in this period" />
            </ChartCard>
            <ChartCard title="New And Returning" about="Customers who ordered" head={["Customers", "Count"]} rows={pairs(d.buyers)}>
              <Donut data={d.buyers} total="Customers" empty="No customers ordered in this period" />
            </ChartCard>

            {d.money && (
              <ChartCard className="md:col-span-2" title="Income And Expenses" about="From Accounting, memberships included" head={[slot, "Income", "Expenses"]} rows={d.buckets.map((b, i) => [b.full, rupee(d.money!.income[i]), rupee(d.money!.expense[i])])}>
                <TimeChart kind="bars" height={260} label="Income And Expenses" points={d.buckets} series={[{ name: "Income", values: d.money.income, color: HUES[0] }, { name: "Expenses", values: d.money.expense, color: HUES[1] }]} format={rupee} empty="Nothing in the books for this period" />
              </ChartCard>
            )}
            <ChartCard title="Where Money Goes" about="Expenses by type" head={["Expense", "Amount"]} rows={pairs(d.costs, inr)}>
              <Donut data={d.costs} format={inr} total="Expenses" empty="No expenses in this period" />
            </ChartCard>

            <ChartCard className="md:col-span-2" title="WhatsApp Messages" about={`Chat messages by ${slot.toLowerCase()}`} head={[slot, "Received", "Sent"]} rows={d.buckets.map((b, i) => [b.full, d.whatsapp.received[i], d.whatsapp.sent[i]])}>
              <TimeChart kind="line" height={260} label="WhatsApp Messages" points={d.buckets} series={[{ name: "Received", values: d.whatsapp.received, color: HUES[0] }, { name: "Sent", values: d.whatsapp.sent, color: HUES[1] }]} empty="No messages in this period" />
            </ChartCard>
            <ChartCard className={`md:col-span-2 ${d.money ? "xl:col-span-1" : "xl:col-span-3"}`} title="Calls" about="Logged in the CRM" head={["Call", "Count"]} rows={pairs(d.calls)}>
              <Donut data={d.calls} total="Calls" empty="No calls logged in this period" />
            </ChartCard>
          </div>
        </div>
      )}
    </div>
  );
}

/** What needs someone now, whatever the period. */
function Attention({ a }: { a: DashboardData["attention"] }) {
  const items = [
    { n: a.active, text: "Orders In Progress", href: "/admin/orders" },
    { n: a.chats, text: "Chats Need A Person", href: "/admin/whatsapp" },
    { n: a.followUps, text: "Follow-Ups Due", href: "/admin/crm" },
    { n: a.tickets, text: "Open Complaints", href: "/admin/complaints" },
    { n: a.lowStock, text: "Dishes Low On Stock", href: "/admin/menu" },
    { n: a.owed, text: "Owed By Customers", href: "/admin/accounts/customers", money: true },
  ];
  return (
    <nav aria-label="Right Now" className="grid grid-cols-2 overflow-hidden rounded-2xl border border-border bg-border gap-px md:grid-cols-3 xl:grid-cols-6">
      {items.map((i) => (
        <Link key={i.text} href={i.href} className="group flex items-center gap-2 bg-card px-4 py-3 hover:bg-muted">
          <span className="min-w-0 flex-1">
            <span className={`block text-lg font-semibold leading-tight ${i.n ? "text-foreground" : "text-muted-foreground"}`}>{i.money ? inr(i.n) : count(i.n)}</span>
            <span className="block text-xs text-muted-foreground">{i.text}</span>
          </span>
          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/60 group-hover:text-foreground" />
        </Link>
      ))}
    </nav>
  );
}

function Tile({ label, value, now, before, versus, note }: { label: string; value: string; now?: number; before?: number; versus?: string; note?: string }) {
  const change = now !== undefined && before ? Math.round(((now - before) / before) * 100) : null;
  const Icon = (change ?? 0) < 0 ? ArrowDownRight : ArrowUpRight;
  return (
    <div className="rounded-2xl border border-border bg-card p-4">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 text-xl font-semibold text-foreground sm:text-2xl">{value}</div>
      <div className="mt-1 text-xs text-muted-foreground">
        {change === null ? (
          (note ?? "Nothing earlier to compare")
        ) : (
          <>
            {change !== 0 && <Icon className={`mr-0.5 inline h-3.5 w-3.5 ${change < 0 ? "text-destructive" : "text-forest"}`} />}
            <span className="font-medium text-foreground">{change === 0 ? "Same" : `${Math.abs(change)}% ${change < 0 ? "down" : "up"}`}</span> on {versus}
          </>
        )}
      </div>
    </div>
  );
}
