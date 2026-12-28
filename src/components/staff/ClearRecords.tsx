"use client";

import { useState } from "react";
import { Loader2, Trash2 } from "lucide-react";
import { inr } from "@/lib/utils";
import { Modal } from "@/components/staff/Modal";
import { api, btn, Field, Input, Notice, useApi } from "@/components/staff/accounting/ui";

type Group = "orders" | "customers" | "chats" | "complaints" | "campaigns" | "accounting";
type Info = { asOf: string; counts: Record<Group, number>; paid: { id: string; invoiceNo: string | null; customerName: string; total: number }[]; members: number };
type Result = { removed: Partial<Record<Group, number>>; kept: string[]; more: boolean };

const LABEL: Record<Group, [string, string]> = {
  orders: ["Orders", "With their invoices, payments and order updates"],
  customers: ["Customers", "With their CRM calls, notes and past memberships"],
  chats: ["WhatsApp Chats", "Every conversation in the inbox"],
  complaints: ["Complaints", "Every support ticket and its replies"],
  campaigns: ["Bulk Messages", "Campaigns and their reports. People who said STOP stay opted out"],
  accounting: ["Accounting Entries", "Expenses, bills and manual journals"],
};
const KEYS = Object.keys(LABEL) as Group[];

/** Wipes trial records before going live. */
export function ClearRecords() {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-2xl border border-destructive/30 bg-card p-5 lg:col-span-2">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0 flex-1 basis-64">
          <h2 className="font-medium text-foreground">Clear Records</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">Delete trial orders, customers and chats before going live. Your menu, website, settings, staff and coupons stay.</p>
        </div>
        <button onClick={() => setOpen(true)} className="inline-flex items-center gap-2 rounded-lg border border-destructive/40 px-4 py-2.5 text-sm font-medium text-destructive hover:bg-destructive/5">
          <Trash2 className="h-4 w-4" /> Choose What To Delete
        </button>
      </div>
      {open && <ClearDialog onClose={() => setOpen(false)} />}
    </div>
  );
}

function ClearDialog({ onClose }: { onClose: () => void }) {
  const { data, error: loadError } = useApi<Info>("/api/admin/records");
  const [picked, setPicked] = useState<Group[]>([]);
  const [paidHandled, setPaidHandled] = useState(false);
  const [restock, setRestock] = useState(true);
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const toggle = (g: Group) => setPicked((p) => (p.includes(g) ? p.filter((x) => x !== g) : [...p, g]));

  async function run(e: React.FormEvent) {
    e.preventDefault();
    if (!data) return;
    setBusy(true);
    setError(null);
    let orders = 0;
    try {
      for (;;) {
        const r = await api<Result>("/api/admin/records", "POST", { groups: picked, confirm, asOf: data.asOf, paidHandled, restock });
        orders += r.removed.orders ?? 0;
        if (r.more && r.removed.orders) continue;
        setResult({ ...r, removed: { ...r.removed, ...(picked.includes("orders") ? { orders } : {}) } });
        break;
      }
    } catch (err) {
      setError(`${err instanceof Error ? err.message : "Could not finish."}${orders ? ` ${orders} orders were already deleted.` : ""}`);
    } finally {
      setBusy(false);
    }
  }

  if (result)
    return (
      <Modal title="Records Cleared" onClose={onClose}>
        <ul className="space-y-1 text-sm">
          {KEYS.filter((k) => result.removed[k] !== undefined).map((k) => (
            <li key={k} className="flex justify-between gap-4">
              <span>{LABEL[k][0]}</span> <span className="tabular-nums">{result.removed[k]} deleted</span>
            </li>
          ))}
        </ul>
        {result.kept.length > 0 && (
          <Notice>
            <p className="font-medium">These were kept:</p>
            <ul className="mt-1 max-h-48 space-y-1 overflow-y-auto">
              {result.kept.map((k) => (
                <li key={k}>{k}</li>
              ))}
            </ul>
          </Notice>
        )}
        <div className="mt-6 flex justify-end">
          <button onClick={onClose} className={btn.primary}>
            Done
          </button>
        </div>
      </Modal>
    );

  const paid = picked.includes("orders") && data ? data.paid : [];
  return (
    <Modal title="Clear Records" onClose={onClose} busy={busy}>
      {loadError && <Notice tone="bad">{loadError}</Notice>}
      {!data ? (
        !loadError && <div className="h-64 animate-pulse rounded-xl bg-muted" />
      ) : (
        <form onSubmit={run}>
          <p className="text-sm text-foreground/80">Tick what to delete. This can&apos;t be undone, so export anything you want to keep first.</p>
          <div className="mt-3 divide-y divide-border rounded-xl border border-border">
            {KEYS.map((k) => (
              <label key={k} className="flex items-start gap-3 px-4 py-3 text-sm">
                <input type="checkbox" checked={picked.includes(k)} onChange={() => toggle(k)} className="mt-0.5 h-4 w-4 accent-[var(--destructive)]" />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium text-foreground">{LABEL[k][0]}</span>
                  <span className="block text-muted-foreground">{LABEL[k][1]}</span>
                </span>
                <span className="tabular-nums text-muted-foreground">{data.counts[k]}</span>
              </label>
            ))}
          </div>
          {picked.includes("orders") && (
            <label className="mt-4 flex items-center gap-2.5 text-sm">
              <input type="checkbox" checked={restock} onChange={(e) => setRestock(e.target.checked)} className="h-4 w-4 accent-[var(--forest)]" /> Put The Dishes Back In Stock
            </label>
          )}
          {picked.includes("customers") && !picked.includes("orders") && <Notice>Customers who have orders are kept unless you delete the orders too.</Notice>}
          {picked.includes("customers") && data.members > 0 && <Notice>{data.members === 1 ? "1 customer has" : `${data.members} customers have`} a running membership and will be kept. Cancel it first if it was a trial.</Notice>}
          {paid.length > 0 && (
            <Notice>
              <p>These orders were paid online with no refund recorded. They are kept unless you tick the box below. Deleting them does not return the money.</p>
              <ul className="mt-2 max-h-32 space-y-0.5 overflow-y-auto tabular-nums">
                {paid.map((p) => (
                  <li key={p.id}>
                    {p.invoiceNo ?? `#${p.id.slice(-6).toUpperCase()}`} · {p.customerName} · {inr(p.total)}
                  </li>
                ))}
              </ul>
              <label className="mt-3 flex items-start gap-2.5">
                <input type="checkbox" checked={paidHandled} onChange={(e) => setPaidHandled(e.target.checked)} className="mt-0.5 h-4 w-4 accent-[var(--destructive)]" />
                <span>Delete these too. I have dealt with the money in the payment gateway.</span>
              </label>
            </Notice>
          )}
          <Field label="Type DELETE To Confirm" className="mt-4">
            <Input value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" autoCapitalize="characters" />
          </Field>
          {error && <p role="alert" className="mt-4 text-sm text-destructive">{error}</p>}
          <div className="mt-6 flex justify-end gap-2">
            <button type="button" onClick={onClose} disabled={busy} className={btn.plain}>
              Cancel
            </button>
            <button type="submit" disabled={busy || !picked.length || confirm !== "DELETE"} className={btn.danger}>
              {busy && <Loader2 className="h-4 w-4 animate-spin" />} {busy ? "Deleting…" : "Delete For Good"}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
