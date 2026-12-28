"use client";

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowRightLeft, Plus } from "lucide-react";
import { AccountForm } from "./Chart";
import { AccountSelect, AmountInput, api, btn, CardRow, DataTable, dmy, Field, FormModal, Input, PageHead, PeriodPicker, periodOf, periodQuery, rs, todayKey, useAccounts, useApi, type Period } from "./ui";

type Bank = { id: string; key: string | null; name: string; description: string | null; balance: number };
type Tx = { date: string; label: string; ref: string; party: string; note: string; against: string; debit: number; credit: number; balance: number; sourceId: string };
type Data = { accounts: Bank[]; transactions?: { opening: number; closing: number; rows: Tx[] } };

export function Banking() {
  const params = useSearchParams();
  const router = useRouter();
  const account = params.get("account") ?? "acc_cash";
  const [period, setPeriod] = useState<Period>({ preset: "month", ...periodOf("month") });
  const { data, loading, error, reload } = useApi<Data>(`banking?account=${account}${periodQuery(period)}`);
  const [transfer, setTransfer] = useState(false);
  const [adding, setAdding] = useState(false);
  const current = data?.accounts.find((a) => a.id === account);
  const rows = data?.transactions ? data.transactions.rows.map((r, i) => ({ ...r, i })).reverse() : undefined;
  return (
    <div>
      <PageHead title="Banking" about="Cash, bank and payment gateway balances.">
        <button onClick={() => setAdding(true)} className={btn.plain}><Plus className="h-4 w-4" /> New Account</button>
        <button onClick={() => setTransfer(true)} className={btn.primary}><ArrowRightLeft className="h-4 w-4" /> Transfer Money</button>
      </PageHead>
      <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {(data?.accounts ?? []).map((a) => (
          <button key={a.id} onClick={() => router.replace(`/admin/accounts/banking?account=${a.id}`, { scroll: false })} aria-pressed={a.id === account} className={`rounded-xl border bg-card px-5 py-4 text-left ${a.id === account ? "border-forest ring-1 ring-forest" : "border-border hover:border-forest/40"}`}>
            <span className="block text-sm text-muted-foreground">{a.name}</span>
            <span className={`block text-2xl font-semibold tabular-nums ${a.balance < 0 ? "text-destructive" : ""}`}>{rs(a.balance)}</span>
          </button>
        ))}
      </div>
      {current?.key === "gateway" && <p className="mt-3 text-sm text-muted-foreground">Online payments wait here until Cashfree or Razorpay pays them out. When a payout reaches your bank, record it with Transfer Money, including the fee they kept.</p>}
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-serif text-xl">{current?.name ?? "Transactions"}</h2>
        <PeriodPicker value={period} onChange={setPeriod} allowAll />
      </div>
      <DataTable
        rows={rows}
        loading={loading}
        error={error}
        rowKey={(r) => String(r.i)}
        empty="No transactions in this period."
        columns={[
          { label: "Date", cell: (r) => dmy(r.date), className: "whitespace-nowrap text-muted-foreground" },
          { label: "Details", cell: (r) => <><span className="font-medium">{r.party || r.note || r.ref}</span><span className="block text-xs text-muted-foreground">{r.label} · {r.ref}</span></> },
          { label: "Other Account", cell: (r) => r.against, className: "hidden text-muted-foreground lg:table-cell" },
          { label: "Money In", cell: (r) => (r.debit ? rs(r.debit) : ""), right: true },
          { label: "Money Out", cell: (r) => (r.credit ? rs(r.credit) : ""), right: true },
          { label: "Balance", cell: (r) => rs(r.balance), right: true },
        ]}
        card={(r) => <CardRow title={r.party || r.note || r.ref} amount={<span className={r.credit ? "" : "text-forest"}>{r.credit ? `−${rs(r.credit)}` : `+${rs(r.debit)}`}</span>} meta={`${dmy(r.date)} · ${r.label} · ${r.ref}`} side={<span className="text-xs text-muted-foreground">{rs(r.balance)}</span>} />}
      />
      {data?.transactions && data.transactions.rows.length > 0 && <p className="mt-3 text-right text-sm text-muted-foreground">Opening {rs(data.transactions.opening)} · Closing <strong className="text-foreground">{rs(data.transactions.closing)}</strong></p>}
      {transfer && <TransferForm from={account} onClose={() => setTransfer(false)} onSaved={() => { setTransfer(false); void reload(); }} />}
      {adding && <AccountForm row={null} bank onClose={() => setAdding(false)} onSaved={() => { setAdding(false); void reload(); }} />}
    </div>
  );
}

function TransferForm({ from, onClose, onSaved }: { from: string; onClose: () => void; onSaved: () => void }) {
  const accounts = useAccounts();
  const [fromId, setFrom] = useState(from);
  const [toId, setTo] = useState(from === "acc_bank" ? "" : "acc_bank");
  const [amount, setAmount] = useState("");
  const [fee, setFee] = useState("");
  const [date, setDate] = useState(todayKey());
  const [reference, setReference] = useState("");
  const arrives = Math.round(((Number(amount) || 0) - (Number(fee) || 0)) * 100);
  return (
    <FormModal title="Transfer Money" submit="Save Transfer" onClose={onClose} onSaved={onSaved} save={async () => { await api("transfers", "POST", { fromId, toId, amount: Number(amount), fee: Number(fee) || 0, date, reference }); return "Transfer recorded"; }}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="From"><AccountSelect accounts={accounts} value={fromId} onChange={setFrom} filter={(a) => a.isMoney} /></Field>
        <Field label="To"><AccountSelect accounts={accounts} value={toId} onChange={setTo} filter={(a) => a.isMoney} /></Field>
        <Field label="Amount"><AmountInput value={amount} onChange={setAmount} required /></Field>
        <Field label="Fee Kept By Bank Or Gateway" hint="Goes to Bank & Gateway Charges."><AmountInput value={fee} onChange={setFee} placeholder="0" /></Field>
        <Field label="Date"><Input type="date" value={date} max={todayKey()} onChange={(e) => setDate(e.target.value)} required /></Field>
        <Field label="Reference (Optional)"><Input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={80} placeholder="Settlement or UTR number" /></Field>
      </div>
      {arrives > 0 && <p className="mt-4 text-sm text-muted-foreground">{rs(arrives)} arrives in the second account.</p>}
    </FormModal>
  );
}
