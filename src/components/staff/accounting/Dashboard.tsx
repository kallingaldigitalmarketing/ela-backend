"use client";

import { useState } from "react";
import { PillGlider, pillItem } from "@/components/staff/PillGlider";
import Link from "next/link";
import { ArrowRight, Plus } from "lucide-react";
import { AGE_BUCKETS } from "@/lib/accounting/ledger";
import { btn, dmy, Notice, PageHead, rs, useApi } from "./ui";

type Month = { label: string; income: number; expense: number; cashIn: number; cashOut: number; future: boolean };
type Overview = {
  fiscalYear: string;
  receivables: { total: number; buckets: number[] };
  payables: { total: number; buckets: number[] };
  refundsDue: number;
  toCollect: number;
  banks: { id: string; name: string; balance: number }[];
  cash: { opening: number; closing: number };
  year: { income: number; expense: number; profit: number };
  month: { income: number; expense: number; profit: number };
  months: Month[];
  topCosts: { id: string; name: string; amount: number }[];
  otherCosts: number;
  recent: { date: string; kind: string; ref: string; party: string; amount: number }[];
};

const IN = "#4f7a2b";
const OUT = "#c8811a";

export function AccountingDashboard() {
  const { data: d, error } = useApi<Overview>("overview");
  const [chart, setChart] = useState<"profit" | "cash">("profit");
  if (error) return <Notice tone="bad">{error}</Notice>;

  return (
    <div>
      <PageHead title="Accounting" about={d ? d.fiscalYear : undefined}>
        <Link href="/admin/accounts/expenses?new=1" className={btn.plain}>
          <Plus className="h-4 w-4" /> New Expense
        </Link>
        <Link href="/admin/accounts/bills?new=1" className={btn.plain}>
          <Plus className="h-4 w-4" /> New Bill
        </Link>
        <Link href="/admin/accounts/invoices?new=1" className={btn.primary}>
          <Plus className="h-4 w-4" /> New Invoice
        </Link>
      </PageHead>

      {!d ? (
        <div className="mt-6 grid gap-4 lg:grid-cols-2">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-44 animate-pulse rounded-xl border border-border bg-card" />
          ))}
        </div>
      ) : (
        <>
          {d.toCollect > 0 && (
            <Notice>
              <span className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  {d.toCollect} delivered {d.toCollect === 1 ? "order has" : "orders have"} no payment recorded yet. If the cash was collected, record it so your books are right.
                </span>
                <Link href="/admin/accounts/invoices?status=COLLECT" className="inline-flex items-center gap-1 font-medium text-forest underline-offset-4 hover:underline">
                  Record Collections <ArrowRight className="h-4 w-4" />
                </Link>
              </span>
            </Notice>
          )}
          {d.refundsDue > 0 && <Notice>{rs(d.refundsDue)} was paid for orders that were later cancelled and is not refunded yet.</Notice>}

          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <Aging title="Total Receivables" about="Unpaid Invoices" href="/admin/accounts/invoices?status=OPEN" total={d.receivables.total} buckets={d.receivables.buckets} color={IN} />
            <Aging title="Total Payables" about="Unpaid Bills" href="/admin/accounts/bills?status=OPEN" total={d.payables.total} buckets={d.payables.buckets} color={OUT} />
          </div>

          <section className="mt-4 rounded-xl border border-border bg-card">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3">
              <h2 className="font-serif text-xl">{chart === "profit" ? "Income And Expense" : "Cash Flow"}</h2>
              <PillGlider label="Chart" className="inline-flex bg-muted">
                {(["profit", "cash"] as const).map((k) => (
                  <button key={k} onClick={() => setChart(k)} aria-pressed={chart === k} data-on={chart === k} className={pillItem(chart === k)}>
                    {k === "profit" ? "Income And Expense" : "Cash Flow"}
                  </button>
                ))}
              </PillGlider>
            </div>
            <div className="grid gap-6 p-5 xl:grid-cols-[1fr_14rem]">
              {chart === "profit" ? <MonthBars months={d.months} a="income" b="expense" aLabel="Income" bLabel="Expense" /> : <MonthBars months={d.months} a="cashIn" b="cashOut" aLabel="Money In" bLabel="Money Out" />}
              <dl className="grid grid-cols-3 gap-4 border-t border-border pt-4 xl:grid-cols-1 xl:content-center xl:border-l xl:border-t-0 xl:pl-6 xl:pt-0">
                {(chart === "profit"
                  ? [["Total Income", d.year.income], ["Total Expense", d.year.expense], [d.year.profit < 0 ? "Net Loss" : "Net Profit", Math.abs(d.year.profit)]]
                  : [["Opening Balance", d.cash.opening], ["Net Change", d.cash.closing - d.cash.opening], ["Balance Now", d.cash.closing]]
                ).map(([label, v]) => (
                  <div key={label}>
                    <dt className="text-sm text-muted-foreground">{label}</dt>
                    <dd className="text-base font-semibold tabular-nums sm:text-lg">{rs(v as number)}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </section>

          <div className="mt-4 grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
            <Panel title="Top Expenses" href="/admin/accounts/reports/expenses-by-category">
              {d.topCosts.length === 0 ? (
                <Empty>No expenses this year yet. Add what you spend on groceries, gas, rent and salaries to see your real profit.</Empty>
              ) : (
                <ul className="space-y-3">
                  {[...d.topCosts, ...(d.otherCosts ? [{ id: "other", name: "Everything Else", amount: d.otherCosts }] : [])].map((c) => (
                    <li key={c.id}>
                      <div className="flex justify-between gap-3 text-sm">
                        <span className="truncate">{c.name}</span>
                        <span className="tabular-nums">{rs(c.amount)}</span>
                      </div>
                      <div className="mt-1 h-1.5 rounded-full bg-muted">
                        <div className="h-full rounded-full" style={{ width: `${(c.amount / Math.max(d.topCosts[0].amount, d.otherCosts)) * 100}%`, background: OUT }} />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
            <Panel title="Bank And Cash" href="/admin/accounts/banking">
              <ul className="divide-y divide-border/70 text-sm">
                {d.banks.map((b) => (
                  <li key={b.id} className="flex justify-between gap-3 py-2.5 first:pt-0">
                    <Link href={`/admin/accounts/banking?account=${b.id}`} className="hover:underline">
                      {b.name}
                    </Link>
                    <span className={`font-medium tabular-nums ${b.balance < 0 ? "text-destructive" : ""}`}>{rs(b.balance)}</span>
                  </li>
                ))}
              </ul>
            </Panel>
            <Panel title="Latest Entries" href="/admin/accounts/reports/journal-report" className="lg:col-span-2 xl:col-span-1">
              {d.recent.length === 0 ? (
                <Empty>Nothing in the books yet. Orders appear here on their own.</Empty>
              ) : (
                <ul className="divide-y divide-border/70 text-sm">
                  {d.recent.map((e, i) => (
                    <li key={i} className="flex justify-between gap-3 py-2 first:pt-0">
                      <span className="min-w-0">
                        <span className="block truncate">{e.party || e.ref}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {e.kind} · {dmy(e.date)}
                        </span>
                      </span>
                      <span className="tabular-nums">{rs(e.amount)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>
        </>
      )}
    </div>
  );
}

const Empty = ({ children }: { children: React.ReactNode }) => <p className="text-sm text-muted-foreground">{children}</p>;

function Panel({ title, href, children, className = "" }: { title: string; href: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={`rounded-xl border border-border bg-card p-5 ${className}`}>
      <div className="mb-4 flex items-center justify-between">
        <h2 className="font-serif text-xl">{title}</h2>
        <Link href={href} className="text-sm font-medium text-forest hover:underline">
          View All
        </Link>
      </div>
      {children}
    </section>
  );
}

/** What is owed, split by how late it is. */
function Aging({ title, about, href, total, buckets, color }: { title: string; about: string; href: string; total: number; buckets: number[]; color: string }) {
  return (
    <section className="rounded-xl border border-border bg-card p-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="font-serif text-xl">{title}</h2>
          <p className="text-sm text-muted-foreground">{about}</p>
        </div>
        <Link href={href} className="text-xl font-semibold tabular-nums hover:underline">
          {rs(total)}
        </Link>
      </div>
      <div className="mt-4 flex h-2 gap-0.5 overflow-hidden rounded-full bg-muted" aria-hidden>
        {total > 0 && buckets.map((v, i) => (v ? <div key={i} style={{ width: `${(v / total) * 100}%`, background: color, opacity: 0.4 + i * 0.15 }} /> : null))}
      </div>
      <dl className="mt-4 grid grid-cols-3 gap-x-3 gap-y-3 sm:grid-cols-5">
        {buckets.map((v, i) => (
          <div key={i}>
            <dt className={`text-xs ${i && v ? "text-destructive" : "text-muted-foreground"}`}>{AGE_BUCKETS[i]}</dt>
            <dd className="text-sm font-medium tabular-nums">{rs(v)}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** Two bars per month over the financial year, with a tooltip and a table for screen readers. */
function MonthBars({ months, a, b, aLabel, bLabel }: { months: Month[]; a: "income" | "cashIn"; b: "expense" | "cashOut"; aLabel: string; bLabel: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const top = niceMax(Math.max(1, ...months.flatMap((m) => [m[a], m[b]])));
  const short = (p: number) => {
    const n = p / 100;
    return n >= 1e5 ? `₹${+(n / 1e5).toFixed(1)}L` : n >= 1e3 ? `₹${+(n / 1e3).toFixed(1)}K` : `₹${n}`;
  };
  return (
    <figure className="min-w-0">
      <figcaption className="mb-3 flex gap-5 text-sm">
        {[[aLabel, IN], [bLabel, OUT]].map(([l, c]) => (
          <span key={l} className="inline-flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ background: c }} /> {l}
          </span>
        ))}
      </figcaption>
      <div className="flex h-56" aria-hidden>
        <div className="flex w-12 shrink-0 flex-col justify-between pb-6 pr-2 text-right text-xs tabular-nums text-muted-foreground">
          {[1, 0.5, 0].map((f) => (
            <span key={f} className="-my-2">
              {short(top * f)}
            </span>
          ))}
        </div>
        <div className="relative min-w-0 flex-1">
          <div className="absolute inset-x-0 bottom-6 top-0 flex flex-col justify-between">
            {[0, 1, 2].map((i) => (
              <div key={i} className="border-t border-border/70" />
            ))}
          </div>
          <div className="relative flex h-full" onMouseLeave={() => setHover(null)}>
            {months.map((m, i) => (
              <div key={m.label} className={`relative flex min-w-0 flex-1 flex-col rounded-md ${hover === i ? "bg-muted/60" : ""}`} onMouseEnter={() => setHover(i)} onClick={() => setHover(i)}>
                <div className="flex min-h-0 flex-1 items-end justify-center gap-0.5 px-[8%]">
                  {[[m[a], IN], [m[b], OUT]].map(([v, c], k) => (
                    <div key={k} className="w-full max-w-4 rounded-t" style={{ height: `${Math.max(0, ((v as number) / top) * 100)}%`, minHeight: (v as number) > 0 ? 2 : 0, background: c as string }} />
                  ))}
                </div>
                <div className={`h-6 truncate pt-1.5 text-center text-xs ${m.future ? "text-muted-foreground/60" : "text-muted-foreground"}`}>
                  <span className="sm:hidden">{m.label[0]}</span>
                  <span className="hidden sm:inline">{m.label.slice(0, 3)}</span>
                </div>
                {hover === i && (
                  <div className={`pointer-events-none absolute top-0 z-10 w-max rounded-lg border border-border bg-card px-3 py-2 text-xs shadow-soft ${i > 5 ? "right-full mr-1" : "left-full ml-1"}`}>
                    <div className="mb-1 font-medium">{m.label}</div>
                    <div className="grid grid-cols-[auto_auto] gap-x-4 gap-y-0.5 tabular-nums">
                      <span className="text-muted-foreground">{aLabel}</span>
                      <span className="text-right">{rs(m[a])}</span>
                      <span className="text-muted-foreground">{bLabel}</span>
                      <span className="text-right">{rs(m[b])}</span>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
      <table className="sr-only">
        <thead>
          <tr>
            <th>Month</th>
            <th>{aLabel}</th>
            <th>{bLabel}</th>
          </tr>
        </thead>
        <tbody>
          {months.map((m) => (
            <tr key={m.label}>
              <td>{m.label}</td>
              <td>{rs(m[a])}</td>
              <td>{rs(m[b])}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

function niceMax(v: number) {
  const p = 10 ** Math.floor(Math.log10(v));
  return ([1, 2, 4, 5, 10].find((k) => k * p >= v) ?? 10) * p;
}
