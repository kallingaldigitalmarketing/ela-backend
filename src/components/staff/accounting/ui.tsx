"use client";

import { useCallback, useEffect, useId, useRef, useState, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from "react";
import { toast } from "sonner";
import { Loader2, Search } from "lucide-react";
import { Modal } from "@/components/staff/Modal";
import type { AccountType } from "@/lib/accounting/ledger";

/** Shared pieces of the accounting, CRM and AI training screens. Accounting amounts arrive in paise. */

export type AccountOption = { id: string; key: string | null; code: string; name: string; type: AccountType; isMoney: boolean };

/** Paise → "₹1,234" (paise shown only when there are some; negatives as −₹50). */
export function rs(paise: number) {
  const n = Math.abs(paise) / 100;
  return `${paise < 0 ? "−" : ""}₹${n.toLocaleString("en-IN", { minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
}
/** Paise → "1,234.00" for table columns, so decimals line up. */
export function amt(paise: number) {
  const s = (Math.abs(paise) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return paise < 0 ? `−${s}` : s;
}
export const dmy = (d: string) => new Date(`${d.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-IN", { timeZone: "UTC", day: "2-digit", month: "short", year: "numeric" });
export const todayKey = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

/** Calls an accounting endpoint, or any other when the address starts with "/". */
export async function api<T = Record<string, unknown>>(path: string, method = "GET", body?: unknown): Promise<T> {
  const res = await fetch(path.startsWith("/") ? path : `/api/admin/accounting/${path}`, { method, cache: "no-store", ...(body !== undefined ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || "Something went wrong. Please try again.");
  return d as T;
}

/** Loads from an endpoint (see `api`); reloads when the address changes. The latest request wins. */
export function useApi<T>(path: string | null, delay = 0) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);
  const reload = useCallback(async () => {
    if (path === null) return;
    const mine = ++seq.current;
    setLoading(true);
    try {
      const d = await api<T>(path);
      if (mine === seq.current) {
        setData(d);
        setError(null);
      }
    } catch (e) {
      if (mine === seq.current) setError(e instanceof Error ? e.message : "Could not load");
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [path]);
  useEffect(() => {
    const t = setTimeout(reload, delay);
    return () => clearTimeout(t);
  }, [reload, delay]);
  return { data, error, loading, reload };
}

export const btn = {
  primary: "inline-flex items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-60",
  plain: "inline-flex items-center justify-center gap-2 rounded-lg border border-border bg-card px-4 py-2.5 text-sm font-medium hover:bg-muted disabled:opacity-60",
  danger: "inline-flex items-center justify-center gap-2 rounded-lg bg-destructive px-4 py-2.5 text-sm font-medium text-destructive-foreground hover:bg-destructive/90 disabled:opacity-60",
  icon: "inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40",
};
export const control = "w-full rounded-lg border border-input bg-background px-3 py-2.5 text-base text-foreground focus:outline-none focus:ring-2 focus:ring-gold/60 sm:text-sm";

export function PageHead({ title, about, children }: { title: string; about?: string; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
      <div>
        <h1 className="font-serif text-3xl text-foreground">{title}</h1>
        {about && <p className="mt-0.5 text-sm text-muted-foreground">{about}</p>}
      </div>
      {children && <div className="flex flex-wrap gap-2 print:hidden">{children}</div>}
    </div>
  );
}

/** Headline figures in one ruled strip. */
export function Figures({ items }: { items: { label: string; value: string; tone?: "bad" | "good"; hint?: string }[] }) {
  return (
    <dl className="mt-6 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-border bg-border lg:grid-flow-col lg:auto-cols-fr lg:grid-cols-none">
      {items.map((i, n) => (
        <div key={i.label} className={`bg-card px-4 py-3.5 sm:px-5 ${items.length % 2 && n === items.length - 1 ? "col-span-2 lg:col-span-1" : ""}`}>
          <dt className="text-sm text-muted-foreground">{i.label}</dt>
          <dd className={`mt-0.5 text-xl font-semibold tabular-nums ${i.tone === "bad" ? "text-destructive" : i.tone === "good" ? "text-forest" : "text-foreground"}`}>{i.value}</dd>
          {i.hint && <dd className="text-xs text-muted-foreground">{i.hint}</dd>}
        </div>
      ))}
    </dl>
  );
}

export function Field({ label, hint, children, className = "" }: { label: string; hint?: string; children: ReactNode; className?: string }) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1 block text-sm text-muted-foreground">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-muted-foreground">{hint}</span>}
    </label>
  );
}
export const Input = (p: InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={`${control} ${p.className ?? ""}`} />;
export const Select = (p: SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={`${control} ${p.className ?? ""}`} />;

/** A rupee amount typed by hand. */
export function AmountInput({ value, onChange, ...p }: { value: string; onChange: (v: string) => void } & Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange">) {
  return (
    <span className="relative block">
      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">₹</span>
      <input {...p} inputMode="decimal" value={value} onChange={(e) => /^\d*\.?\d{0,2}$/.test(e.target.value) && onChange(e.target.value)} className={`${control} pl-7 text-right tabular-nums`} />
    </span>
  );
}

const TYPE_LABEL: Record<AccountType, string> = { ASSET: "Assets", LIABILITY: "Liabilities", EQUITY: "Equity", INCOME: "Income", COGS: "Cost Of Goods Sold", EXPENSE: "Operating Expenses" };
export { TYPE_LABEL };

/** An account picker grouped by type. */
export function AccountSelect({ accounts, value, onChange, filter, placeholder = "Choose an account", label }: { accounts: AccountOption[]; value: string; onChange: (id: string) => void; filter?: (a: AccountOption) => boolean; placeholder?: string; label?: string }) {
  const list = filter ? accounts.filter(filter) : accounts;
  const types = (Object.keys(TYPE_LABEL) as AccountType[]).filter((t) => list.some((a) => a.type === t));
  return (
    <Select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
      <option value="">{placeholder}</option>
      {types.map((t) => (
        <optgroup key={t} label={TYPE_LABEL[t]}>
          {list.filter((a) => a.type === t).map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </optgroup>
      ))}
    </Select>
  );
}
/** What an expense or bill line can be booked to (also drawings, loans, equipment and GST paid over). */
export const isCost = (a: AccountOption) => !a.isMoney && a.type !== "INCOME" && !["payable", "receivable", "input_gst"].includes(a.key ?? "");
export const useAccounts = () => useApi<{ accounts: AccountOption[] }>("chart?plain=1").data?.accounts ?? [];

export function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <label className="relative block w-full sm:w-64">
      <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
      <input type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} className={`${control} bg-card pl-9`} />
    </label>
  );
}

const PILL: Record<string, [string, string]> = {
  PAID: ["Paid", "bg-forest/10 text-forest"],
  PARTIAL: ["Partly Paid", "bg-gold/20 text-[oklch(0.45_0.1_70)]"],
  UNPAID: ["Unpaid", "bg-muted text-foreground/80"],
  OPEN: ["Unpaid", "bg-muted text-foreground/80"],
  OVERDUE: ["Overdue", "bg-destructive/10 text-destructive"],
  VOID: ["Void", "bg-muted text-muted-foreground line-through"],
  REFUNDED: ["Refunded", "bg-muted text-muted-foreground"],
};
export function StatusPill({ status }: { status: string }) {
  const [text, cls] = PILL[status] ?? [status, "bg-muted"];
  return <span className={`inline-flex whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-medium ${cls}`}>{text}</span>;
}

export type Column<T> = { label: string; cell: (r: T) => ReactNode; right?: boolean; className?: string };

/** A table on larger screens; on phones each row is a card drawn by `card`. */
export function DataTable<T>({ rows, columns, rowKey, card, loading, error, empty, onRow }: { rows: T[] | undefined; columns: Column<T>[]; rowKey: (r: T) => string; card: (r: T) => ReactNode; loading: boolean; error?: string | null; empty: ReactNode; onRow?: (r: T) => void }) {
  if (error) return <Notice tone="bad">{error}</Notice>;
  if (!rows) return <div className="mt-4 h-64 animate-pulse rounded-xl border border-border bg-card" />;
  if (!rows.length) return <div className="mt-4 rounded-xl border border-dashed border-border bg-card px-6 py-14 text-center text-sm text-muted-foreground">{empty}</div>;
  // Buttons and checkboxes inside a row do their own thing.
  const open = (r: T) => (e: React.MouseEvent) => !(e.target as HTMLElement).closest("button,a,input,label") && onRow?.(r);
  return (
    <div className={`mt-4 overflow-hidden rounded-xl border border-border bg-card transition-opacity ${loading ? "opacity-70" : ""}`}>
      <table className="hidden w-full text-sm md:table">
        <thead className="border-b border-border bg-muted/50 text-left">
          <tr>
            {columns.map((c) => (
              <th key={c.label} className={`px-4 py-2.5 font-medium text-muted-foreground ${c.right ? "text-right" : ""} ${c.className ?? ""}`}>
                {c.label.startsWith("_") ? <span className="sr-only">{c.label.slice(1)}</span> : c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={rowKey(r)} onClick={open(r)} className={`border-b border-border/70 last:border-0 ${onRow ? "cursor-pointer hover:bg-muted/40" : ""}`}>
              {columns.map((c) => (
                <td key={c.label} className={`px-4 py-2.5 ${c.right ? "text-right tabular-nums" : ""} ${c.className ?? ""}`}>
                  {c.cell(r)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="divide-y divide-border md:hidden">
        {rows.map((r) => (
          <div key={rowKey(r)} onClick={open(r)} className={`px-4 py-3 text-sm ${onRow ? "cursor-pointer active:bg-muted/50" : ""}`}>
            {card(r)}
          </div>
        ))}
      </div>
    </div>
  );
}

/** The usual phone card: who and how much, then the small print. */
export function CardRow({ title, amount, meta, side }: { title: ReactNode; amount: ReactNode; meta: ReactNode; side?: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <div className="truncate font-medium text-foreground">{title}</div>
        <div className="mt-0.5 text-xs text-muted-foreground">{meta}</div>
      </div>
      <div className="shrink-0 text-right">
        <div className="font-medium tabular-nums text-foreground">{amount}</div>
        {side && <div className="mt-1">{side}</div>}
      </div>
    </div>
  );
}

export function Notice({ tone = "info", children }: { tone?: "info" | "bad"; children: ReactNode }) {
  return <div role={tone === "bad" ? "alert" : undefined} className={`mt-4 rounded-xl border p-3.5 text-sm ${tone === "bad" ? "border-destructive/30 bg-destructive/5 text-destructive" : "border-gold/50 bg-gold/10 text-foreground"}`}>{children}</div>;
}

/** A dialog with a form: one save button, errors shown in place, and nothing lost on failure. */
export function FormModal({ title, size, submit, save, onClose, onSaved, children, footer }: { title: string; size?: "sm" | "md" | "lg"; submit: string; save: () => Promise<string>; onClose: () => void; onSaved: () => void; children: ReactNode; footer?: ReactNode }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      toast.success(await save());
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save");
      setBusy(false);
    }
  }
  return (
    <Modal title={title} onClose={onClose} busy={busy} size={size}>
      <form onSubmit={onSubmit}>
        {children}
        {error && <p role="alert" className="mt-4 text-sm text-destructive">{error}</p>}
        <div className="mt-6 flex flex-wrap items-center justify-end gap-2">
          {footer && <div className="mr-auto">{footer}</div>}
          <button type="button" onClick={onClose} disabled={busy} className={btn.plain}>
            Cancel
          </button>
          <button type="submit" disabled={busy} className={btn.primary}>
            {busy && <Loader2 className="h-4 w-4 animate-spin" />} {submit}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** "Are you sure?" for deleting something. */
export function ConfirmDelete({ title, children, action, onClose, onDone }: { title: string; children: ReactNode; action: () => Promise<string>; onClose: () => void; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal title={title} onClose={onClose} busy={busy} size="sm">
      <p className="text-sm text-foreground/80">{children}</p>
      {error && <p role="alert" className="mt-4 text-sm text-destructive">{error}</p>}
      <div className="mt-6 flex justify-end gap-2">
        <button autoFocus onClick={onClose} disabled={busy} className={btn.plain}>
          Keep
        </button>
        <button
          disabled={busy}
          className={btn.danger}
          onClick={async () => {
            setBusy(true);
            setError(null);
            try {
              toast.success(await action());
              onDone();
            } catch (e) {
              setError(e instanceof Error ? e.message : "Could not delete");
              setBusy(false);
            }
          }}
        >
          {busy && <Loader2 className="h-4 w-4 animate-spin" />} Delete
        </button>
      </div>
    </Modal>
  );
}

// ---------- periods ----------

export type Period = { preset: string; from: string; to: string };
const pad = (n: number) => String(n).padStart(2, "0");
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** Zoho-style date ranges on the Indian financial year (April–March). */
export function periodOf(preset: string, today = todayKey()): { from: string; to: string } {
  const [y, m] = today.split("-").map(Number);
  const fy = m >= 4 ? y : y - 1;
  const month = (yy: number, mm: number) => ({ from: `${yy}-${pad(mm)}-01`, to: `${yy}-${pad(mm)}-${lastDay(yy, mm)}` });
  const q = Math.floor((m - 1) / 3) * 3 + 1;
  switch (preset) {
    case "today":
      return { from: today, to: today };
    case "month":
      return month(y, m);
    case "last-month":
      return m === 1 ? month(y - 1, 12) : month(y, m - 1);
    case "quarter":
      return { from: `${y}-${pad(q)}-01`, to: month(y, q + 2).to };
    case "last-year":
      return { from: `${fy - 1}-04-01`, to: `${fy}-03-31` };
    default:
      return { from: `${fy}-04-01`, to: `${fy + 1}-03-31` };
  }
}
const PRESETS: [string, string][] = [["today", "Today"], ["month", "This Month"], ["last-month", "Last Month"], ["quarter", "This Quarter"], ["year", "This Financial Year"], ["last-year", "Last Financial Year"], ["custom", "Custom Dates"]];

export function PeriodPicker({ value, onChange, allowAll }: { value: Period; onChange: (p: Period) => void; allowAll?: boolean }) {
  const id = useId();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select
        id={id}
        aria-label="Period"
        value={value.preset}
        onChange={(e) => {
          const preset = e.target.value;
          onChange(preset === "custom" ? { ...value, preset, ...(value.from ? {} : periodOf("month")) } : preset === "all" ? { preset, from: "", to: "" } : { preset, ...periodOf(preset) });
        }}
        className={`${control} w-auto bg-card`}
      >
        {allowAll && <option value="all">All Dates</option>}
        {PRESETS.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
      {value.preset === "custom" && (
        <>
          <input type="date" aria-label="From" value={value.from} max={value.to} onChange={(e) => e.target.value && onChange({ ...value, from: e.target.value })} className={`${control} w-auto bg-card`} />
          <input type="date" aria-label="To" value={value.to} min={value.from} onChange={(e) => e.target.value && onChange({ ...value, to: e.target.value })} className={`${control} w-auto bg-card`} />
        </>
      )}
    </div>
  );
}
export const periodQuery = (p: Period) => `${p.from ? `&from=${p.from}` : ""}${p.to ? `&to=${p.to}` : ""}`;
