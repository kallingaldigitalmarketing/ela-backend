"use client";

import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Modal } from "@/components/staff/Modal";
import { AccountSelect, AmountInput, api, btn, CardRow, ConfirmDelete, DataTable, dmy, Field, FormModal, Input, PageHead, rs, todayKey, useAccounts, useApi } from "./ui";

type Row = { id: string; number: string; kind: "MANUAL" | "TRANSFER"; date: string; reference: string | null; notes: string; total: number; createdBy: string | null; lines: { id: string; debit: number; credit: number; description: string | null; account: { name: string } }[] };

export function Journals() {
  const { data, loading, error, reload } = useApi<{ rows: Row[] }>("journals");
  const [open, setOpen] = useState<Row | null>(null);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<Row | null>(null);
  const done = () => {
    setAdding(false);
    setRemoving(null);
    setOpen(null);
    void reload();
  };
  return (
    <div>
      <PageHead title="Manual Journals" about="Opening balances, owner's money, loans, corrections and transfers.">
        <button onClick={() => setAdding(true)} className={btn.primary}><Plus className="h-4 w-4" /> New Journal</button>
      </PageHead>
      <DataTable
        rows={data?.rows}
        loading={loading}
        error={error}
        rowKey={(r) => r.id}
        onRow={setOpen}
        empty="No journals yet. Start with your opening balances: debit Cash In Hand and Bank Account, credit Opening Balance Equity."
        columns={[
          { label: "Date", cell: (r) => dmy(r.date), className: "whitespace-nowrap text-muted-foreground" },
          { label: "Number", cell: (r) => <button onClick={() => setOpen(r)} className="font-medium text-forest hover:underline">{r.number}</button> },
          { label: "Type", cell: (r) => (r.kind === "TRANSFER" ? "Transfer" : "Journal") },
          { label: "Notes", cell: (r) => <span className="line-clamp-1">{r.notes}</span> },
          { label: "Reference", cell: (r) => r.reference, className: "hidden text-muted-foreground lg:table-cell" },
          { label: "Amount", cell: (r) => rs(r.total), right: true },
        ]}
        card={(r) => <CardRow title={r.notes} amount={rs(r.total)} meta={`${r.number} · ${dmy(r.date)}`} />}
      />
      {open && !removing && (
        <Modal title={`${open.kind === "TRANSFER" ? "Transfer" : "Journal"} ${open.number}`} onClose={() => setOpen(null)}>
          <p className="text-sm">{open.notes}</p>
          <p className="text-sm text-muted-foreground">{[dmy(open.date), open.reference, open.createdBy && `by ${open.createdBy}`].filter(Boolean).join(" · ")}</p>
          <table className="mt-4 w-full text-sm tabular-nums">
            <thead className="border-y border-border text-left text-muted-foreground"><tr><th className="py-2 font-medium">Account</th><th className="py-2 text-right font-medium">Debit</th><th className="py-2 text-right font-medium">Credit</th></tr></thead>
            <tbody>
              {open.lines.map((l) => (
                <tr key={l.id} className="border-b border-border/60"><td className="py-2">{l.account.name}{l.description && <span className="block text-xs text-muted-foreground">{l.description}</span>}</td><td className="py-2 text-right">{l.debit ? rs(l.debit) : ""}</td><td className="py-2 text-right">{l.credit ? rs(l.credit) : ""}</td></tr>
              ))}
              <tr className="font-semibold"><td className="py-2">Total</td><td className="py-2 text-right">{rs(open.total)}</td><td className="py-2 text-right">{rs(open.total)}</td></tr>
            </tbody>
          </table>
          <div className="mt-5"><button onClick={() => setRemoving(open)} className={`${btn.plain} text-destructive`}><Trash2 className="h-4 w-4" /> Delete</button></div>
        </Modal>
      )}
      {adding && <JournalForm onClose={() => setAdding(false)} onSaved={done} />}
      {removing && (
        <ConfirmDelete title={`Delete ${removing.number}?`} action={async () => { await api(`journals/${removing.id}`, "DELETE"); return "Journal deleted"; }} onClose={() => setRemoving(null)} onDone={done}>
          {removing.notes} ({rs(removing.total)}) will be taken out of the books. A copy stays in Audit.
        </ConfirmDelete>
      )}
    </div>
  );
}

function JournalForm({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const accounts = useAccounts();
  const [date, setDate] = useState(todayKey());
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const blank = { accountId: "", debit: "", credit: "" };
  const [lines, setLines] = useState([blank, blank]);
  const set = (k: number, patch: Partial<typeof blank>) => setLines(lines.map((l, i) => (i === k ? { ...l, ...patch } : l)));
  const sum = (k: "debit" | "credit") => Math.round(lines.reduce((n, l) => n + (Number(l[k]) || 0), 0) * 100);
  const gap = sum("debit") - sum("credit");
  return (
    <FormModal
      title="New Journal"
      size="lg"
      submit="Save Journal"
      onClose={onClose}
      onSaved={onSaved}
      save={async () => {
        await api("journals", "POST", { date, reference, notes, lines: lines.filter((l) => l.accountId || l.debit || l.credit).map((l) => ({ accountId: l.accountId, debit: Number(l.debit) || 0, credit: Number(l.credit) || 0 })) });
        return "Journal saved";
      }}
    >
      <div className="grid gap-4 sm:grid-cols-[10rem_1fr_12rem]">
        <Field label="Date"><Input type="date" value={date} max={todayKey()} onChange={(e) => setDate(e.target.value)} required /></Field>
        <Field label="Notes"><Input value={notes} onChange={(e) => setNotes(e.target.value)} required maxLength={500} placeholder="Opening balances" /></Field>
        <Field label="Reference (Optional)"><Input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={80} /></Field>
      </div>
      <div className="mt-5 space-y-2">
        {lines.map((l, k) => (
          <div key={k} className="grid grid-cols-[1fr_1fr_auto] gap-2 border-b border-border/60 pb-2 sm:grid-cols-[1fr_9rem_9rem_auto] sm:border-0 sm:pb-0">
            <div className="col-span-3 sm:col-span-1"><AccountSelect accounts={accounts} value={l.accountId} onChange={(v) => set(k, { accountId: v })} filter={(a) => a.key !== "receivable" && a.key !== "payable"} label="Account" /></div>
            <AmountInput value={l.debit} onChange={(v) => set(k, { debit: v, credit: v ? "" : l.credit })} placeholder="Debit" aria-label="Debit" />
            <AmountInput value={l.credit} onChange={(v) => set(k, { credit: v, debit: v ? "" : l.debit })} placeholder="Credit" aria-label="Credit" />
            <button type="button" disabled={lines.length <= 2} onClick={() => setLines(lines.filter((_, i) => i !== k))} className={btn.icon} aria-label="Remove Line"><Trash2 className="h-4 w-4" /></button>
          </div>
        ))}
        <button type="button" onClick={() => setLines([...lines, blank])} className="inline-flex items-center gap-1.5 text-sm font-medium text-forest hover:underline"><Plus className="h-4 w-4" /> Add Line</button>
      </div>
      <div className="mt-4 flex flex-wrap justify-end gap-x-6 border-t border-border pt-3 text-sm tabular-nums">
        <span>Debits {rs(sum("debit"))}</span>
        <span>Credits {rs(sum("credit"))}</span>
        <span className={`font-semibold ${gap ? "text-destructive" : "text-forest"}`}>{gap ? `${rs(Math.abs(gap))} Out Of Balance` : "Balanced"}</span>
      </div>
    </FormModal>
  );
}
