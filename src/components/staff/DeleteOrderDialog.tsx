"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Loader2, Trash2, TriangleAlert } from "lucide-react";
import { Modal } from "@/components/staff/Modal";
import { inr } from "@/lib/utils";
import { STATUS_LABEL, type OrderStatus } from "@/lib/order-status";

export type DeletableOrder = {
  id: string;
  invoiceNo: string | null;
  customerName: string;
  total: number;
  status: OrderStatus;
  source?: string;
  paymentStatus: string;
  refundStatus?: string | null;
  cashfreePaymentId?: string | null;
  razorpayPaymentId?: string | null;
};

/** Asks an administrator to confirm before an order is deleted for good. */
export function DeleteOrderDialog({ order: o, onClose, onDeleted }: { order: DeletableOrder; onClose: () => void; onDeleted: (id: string) => void }) {
  const [reason, setReason] = useState("");
  // Not cooked yet: its dishes can be sold again.
  const [restock, setRestock] = useState(o.status === "PLACED");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setError(null), [reason, restock]);

  const ref = `#${o.id.slice(-6).toUpperCase()}`;
  const refunding = o.refundStatus === "REQUESTED" || o.refundStatus === "PENDING";
  const held = !!(o.cashfreePaymentId || o.razorpayPaymentId) && o.paymentStatus !== "REFUNDED";
  const blocked = refunding ? "A refund for this order is still going through. Delete it once the refund is complete." : held ? "The customer paid for this order online. Use Refund on the order first, then delete it." : null;

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/orders/${o.id}`, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason, restock }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || "Could not delete the order");
      toast.success(`Order ${ref} deleted`, { description: d.restocked ? "Its dishes are back in stock." : undefined });
      onDeleted(o.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not delete the order");
      setBusy(false);
    }
  }

  return (
    <Modal title={`Delete Order ${ref}?`} onClose={onClose} busy={busy} size="sm">
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 rounded-xl bg-muted/60 p-4 text-sm">
        <dt className="text-muted-foreground">Customer</dt>
        <dd className="text-right font-medium">{o.customerName}</dd>
        {o.invoiceNo && (
          <>
            <dt className="text-muted-foreground">Invoice</dt>
            <dd className="text-right">{o.invoiceNo}</dd>
          </>
        )}
        <dt className="text-muted-foreground">Status</dt>
        <dd className="text-right">{STATUS_LABEL[o.status]}</dd>
        <dt className="text-muted-foreground">Total</dt>
        <dd className="text-right font-semibold tabular-nums">{inr(o.total)}</dd>
      </dl>

      {blocked ? (
        <p className="mt-4 flex gap-2.5 rounded-xl border border-gold/50 bg-gold/10 p-3.5 text-sm text-foreground">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" /> {blocked}
        </p>
      ) : (
        <>
          <p className="mt-4 text-sm text-foreground/80">
            The order, its invoice and its payments are removed from the order board, reports and accounts. This can&apos;t be undone. A copy stays in Audit, and the customer is not told. To cancel it and let the customer know, set its status to Cancelled instead.
            {o.source === "subscription" && " Generating meal plans again for the same day will create this order again."}
          </p>
          {o.invoiceNo && (
            <label className="mt-4 flex items-center gap-2.5 text-sm">
              <input type="checkbox" checked={restock} onChange={(e) => setRestock(e.target.checked)} className="h-4 w-4 accent-forest" /> Put the dishes back in stock
            </label>
          )}
          <label className="mt-4 block">
            <span className="text-sm text-muted-foreground">Reason (Optional)</span>
            <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} placeholder="Duplicate order, test order…" className="mt-1 w-full rounded-lg border border-input bg-background px-3 py-2.5 text-base focus:outline-none focus:ring-2 focus:ring-gold/60 sm:text-sm" />
          </label>
        </>
      )}
      {error && <p role="alert" className="mt-4 text-sm text-destructive">{error}</p>}

      <div className="mt-6 flex justify-end gap-2">
        <button autoFocus onClick={onClose} disabled={busy} className="rounded-lg border border-border px-4 py-2.5 text-sm font-medium hover:bg-muted">
          {blocked ? "Close" : "Keep Order"}
        </button>
        {!blocked && (
          <button onClick={remove} disabled={busy} className="inline-flex items-center gap-2 rounded-lg bg-destructive px-4 py-2.5 text-sm font-medium text-destructive-foreground hover:bg-destructive/90 disabled:opacity-60">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />} Delete Order
          </button>
        )}
      </div>
    </Modal>
  );
}
