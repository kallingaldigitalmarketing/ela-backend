"use client";

import { useState } from "react";
import Link from "next/link";
import { Lock, Pencil, Plus, Trash2 } from "lucide-react";
import type { AccountType } from "@/lib/accounting/ledger";
import { api, btn, ConfirmDelete, Field, FormModal, Input, Notice, PageHead, rs, Select, TYPE_LABEL, useApi } from "./ui";

type Row = { id: string; key: string | null; code: string; name: string; type: AccountType; isMoney: boolean; active: boolean; description: string | null; balance: number; used: boolean };

export function ChartOfAccounts() {
  const { data, error, reload } = useApi<{ accounts: Row[] }>("chart");
  const [editing, setEditing] = useState<Row | "new" | null>(null);
  const [removing, setRemoving] = useState<Row | null>(null);
  const done = () => {
    setEditing(null);
    setRemoving(null);
    void reload();
  };
  return (
    <div>
      <PageHead title="Chart Of Accounts" about="Every account in the books. Accounts with a lock are used by the software and can be renamed, not removed.">
        <button onClick={() => setEditing("new")} className={btn.primary}><Plus className="h-4 w-4" /> New Account</button>
      </PageHead>
      {error && <Notice tone="bad">{error}</Notice>}
      {!data && !error && <div className="mt-6 h-96 animate-pulse rounded-xl border border-border bg-card" />}
      {data && (
        <div className="mt-6 overflow-hidden rounded-xl border border-border bg-card">
          {(Object.keys(TYPE_LABEL) as AccountType[]).map((t) => (
            <section key={t}>
              <h2 className="border-b border-border bg-muted/50 px-4 py-2 font-sans text-sm font-semibold sm:px-5">{TYPE_LABEL[t]}</h2>
              <ul>
                {data.accounts.filter((a) => a.type === t).map((a) => (
                  <li key={a.id} className={`flex items-center gap-3 border-b border-border/70 px-4 py-1.5 text-sm sm:px-5 ${a.active ? "" : "opacity-55"}`}>
                    <span className="w-12 shrink-0 tabular-nums text-muted-foreground">{a.code}</span>
                    <span className="min-w-0 flex-1">
                      <Link href={`/admin/accounts/reports/account-transactions?account=${a.id}`} className="font-medium hover:underline">{a.name}</Link>
                      {a.key && <Lock className="ml-1.5 inline h-3 w-3 text-muted-foreground" aria-label="Used By The Software" />}
                      {!a.active && <span className="ml-2 text-xs">Switched Off</span>}
                      {a.description && <span className="hidden text-xs text-muted-foreground lg:block">{a.description}</span>}
                    </span>
                    <span className="tabular-nums">{rs(a.balance)}</span>
                    <button onClick={() => setEditing(a)} className={btn.icon} aria-label={`Edit ${a.name}`}><Pencil className="h-4 w-4" /></button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
      {editing && <AccountForm row={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={done} onDelete={(r) => { setEditing(null); setRemoving(r); }} />}
      {removing && (
        <ConfirmDelete title={`Delete ${removing.name}?`} action={async () => { await api(`chart/${removing.id}`, "DELETE"); return "Account deleted"; }} onClose={() => setRemoving(null)} onDone={done}>
          This account has no transactions, so nothing else changes.
        </ConfirmDelete>
      )}
    </div>
  );
}

export function AccountForm({ row, bank, onClose, onSaved, onDelete }: { row: Row | null; bank?: boolean; onClose: () => void; onSaved: () => void; onDelete?: (r: Row) => void }) {
  const [v, setV] = useState({ code: row?.code ?? "", name: row?.name ?? "", description: row?.description ?? "", type: row?.type ?? ((bank ? "ASSET" : "EXPENSE") as AccountType), isMoney: row?.isMoney ?? !!bank, active: row?.active ?? true });
  return (
    <FormModal
      title={row ? "Edit Account" : bank ? "New Bank Or Cash Account" : "New Account"}
      size="sm"
      submit="Save Account"
      onClose={onClose}
      onSaved={onSaved}
      footer={row && !row.key && !row.used && onDelete && <button type="button" onClick={() => onDelete(row)} className={`${btn.plain} text-destructive`}><Trash2 className="h-4 w-4" /> Delete</button>}
      save={async () => {
        await api(row ? `chart/${row.id}` : "chart", row ? "PATCH" : "POST", v);
        return "Account saved";
      }}
    >
      <div className="space-y-4">
        {!row && !bank && (
          <Field label="Type">
            <Select value={v.type} onChange={(e) => setV({ ...v, type: e.target.value as AccountType, isMoney: false })}>
              {(Object.keys(TYPE_LABEL) as AccountType[]).map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}
            </Select>
          </Field>
        )}
        <Field label="Name"><Input value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} required maxLength={80} /></Field>
        <Field label="Code" hint="Sets the order in lists, e.g. 6040."><Input value={v.code} onChange={(e) => setV({ ...v, code: e.target.value })} required maxLength={12} /></Field>
        <Field label="Description (Optional)"><Input value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} maxLength={200} /></Field>
        {!row && !bank && v.type === "ASSET" && (
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.isMoney} onChange={(e) => setV({ ...v, isMoney: e.target.checked })} className="h-4 w-4 accent-forest" /> This Is A Bank Or Cash Account</label>
        )}
        {row && !row.key && (
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.active} onChange={(e) => setV({ ...v, active: e.target.checked })} className="h-4 w-4 accent-forest" /> In Use</label>
        )}
      </div>
    </FormModal>
  );
}
