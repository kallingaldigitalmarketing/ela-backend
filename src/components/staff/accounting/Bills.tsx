"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { HandCoins, Paperclip, Pencil, Plus, Trash2 } from "lucide-react";
import { Modal } from "@/components/staff/Modal";
import { Attach } from "./Attach";
import { VendorSelect } from "./Vendors";
import { AccountSelect, AmountInput, api, btn, CardRow, ConfirmDelete, control, DataTable, dmy, Field, Figures, FormModal, Input, isCost, PageHead, rs, SearchBox, Select, StatusPill, todayKey, useAccounts, useApi } from "./ui";

type Bill = {
  id: string; billNo: string; vendorId: string; vendor: string; date: string; dueDate: string; total: number; taxAmount: number; notes: string | null; receiptUrl: string | null; paid: number; balance: number; status: string;
  lines: { id: string; accountId: string; account: string; description: string; amount: number }[];
  payments: { id: string; date: string; amount: number; account: string; reference: string | null }[];
};
type List = { rows: Bill[]; summary: { total: number; payable: number; overdue: number } };

export function Bills() {
  const params = useSearchParams();
  const [status, setStatus] = useState(params.get("status") ?? "");
  const [q, setQ] = useState("");
  const { data, loading, error, reload } = useApi<List>(`bills?status=${status}&q=${encodeURIComponent(q)}`, 200);
  const [openId, setOpenId] = useState<string | null>(null);
  const [mode, setMode] = useState<{ kind: "edit" | "pay" | "delete"; bill: Bill } | { kind: "new" } | null>(params.get("new") === "1" ? { kind: "new" } : null);
  const [unpay, setUnpay] = useState<Bill["payments"][number] | null>(null);
  const open = data?.rows.find((b) => b.id === openId);
  const done = () => {
    setMode(null);
    setUnpay(null);
    void reload();
  };
  const s = data?.summary;
  return (
    <div>
      <PageHead title="Bills" about="Vendor bills to pay now or later. For something already paid, use Expenses.">
        <button onClick={() => setMode({ kind: "new" })} className={btn.primary}>
          <Plus className="h-4 w-4" /> New Bill
        </button>
      </PageHead>
      <Figures items={[{ label: "Total Billed", value: s ? rs(s.total) : "—" }, { label: "Payable", value: s ? rs(s.payable) : "—" }, { label: "Overdue", value: s ? rs(s.overdue) : "—", tone: s && s.overdue > 0 ? "bad" : undefined }]} />
      <div className="mt-5 flex flex-wrap items-center gap-2">
        <SearchBox value={q} onChange={setQ} placeholder="Bill number or vendor" />
        <Select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status" className="w-auto! bg-card">
          <option value="">All Statuses</option>
          <option value="OPEN">Not Fully Paid</option>
          <option value="OVERDUE">Overdue</option>
          <option value="PAID">Paid</option>
        </Select>
      </div>
      <DataTable
        rows={data?.rows}
        loading={loading}
        error={error}
        rowKey={(b) => b.id}
        onRow={(b) => setOpenId(b.id)}
        empty="No bills here yet."
        columns={[
          { label: "Date", cell: (b) => dmy(b.date), className: "whitespace-nowrap text-muted-foreground" },
          { label: "Bill Number", cell: (b) => <button onClick={() => setOpenId(b.id)} className="font-medium text-forest hover:underline">{b.billNo}</button> },
          { label: "Vendor", cell: (b) => b.vendor },
          { label: "Status", cell: (b) => <StatusPill status={b.status} /> },
          { label: "Due Date", cell: (b) => dmy(b.dueDate), className: "whitespace-nowrap text-muted-foreground" },
          { label: "Amount", cell: (b) => rs(b.total), right: true },
          { label: "Balance Due", cell: (b) => (b.balance ? <span className="font-medium">{rs(b.balance)}</span> : "—"), right: true },
        ]}
        card={(b) => <CardRow title={b.vendor} amount={rs(b.total)} meta={`${b.billNo} · Due ${dmy(b.dueDate)}${b.balance ? ` · ${rs(b.balance)} due` : ""}`} side={<StatusPill status={b.status} />} />}
      />

      {open && !mode && !unpay && (
        <Modal title={`Bill ${open.billNo}`} onClose={() => setOpenId(null)}>
          <div className="flex flex-wrap items-center gap-2">
            {open.balance > 0 && <button onClick={() => setMode({ kind: "pay", bill: open })} className={btn.primary}><HandCoins className="h-4 w-4" /> Record Payment</button>}
            <button onClick={() => setMode({ kind: "edit", bill: open })} className={btn.plain}><Pencil className="h-4 w-4" /> Edit</button>
            <button onClick={() => setMode({ kind: "delete", bill: open })} className={`${btn.plain} text-destructive`}><Trash2 className="h-4 w-4" /> Delete</button>
            {open.receiptUrl && <a href={open.receiptUrl} target="_blank" rel="noreferrer" className={btn.plain}><Paperclip className="h-4 w-4" /> Attachment</a>}
            <span className="ml-auto"><StatusPill status={open.status} /></span>
          </div>
          <div className="mt-5 text-sm">
            <div className="font-medium">{open.vendor}</div>
            <div className="text-muted-foreground">Dated {dmy(open.date)} · Due {dmy(open.dueDate)}</div>
            {open.notes && <div className="mt-1 text-muted-foreground">{open.notes}</div>}
          </div>
          <ul className="mt-4 divide-y divide-border/70 border-y border-border text-sm">
            {open.lines.map((l) => (
              <li key={l.id} className="flex justify-between gap-4 py-2">
                <span>{l.account}{l.description && <span className="text-muted-foreground"> · {l.description}</span>}</span>
                <span className="tabular-nums">{rs(l.amount)}</span>
              </li>
            ))}
            {open.taxAmount > 0 && <li className="flex justify-between py-2 text-muted-foreground"><span>GST</span><span className="tabular-nums">{rs(open.taxAmount)}</span></li>}
          </ul>
          <dl className="ml-auto mt-3 grid max-w-60 grid-cols-2 gap-y-1 text-sm">
            <dt>Total</dt><dd className="text-right font-medium tabular-nums">{rs(open.total)}</dd>
            <dt className="text-muted-foreground">Paid</dt><dd className="text-right tabular-nums text-muted-foreground">{rs(open.paid)}</dd>
            <dt className="font-semibold">Balance Due</dt><dd className="text-right font-semibold tabular-nums">{rs(open.balance)}</dd>
          </dl>
          {open.payments.length > 0 && (
            <>
              <h3 className="mt-5 font-serif text-lg">Payments Made</h3>
              <ul className="divide-y divide-border/70 text-sm">
                {open.payments.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-3 py-1.5">
                    <span>{[dmy(p.date), p.account, p.reference].filter(Boolean).join(" · ")}</span>
                    <span className="flex items-center gap-1 tabular-nums">{rs(p.amount)}<button onClick={() => setUnpay(p)} className={btn.icon} aria-label="Delete Payment"><Trash2 className="h-4 w-4" /></button></span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Modal>
      )}
      {(mode?.kind === "new" || mode?.kind === "edit") && <BillForm bill={mode.kind === "edit" ? mode.bill : null} onClose={() => setMode(null)} onSaved={done} />}
      {mode?.kind === "pay" && <PayBill bill={mode.bill} onClose={() => setMode(null)} onSaved={done} />}
      {mode?.kind === "delete" && (
        <ConfirmDelete title={`Delete Bill ${mode.bill.billNo}?`} action={async () => { await api(`bills/${mode.bill.id}`, "DELETE"); return "Bill deleted"; }} onClose={() => setMode(null)} onDone={() => { setOpenId(null); done(); }}>
          The bill of {rs(mode.bill.total)} from {mode.bill.vendor} will be taken out of the books. A copy stays in Audit.
        </ConfirmDelete>
      )}
      {unpay && (
        <ConfirmDelete title="Delete This Payment?" action={async () => { await api(`bill-payments/${unpay.id}`, "DELETE"); return "Payment deleted"; }} onClose={() => setUnpay(null)} onDone={done}>
          {rs(unpay.amount)} paid on {dmy(unpay.date)} will be taken out of the books, and the bill will be owed again.
        </ConfirmDelete>
      )}
    </div>
  );
}

function PayBill({ bill, onClose, onSaved }: { bill: Bill; onClose: () => void; onSaved: () => void }) {
  const accounts = useAccounts();
  const [amount, setAmount] = useState(String(bill.balance / 100));
  const [date, setDate] = useState(todayKey());
  const [from, setFrom] = useState("");
  const [reference, setReference] = useState("");
  const accountId = from || accounts.find((a) => a.key === "bank")?.id || "";
  return (
    <FormModal title="Record Payment" submit="Save Payment" onClose={onClose} onSaved={onSaved} save={async () => { await api(`bills/${bill.id}/payments`, "POST", { amount: Number(amount), date, accountId, reference }); return "Payment recorded"; }}>
      <p className="rounded-lg bg-muted/60 px-4 py-3 text-sm">{bill.vendor} · {bill.billNo} · <strong>{rs(bill.balance)}</strong> due</p>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <Field label="Amount Paid"><AmountInput value={amount} onChange={setAmount} required /></Field>
        <Field label="Payment Date"><Input type="date" value={date} max={todayKey()} onChange={(e) => setDate(e.target.value)} required /></Field>
        <Field label="Paid From"><AccountSelect accounts={accounts} value={accountId} onChange={setFrom} filter={(a) => a.isMoney} /></Field>
        <Field label="Reference (Optional)"><Input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={80} /></Field>
      </div>
    </FormModal>
  );
}

function BillForm({ bill, onClose, onSaved }: { bill: Bill | null; onClose: () => void; onSaved: () => void }) {
  const accounts = useAccounts();
  const [vendorId, setVendorId] = useState(bill?.vendorId ?? "");
  const [billNo, setBillNo] = useState(bill?.billNo ?? "");
  const [date, setDate] = useState(bill?.date ?? todayKey());
  const [dueDate, setDueDate] = useState(bill?.dueDate ?? todayKey());
  const [tax, setTax] = useState(bill?.taxAmount ? String(bill.taxAmount / 100) : "");
  const [notes, setNotes] = useState(bill?.notes ?? "");
  const [receiptUrl, setReceiptUrl] = useState<string | null>(bill?.receiptUrl ?? null);
  const [lines, setLines] = useState(bill?.lines.map((l) => ({ accountId: l.accountId, description: l.description, amount: String(l.amount / 100) })) ?? [{ accountId: "", description: "", amount: "" }]);
  const set = (k: number, patch: Partial<(typeof lines)[number]>) => setLines(lines.map((l, i) => (i === k ? { ...l, ...patch } : l)));
  const total = Math.round((lines.reduce((n, l) => n + (Number(l.amount) || 0), 0) + (Number(tax) || 0)) * 100);
  return (
    <FormModal
      title={bill ? "Edit Bill" : "New Bill"}
      size="lg"
      submit="Save Bill"
      onClose={onClose}
      onSaved={onSaved}
      save={async () => {
        await api(bill ? `bills/${bill.id}` : "bills", bill ? "PATCH" : "POST", { vendorId, billNo, date, dueDate, taxAmount: Number(tax) || 0, notes, receiptUrl, lines: lines.filter((l) => l.accountId || l.amount || l.description).map((l) => ({ ...l, amount: Number(l.amount) })) });
        return "Bill saved";
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-[1.7fr_1fr_1fr_1fr]">
        <Field label="Vendor"><VendorSelect value={vendorId} onChange={setVendorId} required /></Field>
        <Field label="Bill Number"><Input value={billNo} onChange={(e) => setBillNo(e.target.value)} required maxLength={60} /></Field>
        <Field label="Bill Date"><Input type="date" value={date} max={todayKey()} onChange={(e) => { setDate(e.target.value); if (dueDate < e.target.value) setDueDate(e.target.value); }} required /></Field>
        <Field label="Due Date"><Input type="date" value={dueDate} min={date} onChange={(e) => setDueDate(e.target.value)} required /></Field>
      </div>
      <div className="mt-5 space-y-2">
        <div className="text-sm text-muted-foreground">Lines (Before GST)</div>
        {lines.map((l, k) => (
          <div key={k} className="grid grid-cols-[1fr_auto] gap-2 border-b border-border/60 pb-2 sm:grid-cols-[14rem_1fr_9rem_auto] sm:border-0 sm:pb-0">
            <div className="col-span-2 sm:col-span-1"><AccountSelect accounts={accounts} value={l.accountId} onChange={(v) => set(k, { accountId: v })} filter={isCost} label="Account" /></div>
            <input value={l.description} onChange={(e) => set(k, { description: e.target.value })} placeholder="Description" aria-label="Description" maxLength={200} className={`${control} col-span-2 sm:col-span-1`} />
            <AmountInput value={l.amount} onChange={(v) => set(k, { amount: v })} aria-label="Amount" />
            <button type="button" disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, i) => i !== k))} className={btn.icon} aria-label="Remove Line"><Trash2 className="h-4 w-4" /></button>
          </div>
        ))}
        <button type="button" onClick={() => setLines([...lines, { accountId: "", description: "", amount: "" }])} className="inline-flex items-center gap-1.5 text-sm font-medium text-forest hover:underline"><Plus className="h-4 w-4" /> Add Line</button>
      </div>
      <div className="mt-5 grid gap-4 border-t border-border pt-4 sm:grid-cols-3">
        <Field label="Notes (Optional)"><Input value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} /></Field>
        <Attach url={receiptUrl} onChange={setReceiptUrl} />
        <Field label="GST (Optional)"><AmountInput value={tax} onChange={setTax} placeholder="0" /></Field>
      </div>
      <div className="mt-4 text-right text-lg font-semibold tabular-nums">Total {rs(total)}</div>
    </FormModal>
  );
}
