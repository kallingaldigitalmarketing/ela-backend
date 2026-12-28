"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Download, FileText, HandCoins, Loader2, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Modal } from "@/components/staff/Modal";
import { DeleteOrderDialog, type DeletableOrder } from "@/components/staff/DeleteOrderDialog";
import { downloadCsv } from "@/lib/export";
import {
  AccountSelect, AmountInput, api, btn, CardRow, ConfirmDelete, control, DataTable, dmy, Field, Figures, FormModal, Input, PageHead, PeriodPicker, periodQuery, rs, SearchBox, Select, StatusPill, todayKey, useAccounts, useApi,
  type Period,
} from "./ui";

type Row = { id: string; ref: string; date: string; dueDate: string; customerName: string; customerPhone: string; method: string; orderStatus: string; source: string; total: number; received: number; refunded: number; balance: number; credit: number; status: string };
type List = { rows: Row[]; count: number; pages: number; page: number; summary: { invoiced: number; received: number; outstanding: number; overdue: number; toCollect: number } };

const STATUSES: [string, string][] = [["", "All Statuses"], ["OPEN", "Not Fully Paid"], ["COLLECT", "Delivered, Not Collected"], ["OVERDUE", "Overdue"], ["PAID", "Paid"], ["REFUNDED", "Refunded"], ["VOID", "Void"]];
const METHOD: Record<string, string> = { razorpay: "Online", cashfree: "Online", cod: "Cash On Delivery", manual: "Manual" };
const MODES = ["Cash", "UPI", "Bank Transfer", "Card", "Cheque"];

