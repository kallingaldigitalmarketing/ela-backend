"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, ChevronRight, Download, Printer } from "lucide-react";
import { downloadCsv } from "@/lib/export";
import { REPORT_GROUPS, REPORT_LIST, type AccountingReport, type ReportColumn, type ReportName, type ReportRow } from "@/lib/accounting/report-list";
import { AccountSelect, amt, btn, dmy, Input, Notice, PageHead, PeriodPicker, periodOf, periodQuery, todayKey, useAccounts, useApi, type Period } from "./ui";

export function ReportIndex() {
  return (
    <div>
      <PageHead title="Reports" about="Worked out from the books every time you open one." />
      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        {REPORT_GROUPS.map((g) => (
          <section key={g.group} className="self-start rounded-xl border border-border bg-card">
            <h2 className="border-b border-border px-5 py-3 font-serif text-xl">{g.group}</h2>
            <ul className="divide-y divide-border/70">
              {g.reports.map((r) => (
                <li key={r.name}>
                  <Link href={`/admin/accounts/reports/${r.name}`} className="flex items-center justify-between gap-4 px-5 py-3 text-sm hover:bg-muted/50">
                    <span>
                      <span className="font-medium text-forest">{r.title}</span>
                      <span className="block text-muted-foreground">{r.about}</span>
                    </span>
                    <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

const AS_OF_TODAY: ReportName[] = ["receivables-aging", "payables-aging"];

export function ReportPage({ name }: { name: ReportName }) {
  const meta = REPORT_LIST.find((r) => r.name === name)!;
  const params = useSearchParams();
  const router = useRouter();
  const accounts = useAccounts();
  const preset = name === "journal-report" ? "month" : "year";
  const [period, setPeriod] = useState<Period>(() => (params.get("from") && params.get("to") ? { preset: "custom", from: params.get("from")!, to: params.get("to")! } : { preset, ...periodOf(preset) }));
  const [asOf, setAsOf] = useState(params.get("to") ?? todayKey());
  const account = params.get("account") ?? "acc_cash";
  const range = meta.period ? periodQuery(period) : `&to=${asOf}`;
  const { data, error, loading } = useApi<AccountingReport>(`reports/${name}?account=${account}${range}`);
  const title = data?.title ?? meta.title;

  function exportCsv() {
    if (!data) return;
    downloadCsv(`${name}-${data.to}.csv`, data.rows.map((r) => Object.fromEntries(data.columns.map((c) => { const v = r.cells[c.key]; return [c.label, c.kind === "money" && typeof v === "number" ? (v / 100).toFixed(2) : (v ?? "")]; }))));
  }
  /** Account names open that account's entries for the same dates; references open the invoice. */
  function href(r: ReportRow, c: ReportColumn, i: number): string | null {
    if (r.accountId && c.key === "name" && name !== "account-transactions") return `/admin/accounts/reports/account-transactions?account=${r.accountId}${meta.period ? `&from=${period.from}&to=${period.to}` : `&from=2020-01-01&to=${asOf}`}`;
    if (r.orderId && c.key === "ref" && i >= 0) return `/admin/accounts/invoices?open=${r.orderId}`;
    return null;
  }
  const wide = (data?.columns.length ?? 0) > 4;

  return (
    <div>
      <Link href="/admin/accounts/reports" className="mb-3 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground print:hidden"><ArrowLeft className="h-4 w-4" /> All Reports</Link>
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div className="flex flex-wrap items-center gap-2">
          {meta.period ? <PeriodPicker value={period} onChange={setPeriod} /> : !AS_OF_TODAY.includes(name) && <label className="flex items-center gap-2 text-sm text-muted-foreground">As Of <Input type="date" value={asOf} max={todayKey()} onChange={(e) => e.target.value && setAsOf(e.target.value)} className="w-auto! bg-card" /></label>}
          {name === "account-transactions" && <div className="w-60"><AccountSelect accounts={accounts} value={account} onChange={(id) => id && router.replace(`/admin/accounts/reports/${name}?account=${id}`)} label="Account" /></div>}
        </div>
        <div className="flex gap-2">
          <button onClick={exportCsv} disabled={!data} className={btn.plain}><Download className="h-4 w-4" /> Export</button>
          <button onClick={() => window.print()} disabled={!data} className={btn.plain}><Printer className="h-4 w-4" /> Print Or PDF</button>
        </div>
      </div>
      {error && <Notice tone="bad">{error}</Notice>}
      {data?.warning && <Notice tone="bad">{data.warning}</Notice>}
      <article className={`mx-auto mt-5 rounded-xl border border-border bg-card px-4 py-7 transition-opacity sm:px-8 print:mt-0 print:max-w-none print:border-0 print:p-0 ${wide ? "max-w-6xl" : "max-w-3xl"} ${loading ? "opacity-60" : ""}`}>
        <header className="text-center">
          <p className="text-sm text-muted-foreground">Ela &amp; Co.</p>
          <h1 className="font-serif text-3xl">{title}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{data ? (data.from ? `${dmy(data.from)} to ${dmy(data.to)}` : `As of ${dmy(data.to)}`) : " "}</p>
        </header>
        {!data ? (
          <div className="mt-6 h-72 animate-pulse rounded-lg bg-muted/60" />
        ) : (
          <div className="mt-6 overflow-x-auto">
            <table className={`w-full text-sm ${wide ? "min-w-[46rem] print:min-w-0" : ""}`}>
              <thead>
                <tr className="border-y border-border text-left text-muted-foreground">
                  {data.columns.map((c) => <th key={c.key} className={`px-2 py-2 font-medium ${c.kind === "money" || c.kind === "int" ? "text-right" : ""}`}>{c.label}</th>)}
                </tr>
              </thead>
              <tbody>
                {data.rows.filter((r) => r.kind === "row").length === 0 && <tr><td colSpan={data.columns.length} className="px-2 pb-2 pt-6 text-center text-muted-foreground">Nothing to show for these dates.</td></tr>}
                {data.rows.map((r, i) => (
                  <tr key={i} className={r.kind === "total" ? "border-y border-foreground/40 font-semibold" : r.kind === "sub" ? "border-t border-border font-medium" : r.kind === "head" ? "" : "border-b border-border/40"}>
                    {r.kind === "head" ? (
                      <th colSpan={data.columns.length} scope="colgroup" className="px-2 pb-1.5 pt-5 text-left font-semibold">{r.cells.name}</th>
                    ) : (
                      data.columns.map((c, k) => {
                        const v = r.cells[c.key];
                        const num = c.kind === "money" || c.kind === "int";
                        const shown = v === null || v === undefined ? "" : c.kind === "money" ? amt(Number(v)) : c.kind === "date" ? dmy(String(v)) : String(v);
                        const to = href(r, c, i);
                        return (
                          <td key={c.key} className={`px-2 py-2 ${num ? "whitespace-nowrap text-right tabular-nums" : c.kind === "date" ? "whitespace-nowrap" : ""} ${k === 0 && r.kind === "row" && data.rows.some((x) => x.kind === "head") ? "pl-6" : ""}`}>
                            {to ? <Link href={to} className="hover:text-forest hover:underline">{shown}</Link> : shown}
                          </td>
                        );
                      })
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data?.note && <p className="mt-5 text-xs text-muted-foreground">{data.note}</p>}
        <p className="mt-2 text-xs text-muted-foreground">Amounts in Indian rupees (₹).</p>
      </article>
    </div>
  );
}
