"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CardRow, DataTable, dmy, Figures, PageHead, rs, SearchBox, useApi } from "./ui";

type Row = { key: string; name: string; phone: string; invoices: number; invoiced: number; received: number; outstanding: number; overdue: number; credit: number; last: string };

export function CustomerBalances() {
  const router = useRouter();
  const { data, loading, error } = useApi<{ customers: Row[] }>("customers");
  const [q, setQ] = useState("");
  const all = data?.customers;
  const needle = q.trim().toLowerCase();
  const rows = all?.filter((c) => !needle || c.name.toLowerCase().includes(needle) || c.phone.includes(needle)).slice(0, 500);
  const sum = (k: "invoiced" | "received" | "outstanding" | "overdue") => (all ? rs(all.reduce((n, c) => n + c[k], 0)) : "—");
  return (
    <div>
      <PageHead title="Customer Balances" about="One line for each phone number, so the same customer never appears twice." />
      <Figures items={[{ label: "Invoiced", value: sum("invoiced") }, { label: "Received", value: sum("received") }, { label: "Outstanding", value: sum("outstanding") }, { label: "Overdue", value: sum("overdue") }]} />
      <div className="mt-5">
        <SearchBox value={q} onChange={setQ} placeholder="Name or phone" />
      </div>
      <DataTable
        rows={rows}
        loading={loading}
        error={error}
        rowKey={(r) => r.key}
        onRow={(r) => router.push(`/admin/accounts/invoices?customer=${encodeURIComponent(r.key)}`)}
        empty="No customers to show."
        columns={[
          { label: "Customer", cell: (r) => <span className="font-medium">{r.name}</span> },
          { label: "Phone", cell: (r) => r.phone, className: "text-muted-foreground" },
          { label: "Last Invoice", cell: (r) => dmy(r.last), className: "hidden whitespace-nowrap text-muted-foreground lg:table-cell" },
          { label: "Invoices", cell: (r) => r.invoices, right: true },
          { label: "Invoiced", cell: (r) => rs(r.invoiced), right: true },
          { label: "Received", cell: (r) => rs(r.received), right: true, className: "hidden lg:table-cell" },
          { label: "Outstanding", cell: (r) => <span className={r.overdue ? "font-medium text-destructive" : r.outstanding ? "font-medium" : "text-muted-foreground"}>{r.outstanding ? rs(r.outstanding) : "—"}</span>, right: true },
        ]}
        card={(r) => <CardRow title={r.name} amount={r.outstanding ? rs(r.outstanding) : "—"} meta={`${r.phone} · ${r.invoices} invoice${r.invoices === 1 ? "" : "s"} · ${rs(r.invoiced)}`} side={<span className="text-xs text-muted-foreground">Outstanding</span>} />}
      />
    </div>
  );
}