export function Invoices() {
  const params = useSearchParams();
  const [status, setStatus] = useState(params.get("status") ?? "");
  const [q, setQ] = useState("");
  const [customer, setCustomer] = useState(params.get("customer") ?? "");
  const [method, setMethod] = useState("");
  const [period, setPeriod] = useState<Period>({ preset: "all", from: "", to: "" });
  const [page, setPage] = useState(1);
  const [picked, setPicked] = useState<Map<string, Row>>(new Map());
  const [paying, setPaying] = useState<Row[] | null>(null);
  const [open, setOpen] = useState<string | null>(params.get("open"));
  const [creating, setCreating] = useState(params.get("new") === "1");

  const filter = `status=${status}&method=${method}&q=${encodeURIComponent(q)}&customer=${customer}${periodQuery(period)}`;
  const { data, loading, error, reload } = useApi<List>(`invoices?${filter}&page=${page}`, 200);
  // A new filter starts from its first page with nothing ticked.
  useEffect(() => {
    setPage(1);
    setPicked(new Map());
  }, [filter]);

  const payable = useMemo(() => (data?.rows ?? []).filter((r) => r.balance > 0), [data]);
  const allPicked = payable.length > 0 && payable.every((r) => picked.has(r.id));
  const toggle = (r: Row) =>
    setPicked((m) => {
      const n = new Map(m);
      if (!n.delete(r.id)) n.set(r.id, r);
      return n;
    });
  const tick = (r: Row) => (r.balance > 0 ? <input type="checkbox" className="h-4 w-4 accent-forest" checked={picked.has(r.id)} onChange={() => toggle(r)} aria-label={`Select ${r.ref}`} /> : null);

  async function everything(): Promise<Row[]> {
    return (await api<List>(`invoices?${filter}&all=1`)).rows;
  }
  async function pickAll() {
    const rows = (await everything()).filter((r) => r.balance > 0);
    if (rows.length > 500) toast.message("The first 500 invoices were selected.");
    setPicked(new Map(rows.slice(0, 500).map((r) => [r.id, r])));
  }
  async function exportCsv() {
    const rows = await everything();
    if (!rows.length) return toast.error("Nothing to export");
    downloadCsv(`invoices-${todayKey()}.csv`, rows.map((r) => ({ Date: r.date, Invoice: r.ref, Customer: r.customerName, Phone: r.customerPhone, Method: METHOD[r.method] ?? r.method, Status: r.status, "Due Date": r.dueDate, Amount: r.total / 100, Received: r.received / 100, Refunded: r.refunded / 100, "Balance Due": r.balance / 100 })));
  }
  const changed = () => {
    setPicked(new Map());
    setPaying(null);
    void reload();
  };
  const s = data?.summary;

  return (
    <div>
      <PageHead title="Invoices" about="Every order is invoiced on its own. Add walk-in or catering sales by hand.">
        <button onClick={exportCsv} className={btn.plain}>
          <Download className="h-4 w-4" /> Export
        </button>
        <button onClick={() => setCreating(true)} className={btn.primary}>
          <Plus className="h-4 w-4" /> New Invoice
        </button>
      </PageHead>
      <Figures
        items={[
          { label: "Invoiced", value: s ? rs(s.invoiced) : "—" },
          { label: "Received", value: s ? rs(s.received) : "—" },
          { label: "Outstanding", value: s ? rs(s.outstanding) : "—" },
          { label: "Overdue", value: s ? rs(s.overdue) : "—", tone: s && s.overdue > 0 ? "bad" : undefined },
        ]}
      />

      <div className="mt-5 flex flex-wrap items-center gap-2">
        <SearchBox value={q} onChange={setQ} placeholder="Invoice, name or phone" />
        <Select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status" className="w-auto! min-w-0 flex-1 bg-card sm:flex-none">
          {STATUSES.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </Select>
        <Select value={method} onChange={(e) => setMethod(e.target.value)} aria-label="Payment Method" className="w-auto! min-w-0 flex-1 bg-card sm:flex-none">
          <option value="">All Methods</option>
          <option value="online">Online</option>
          <option value="cod">Cash On Delivery</option>
          <option value="manual">Manual</option>
        </Select>
        <PeriodPicker value={period} onChange={setPeriod} allowAll />
        {customer && (
          <button onClick={() => setCustomer("")} className="inline-flex items-center gap-1.5 rounded-md bg-muted px-2.5 py-1.5 text-sm">
            Customer {customer} <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {payable.length > 0 && (
        <div className="mt-4 flex min-h-11 flex-wrap items-center gap-x-4 gap-y-2 text-sm">
          <label className="inline-flex items-center gap-2 md:hidden">
            <input type="checkbox" className="h-4 w-4 accent-forest" checked={allPicked} onChange={() => setPicked(allPicked ? new Map() : new Map(payable.map((r) => [r.id, r])))} /> Select Unpaid
          </label>
          {picked.size > 0 ? (
            <>
              <span className="font-medium">
                {picked.size} selected · {rs([...picked.values()].reduce((n, r) => n + r.balance, 0))}
              </span>
              {(data?.pages ?? 1) > 1 && allPicked && (
                <button onClick={pickAll} className="text-forest underline underline-offset-4">
                  Select Every Unpaid Invoice In This List
                </button>
              )}
              <button onClick={() => setPaying([...picked.values()])} className={`${btn.primary} py-2!`}>
                <HandCoins className="h-4 w-4" /> Record Payment
              </button>
              <button onClick={() => setPicked(new Map())} className="text-muted-foreground hover:underline">
                Clear
              </button>
            </>
          ) : (
            <span className="text-muted-foreground">Tick unpaid invoices to record several payments at once.</span>
          )}
        </div>
      )}

      <DataTable
        rows={data?.rows}
        loading={loading}
        error={error}
        rowKey={(r) => r.id}
        onRow={(r) => setOpen(r.id)}
        empty="No invoices match these filters."
        columns={[
          { label: "_Select", cell: tick, className: "w-10 pr-0!" },
          { label: "Date", cell: (r) => dmy(r.date), className: "whitespace-nowrap text-muted-foreground" },
          { label: "Invoice", cell: (r) => <button onClick={() => setOpen(r.id)} className="font-medium text-forest hover:underline">{r.ref}</button> },
          { label: "Customer", cell: (r) => r.customerName },
          { label: "Method", cell: (r) => METHOD[r.method] ?? r.method, className: "hidden whitespace-nowrap text-muted-foreground xl:table-cell" },
          { label: "Status", cell: (r) => <StatusPill status={r.status} /> },
          { label: "Due Date", cell: (r) => dmy(r.dueDate), className: "hidden whitespace-nowrap text-muted-foreground lg:table-cell" },
          { label: "Amount", cell: (r) => rs(r.total), right: true },
          { label: "Balance Due", cell: (r) => (r.balance ? <span className="font-medium">{rs(r.balance)}</span> : <span className="text-muted-foreground">—</span>), right: true },
        ]}
        card={(r) => (
          <div className="flex gap-3">
            {r.balance > 0 && <div className="pt-0.5">{tick(r)}</div>}
            <div className="min-w-0 flex-1">
              <CardRow title={r.customerName} amount={rs(r.total)} meta={`${r.ref} · ${dmy(r.date)}${r.balance ? ` · ${rs(r.balance)} due` : ""}`} side={<StatusPill status={r.status} />} />
            </div>
          </div>
        )}
      />

      {data && data.pages > 1 && (
        <div className="mt-4 flex items-center justify-between text-sm text-muted-foreground">
          <span>
            Page {data.page} of {data.pages} · {data.count} invoices
          </span>
          <span className="flex gap-2">
            <button disabled={page <= 1} onClick={() => setPage(page - 1)} className={btn.plain}>
              Previous
            </button>
            <button disabled={page >= data.pages} onClick={() => setPage(page + 1)} className={btn.plain}>
              Next
            </button>
          </span>
        </div>
      )}

      {creating && <NewInvoice onClose={() => setCreating(false)} onSaved={() => { setCreating(false); void reload(); }} />}
      {open && !paying && <InvoiceDetail id={open} onClose={() => setOpen(null)} onPay={(r) => setPaying([r])} onChanged={reload} />}
      {paying && <RecordPayment rows={paying} onClose={() => setPaying(null)} onSaved={changed} />}
    </div>
  );
}

function RecordPayment({ rows, onClose, onSaved }: { rows: Row[]; onClose: () => void; onSaved: () => void }) {
  const accounts = useAccounts();
  const one = rows.length === 1 ? rows[0] : null;
  const due = rows.reduce((n, r) => n + r.balance, 0);
  const [amount, setAmount] = useState(String((one?.balance ?? 0) / 100));
  const [mode, setMode] = useState("Cash");
  const [own, setOwn] = useState(!!one);
  const [date, setDate] = useState(todayKey());
  const [accountId, setAccountId] = useState("");
  const [reference, setReference] = useState("");
  const byKey = (k: string) => accounts.find((a) => a.key === k)?.id ?? "";
  const into = accountId || byKey(mode === "Cash" ? "cash" : "bank");

  return (
    <FormModal
      title="Record Payment"
      submit="Save Payment"
      onClose={onClose}
      onSaved={onSaved}
      save={async () => {
        const d = await api<{ recorded: number; total: number }>("receipts", "POST", { orderIds: rows.map((r) => r.id), ...(one ? { amount: Number(amount) } : {}), date: own ? date : null, accountId: into, mode, reference });
        return `${rs(d.total)} recorded`;
      }}
    >
      <p className="rounded-lg bg-muted/60 px-4 py-3 text-sm">
        {one ? (
          <>
            {one.ref} · {one.customerName} · <strong>{rs(one.balance)}</strong> due
          </>
        ) : (
          <>
            {rows.length} invoices paid in full · <strong>{rs(due)}</strong>
          </>
        )}
      </p>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        {one && (
          <Field label="Amount Received">
            <AmountInput value={amount} onChange={setAmount} required />
          </Field>
        )}
        <Field label="Payment Mode">
          <Select value={mode} onChange={(e) => setMode(e.target.value)}>
            {MODES.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </Select>
        </Field>
        <Field label="Payment Date">
          {!one && (
            <Select value={own ? "own" : "due"} onChange={(e) => setOwn(e.target.value === "own")} className="mb-2">
              <option value="due">Each Order&apos;s Delivery Day</option>
              <option value="own">One Date For All</option>
            </Select>
          )}
          {own && <Input type="date" value={date} max={todayKey()} onChange={(e) => setDate(e.target.value)} required />}
        </Field>
        <Field label="Deposit To">
          <AccountSelect accounts={accounts} value={into} onChange={setAccountId} filter={(a) => a.isMoney} />
        </Field>
        <Field label="Reference (Optional)">
          <Input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={80} placeholder="UPI or cheque number" />
        </Field>
      </div>
    </FormModal>
  );
}

type Detail = {
  invoice: DeletableOrder & {
    ref: string;
    date: string;
    dueDate: string;
    customerPhone: string;
    address: string;
    paymentMethod: string;
    subtotal: number;
    deliveryFee: number;
    couponCode: string | null;
    couponDiscount: number;
    membershipDiscount: number;
    tax: number;
    online: number;
    impliedCash: number;
    refundDate: string | null;
    items: { id: string; name: string; qty: number; price: number }[];
    receipts: { id: string; date: string; amount: number; mode: string; reference: string | null; account: string }[];
    state: Pick<Row, "total" | "received" | "refunded" | "balance" | "credit" | "status">;
  };
  entries: { date: string; kind: string; note: string; lines: { account: string; debit: number; credit: number }[] }[];
};

function InvoiceDetail({ id, onClose, onPay, onChanged }: { id: string; onClose: () => void; onPay: (r: Row) => void; onChanged: () => void }) {
  const { data, error, reload } = useApi<Detail>(`invoices/${id}`);
  const [removing, setRemoving] = useState<Detail["invoice"]["receipts"][number] | null>(null);
  const [deleting, setDeleting] = useState(false);
  const i = data?.invoice;

  if (deleting && i) return <DeleteOrderDialog order={i} onClose={() => setDeleting(false)} onDeleted={() => { onChanged(); onClose(); }} />;
  if (removing)
    return (
      <ConfirmDelete
        title="Delete This Payment?"
        action={async () => {
          await api(`receipts/${removing.id}`, "DELETE");
          return "Payment deleted";
        }}
        onClose={() => setRemoving(null)}
        onDone={() => {
          setRemoving(null);
          void reload();
          onChanged();
        }}
      >
        {rs(removing.amount)} received on {dmy(removing.date)} will be taken out of the books, and {i?.ref} will be owed again.
      </ConfirmDelete>
    );

  const line = (label: string, value: string, strong = false) => (
    <div className={`flex justify-between gap-6 ${strong ? "border-t border-border pt-2 text-base font-semibold" : "text-muted-foreground"}`}>
      <span>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );

  return (
    <Modal title={i ? `Invoice ${i.ref}` : "Invoice"} onClose={onClose} size="lg">
      {error && <p className="text-sm text-destructive">{error}</p>}
      {!i ? (
        !error && <Loader2 className="mx-auto my-16 h-6 w-6 animate-spin text-muted-foreground" />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {i.state.balance > 0 && (
              <button onClick={() => onPay({ id: i.id, ref: i.ref, customerName: i.customerName, balance: i.state.balance } as Row)} className={btn.primary}>
                <HandCoins className="h-4 w-4" /> Record Payment
              </button>
            )}
            <Link href={`/orders/${i.id}/invoice`} target="_blank" className={btn.plain}>
              <FileText className="h-4 w-4" /> Print Or Share
            </Link>
            <button onClick={() => setDeleting(true)} className={`${btn.plain} text-destructive`}>
              <Trash2 className="h-4 w-4" /> Delete
            </button>
            <span className="ml-auto">
              <StatusPill status={i.state.status} />
            </span>
          </div>

          <div className="mt-5 grid gap-x-10 gap-y-3 text-sm sm:grid-cols-2">
            <div>
              <div className="font-medium">{i.customerName}</div>
              <div className="text-muted-foreground">{i.customerPhone}</div>
              <div className="text-muted-foreground">{i.address}</div>
            </div>
            <div className="text-muted-foreground sm:text-right">
              <div>Invoice Date: {dmy(i.date)}</div>
              <div>Due Date: {dmy(i.dueDate)}</div>
              <div>{METHOD[i.paymentMethod] ?? i.paymentMethod}</div>
            </div>
          </div>

          <table className="mt-5 w-full text-sm">
            <thead className="border-y border-border text-left text-muted-foreground">
              <tr>
                <th className="py-2 font-medium">Item</th>
                <th className="py-2 text-right font-medium">Quantity</th>
                <th className="py-2 text-right font-medium">Rate</th>
                <th className="py-2 text-right font-medium">Amount</th>
              </tr>
            </thead>
            <tbody>
              {i.items.map((x) => (
                <tr key={x.id} className="border-b border-border/60 tabular-nums">
                  <td className="py-2">{x.name}</td>
                  <td className="py-2 text-right">{x.qty}</td>
                  <td className="py-2 text-right">{rs(x.price * 100)}</td>
                  <td className="py-2 text-right">{rs(x.price * x.qty * 100)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="ml-auto mt-3 max-w-xs space-y-1.5 text-sm">
            {line("Subtotal", rs(i.subtotal * 100))}
            {i.couponDiscount > 0 && line(`Coupon ${i.couponCode ?? ""}`, rs(-i.couponDiscount * 100))}
            {i.membershipDiscount > 0 && line("Member Discount", rs(-i.membershipDiscount * 100))}
            {i.deliveryFee > 0 && line("Delivery", rs(i.deliveryFee * 100))}
            {line("Total", rs(i.state.total), true)}
            {i.tax > 0 && line("GST Included", rs(i.tax))}
            {line("Received", rs(i.state.received))}
            {i.state.refunded > 0 && line("Refunded", rs(i.state.refunded))}
            {line("Balance Due", rs(i.state.balance), true)}
          </div>
          {i.state.status === "VOID" && i.state.credit > 0 && <p className="mt-3 text-sm text-destructive">{rs(i.state.credit)} was received for this cancelled order and is not refunded yet.</p>}

          {(i.online > 0 || i.impliedCash > 0 || i.receipts.length > 0) && (
            <>
              <h3 className="mt-6 font-serif text-lg">Payments</h3>
              <ul className="mt-1 divide-y divide-border/70 text-sm">
                {i.online > 0 && (
                  <li className="flex justify-between gap-3 py-2">
                    <span>{dmy(i.date)} · Paid Online</span>
                    <span className="tabular-nums">{rs(i.online)}</span>
                  </li>
                )}
                {i.impliedCash > 0 && (
                  <li className="flex justify-between gap-3 py-2">
                    <span>{dmy(i.date)} · Marked As Paid (Cash)</span>
                    <span className="tabular-nums">{rs(i.impliedCash)}</span>
                  </li>
                )}
                {i.receipts.map((r) => (
                  <li key={r.id} className="flex items-center justify-between gap-3 py-1.5">
                    <span>
                      {dmy(r.date)} · {r.mode} · {r.account}
                      {r.reference ? ` · ${r.reference}` : ""}
                    </span>
                    <span className="flex items-center gap-1 tabular-nums">
                      {rs(r.amount)}
                      <button onClick={() => setRemoving(r)} className={btn.icon} aria-label="Delete Payment">
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}

          <h3 className="mt-6 font-serif text-lg">Journal</h3>
          <p className="text-xs text-muted-foreground">How this invoice appears in the books.</p>
          {data.entries.length === 0 && <p className="mt-2 text-sm text-muted-foreground">Void invoices make no entries.</p>}
          {data.entries.map((e, n) => (
            <table key={n} className="mt-3 w-full table-fixed text-sm">
              <thead className="text-left text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="w-1/2 py-1.5 font-medium">{dmy(e.date)} · {e.note}</th>
                  <th className="py-1.5 text-right font-medium">Debit</th>
                  <th className="py-1.5 text-right font-medium">Credit</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {e.lines.map((l, k) => (
                  <tr key={k}>
                    <td className="py-1">{l.account}</td>
                    <td className="py-1 text-right">{l.debit ? rs(l.debit) : ""}</td>
                    <td className="py-1 text-right">{l.credit ? rs(l.credit) : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ))}
        </>
      )}
    </Modal>
  );
}

function NewInvoice({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const accounts = useAccounts();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [paid, setPaid] = useState(false);
  const [mode, setMode] = useState("Cash");
  const [lines, setLines] = useState([{ name: "", price: "", qty: "1" }]);
  const total = lines.reduce((n, l) => n + (Number(l.price) || 0) * (Number(l.qty) || 0), 0);
  const set = (k: number, patch: Partial<(typeof lines)[number]>) => setLines(lines.map((l, i) => (i === k ? { ...l, ...patch } : l)));

  return (
    <FormModal
      title="New Invoice"
      submit="Create Invoice"
      onClose={onClose}
      onSaved={onSaved}
      save={async () => {
        const items = lines.filter((l) => l.name.trim() || l.price).map((l) => ({ name: l.name.trim(), price: Number(l.price), qty: Number(l.qty) }));
        if (!items.length || items.some((i) => !i.name || !(i.price > 0) || !(i.qty > 0))) throw new Error("Give each line an item, a price and a quantity.");
        const accountId = accounts.find((a) => a.key === (mode === "Cash" ? "cash" : "bank"))?.id;
        const res = await fetch("/api/admin/accounts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ customerName: name.trim(), customerPhone: phone.trim(), items, paid, ...(paid ? { accountId, mode } : {}) }) });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(d.error || "Could not create the invoice");
        return `Invoice ${d.order.invoiceNo} created`;
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Customer Name">
          <Input value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} />
        </Field>
        <Field label="Phone" hint="An existing customer's number joins their record.">
          <Input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} required minLength={4} maxLength={20} />
        </Field>
      </div>
      <div className="mt-5 space-y-2">
        <div className="text-sm text-muted-foreground">Items (Price In Whole Rupees)</div>
        {lines.map((l, k) => (
          <div key={k} className="grid grid-cols-[1fr_1fr_auto] gap-2 sm:grid-cols-[1fr_7rem_5rem_auto]">
            <input value={l.name} onChange={(e) => set(k, { name: e.target.value })} placeholder="Item" aria-label="Item" className={`${control} col-span-3 sm:col-span-1`} />
            <input value={l.price} onChange={(e) => /^\d*$/.test(e.target.value) && set(k, { price: e.target.value })} inputMode="numeric" placeholder="Price" aria-label="Price" className={`${control} text-right`} />
            <input value={l.qty} onChange={(e) => /^\d*$/.test(e.target.value) && set(k, { qty: e.target.value })} inputMode="numeric" placeholder="Qty" aria-label="Quantity" className={`${control} text-right`} />
            <button type="button" disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, i) => i !== k))} className={btn.icon} aria-label="Remove Line">
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        ))}
        <button type="button" onClick={() => setLines([...lines, { name: "", price: "", qty: "1" }])} className="inline-flex items-center gap-1.5 text-sm font-medium text-forest hover:underline">
          <Plus className="h-4 w-4" /> Add Line
        </button>
      </div>
      <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={paid} onChange={(e) => setPaid(e.target.checked)} className="h-4 w-4 accent-forest" /> Already Paid
          </label>
          {paid && (
            <Select value={mode} onChange={(e) => setMode(e.target.value)} aria-label="Payment Mode" className="w-auto!">
              {MODES.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </Select>
          )}
        </div>
        <div className="text-lg font-semibold tabular-nums">Total {rs(total * 100)}</div>
      </div>
    </FormModal>
  );
}
