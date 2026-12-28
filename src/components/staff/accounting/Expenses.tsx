"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { Download, Paperclip, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { downloadCsv } from "@/lib/export";
import { Attach } from "./Attach";
import { VendorSelect } from "./Vendors";
import { AccountSelect, AmountInput, api, btn, CardRow, ConfirmDelete, DataTable, dmy, Field, FormModal, Input, isCost, Notice, PageHead, PeriodPicker, periodOf, periodQuery, rs, SearchBox, todayKey, useAccounts, useApi, type Period } from "./ui";

type Row = { id: string; date: string; accountId: string; paidFromId: string; vendorId: string | null; vendor: string; amount: number; taxAmount: number; reference: string | null; notes: string | null; receiptUrl: string | null };

export function Expenses() {
  const params = useSearchParams();
  const accounts = useAccounts();
  const name = (id: string) => accounts.find((a) => a.id === id)?.name ?? "";
  const [period, setPeriod] = useState<Period>({ preset: "month", ...periodOf("month") });
  const [q, setQ] = useState("");
  const [account, setAccount] = useState("");
  const { data, loading, error, reload } = useApi<{ rows: Row[]; count: number; total: number }>(`expenses?q=${encodeURIComponent(q)}&account=${account}${periodQuery(period)}`, 200);
  const [editing, setEditing] = useState<Row | "new" | null>(params.get("new") === "1" ? "new" : null);
  const [removing, setRemoving] = useState<Row | null>(null);
  const saved = () => {
    setEditing(null);
    setRemoving(null);
    void reload();
  };
  return (
    <div>
      <PageHead title="Expenses" about="Money spent and paid at once: groceries, gas, salaries, rent.">
        <button
          className={btn.plain}
          onClick={() => (data?.rows.length ? downloadCsv(`expenses-${todayKey()}.csv`, data.rows.map((r) => ({ Date: r.date, Category: name(r.accountId), Vendor: r.vendor, Reference: r.reference ?? "", Notes: r.notes ?? "", "Paid From": name(r.paidFromId), GST: r.taxAmount / 100, Amount: r.amount / 100 }))) : toast.error("Nothing to export"))}
        >
          <Download className="h-4 w-4" /> Export
        </button>
        <button onClick={() => setEditing("new")} className={btn.primary}>
          <Plus className="h-4 w-4" /> New Expense
        </button>
      </PageHead>
      <div className="mt-5 flex flex-wrap items-center gap-2">
        <SearchBox value={q} onChange={setQ} placeholder="Vendor, reference or note" />
        <PeriodPicker value={period} onChange={setPeriod} allowAll />
        <div className="w-full sm:w-56">
          <AccountSelect accounts={accounts} value={account} onChange={setAccount} filter={isCost} placeholder="All Categories" label="Category" />
        </div>
        <div className="ml-auto text-sm text-muted-foreground">
          Total: <strong className="text-base text-foreground tabular-nums">{data ? rs(data.total) : "—"}</strong>
        </div>
      </div>
      {data && data.count > data.rows.length && <Notice>Showing the latest {data.rows.length} of {data.count}. Choose a shorter period to see the rest.</Notice>}
      <DataTable
        rows={data?.rows}
        loading={loading}
        error={error}
        rowKey={(r) => r.id}
        onRow={setEditing}
        empty="No expenses here yet. Add the first one with New Expense."
        columns={[
          { label: "Date", cell: (r) => dmy(r.date), className: "whitespace-nowrap text-muted-foreground" },
          { label: "Category", cell: (r) => <button onClick={() => setEditing(r)} className="text-left font-medium text-forest hover:underline">{name(r.accountId)}</button> },
          { label: "Vendor", cell: (r) => r.vendor || <span className="text-muted-foreground">—</span> },
          { label: "Notes", cell: (r) => <span className="line-clamp-1">{[r.reference, r.notes].filter(Boolean).join(" · ")}</span>, className: "hidden text-muted-foreground lg:table-cell" },
          { label: "Paid From", cell: (r) => name(r.paidFromId), className: "hidden text-muted-foreground lg:table-cell" },
          { label: "_Receipt", cell: (r) => r.receiptUrl && <a href={r.receiptUrl} target="_blank" rel="noreferrer" className={btn.icon} aria-label="View Receipt"><Paperclip className="h-4 w-4" /></a>, className: "w-12 py-1!" },
          { label: "Amount", cell: (r) => <span className="font-medium">{rs(r.amount)}</span>, right: true },
        ]}
        card={(r) => <CardRow title={name(r.accountId)} amount={rs(r.amount)} meta={[dmy(r.date), r.vendor, r.notes].filter(Boolean).join(" · ")} />}
      />
      {editing && <ExpenseForm row={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={saved} onDelete={(r) => { setEditing(null); setRemoving(r); }} />}
      {removing && (
        <ConfirmDelete title="Delete This Expense?" action={async () => { await api(`expenses/${removing.id}`, "DELETE"); return "Expense deleted"; }} onClose={() => setRemoving(null)} onDone={saved}>
          {rs(removing.amount)} for {name(removing.accountId)} on {dmy(removing.date)} will be taken out of the books. A copy stays in Audit.
        </ConfirmDelete>
      )}
    </div>
  );
}

function ExpenseForm({ row, onClose, onSaved, onDelete }: { row: Row | null; onClose: () => void; onSaved: () => void; onDelete: (r: Row) => void }) {
  const accounts = useAccounts();
  const [date, setDate] = useState(row?.date ?? todayKey());
  const [accountId, setAccountId] = useState(row?.accountId ?? "");
  const [paidFrom, setPaidFrom] = useState(row?.paidFromId ?? "");
  const [vendorId, setVendorId] = useState(row?.vendorId ?? "");
  const [amount, setAmount] = useState(row ? String(row.amount / 100) : "");
  const [tax, setTax] = useState(row?.taxAmount ? String(row.taxAmount / 100) : "");
  const [reference, setReference] = useState(row?.reference ?? "");
  const [notes, setNotes] = useState(row?.notes ?? "");
  const [receiptUrl, setReceiptUrl] = useState<string | null>(row?.receiptUrl ?? null);
  const paidFromId = paidFrom || accounts.find((a) => a.key === "cash")?.id || "";
  return (
    <FormModal
      title={row ? "Edit Expense" : "New Expense"}
      submit="Save Expense"
      onClose={onClose}
      onSaved={onSaved}
      footer={row && <button type="button" onClick={() => onDelete(row)} className={`${btn.plain} text-destructive`}><Trash2 className="h-4 w-4" /> Delete</button>}
      save={async () => {
        await api(row ? `expenses/${row.id}` : "expenses", row ? "PATCH" : "POST", { date, accountId, paidFromId, vendorId, amount: Number(amount), taxAmount: Number(tax) || 0, reference, notes, receiptUrl });
        return "Expense saved";
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Date">
          <Input type="date" value={date} max={todayKey()} onChange={(e) => setDate(e.target.value)} required />
        </Field>
        <Field label="Category">
          <AccountSelect accounts={accounts} value={accountId} onChange={setAccountId} filter={isCost} placeholder="What was it for?" />
        </Field>
        <Field label="Amount Paid">
          <AmountInput value={amount} onChange={setAmount} required />
        </Field>
        <Field label="Paid From">
          <AccountSelect accounts={accounts} value={paidFromId} onChange={setPaidFrom} filter={(a) => a.isMoney} />
        </Field>
        <Field label="Vendor (Optional)">
          <VendorSelect value={vendorId} onChange={setVendorId} />
        </Field>
        <Field label="GST Included (Optional)">
          <AmountInput value={tax} onChange={setTax} placeholder="0" />
        </Field>
        <Field label="Reference (Optional)">
          <Input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={80} placeholder="Bill or UPI number" />
        </Field>
        <Attach url={receiptUrl} onChange={setReceiptUrl} />
        <Field label="Notes (Optional)" className="sm:col-span-2">
          <Input value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} />
        </Field>
      </div>
    </FormModal>
  );
}
