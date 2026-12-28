"use client";

import { useState } from "react";
import Link from "next/link";
import { Download, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { downloadCsv } from "@/lib/export";
import { api, btn, CardRow, ConfirmDelete, DataTable, dmy, Notice, PageHead, PeriodPicker, periodOf, periodQuery, rs, useApi, type Period } from "./ui";

type Row = { id: string; receiptId: string | null; orderId: string | null; ref: string; customer: string; date: string; amount: number; mode: string; account: string; reference: string };

export function Payments() {
  const [period, setPeriod] = useState<Period>({ preset: "month", ...periodOf("month") });
  const { data, loading, error, reload } = useApi<{ rows: Row[]; count: number; total: number }>(`receipts?x=1${periodQuery(period)}`);
  const [removing, setRemoving] = useState<Row | null>(null);
  const invoice = (r: Row) => (r.orderId ? <Link href={`/admin/accounts/invoices?open=${r.orderId}`} className="font-medium text-forest hover:underline">{r.ref}</Link> : <span className="font-medium">{r.ref}</span>);
  const del = (r: Row) =>
    r.receiptId && (
      <button onClick={() => setRemoving(r)} className={btn.icon} aria-label="Delete Payment">
        <Trash2 className="h-4 w-4" />
      </button>
    );
  return (
    <div>
      <PageHead title="Payments Received" about="Online payments and memberships come in on their own; cash is recorded from Invoices.">
        <button
          className={btn.plain}
          onClick={() => (data?.rows.length ? downloadCsv(`payments-${period.from}-${period.to}.csv`, data.rows.map((r) => ({ Date: r.date, Invoice: r.ref, Customer: r.customer, Mode: r.mode, "Deposited To": r.account, Reference: r.reference, Amount: r.amount / 100 }))) : toast.error("Nothing to export"))}
        >
          <Download className="h-4 w-4" /> Export
        </button>
      </PageHead>
      <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
        <PeriodPicker value={period} onChange={setPeriod} allowAll />
        <div className="text-sm text-muted-foreground">
          Received, Less Refunds: <strong className="text-base text-foreground tabular-nums">{data ? rs(data.total) : "—"}</strong>
        </div>
      </div>
      {data && data.count > data.rows.length && <Notice>Showing the latest {data.rows.length} of {data.count}. Choose a shorter period to see the rest.</Notice>}
      <DataTable
        rows={data?.rows}
        loading={loading}
        error={error}
        rowKey={(r) => r.id}
        empty="No payments in this period."
        columns={[
          { label: "Date", cell: (r) => dmy(r.date), className: "whitespace-nowrap text-muted-foreground" },
          { label: "Invoice", cell: invoice },
          { label: "Customer", cell: (r) => r.customer },
          { label: "Mode", cell: (r) => r.mode },
          { label: "Deposited To", cell: (r) => r.account, className: "hidden text-muted-foreground lg:table-cell" },
          { label: "Reference", cell: (r) => r.reference, className: "hidden text-muted-foreground xl:table-cell" },
          { label: "Amount", cell: (r) => <span className={r.amount < 0 ? "text-destructive" : ""}>{rs(r.amount)}</span>, right: true },
          { label: "_Actions", cell: del, className: "w-12 py-1!" },
        ]}
        card={(r) => <CardRow title={r.customer} amount={rs(r.amount)} meta={<>{invoice(r)} · {dmy(r.date)} · {r.mode}</>} side={del(r)} />}
      />
      {removing && (
        <ConfirmDelete
          title="Delete This Payment?"
          action={async () => {
            await api(`receipts/${removing.receiptId}`, "DELETE");
            return "Payment deleted";
          }}
          onClose={() => setRemoving(null)}
          onDone={() => {
            setRemoving(null);
            void reload();
          }}
        >
          {rs(removing.amount)} from {removing.customer} will be taken out of the books, and {removing.ref} will be owed again.
        </ConfirmDelete>
      )}
    </div>
  );
}
