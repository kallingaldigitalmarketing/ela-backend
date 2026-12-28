import type { ReactNode } from "react";
import type { Prisma } from "@prisma/client";
import { inr } from "@/lib/utils";
import { gstInside, type GstRule } from "@/lib/accounting/ledger";
import { istDateKey } from "@/lib/delivery";
import { STATUS_LABEL, type OrderStatus } from "@/lib/order-status";

export type InvoiceOrder = Prisma.OrderGetPayload<{ include: { items: true; deliverySlot: true; receipts: true } }>;

export type InvoiceTax = { gst: GstRule; gstin: string | null; legalName: string | null };

/** The printable invoice (the order page and its shared link). */
export function InvoiceView({ order, toolbar, tax }: { order: InvoiceOrder; toolbar: ReactNode; tax: InvoiceTax }) {
  const paid = order.paymentStatus === "PAID";
  // GST is inside the prices; half goes to the centre and half to the state.
  const gst = gstInside(order.total * 100, istDateKey(order.createdAt), tax.gst);
  // Part payments recorded in accounting, in whole rupees.
  const received = Math.floor(order.receipts.reduce((n, r) => n + r.amount, 0) / 100);
  const cgst = Math.floor(gst / 2);
  const paise = (n: number) => `₹${(n / 100).toLocaleString("en-IN", { minimumFractionDigits: 2 })}`;

  return (
    <main className="min-h-screen bg-muted/40 py-10 print:bg-white print:py-0">
      <div className="mx-auto max-w-3xl px-4">
        {toolbar}

        <div data-doc className="rounded-2xl bg-white text-[#2D2D2D] shadow-soft ring-1 ring-black/5 p-8 print:shadow-none print:ring-0">
          {/* Header */}
          <div className="flex items-start justify-between gap-6 border-b border-black/10 pb-6">
            <div className="flex items-center gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/brand/ela-logo.png" alt="Ela & Co." width={64} height={64} className="h-16 w-16 object-contain" />
              <div>
                <div className="font-serif text-2xl">Ela &amp; Co.</div>
                <div className="text-xs uppercase tracking-[0.2em] text-[#4B5A24]">Ela Cuisine</div>
                <div className="mt-1 text-xs text-black/60">Pattom P.O., Thiruvananthapuram, Kerala — 695004</div>
                <div className="text-xs text-black/60">+91 79075 77979</div>
                {gst > 0 && (
                  <div className="text-xs text-black/60">
                    {tax.legalName ? `${tax.legalName} · ` : ""}GSTIN {tax.gstin}
                  </div>
                )}
              </div>
            </div>
            <div className="text-right">
              <div className="font-serif text-xl">{gst > 0 ? "Tax Invoice" : "Invoice"}</div>
              <div className="mt-1 text-sm font-medium">{order.invoiceNo || "—"}</div>
              <div className="text-xs text-black/60">{new Date(order.createdAt).toLocaleString("en-IN")}</div>
              <div className={`mt-2 inline-flex rounded-full px-3 py-1 text-xs font-medium ${paid ? "bg-green-100 text-green-700" : "bg-amber-100 text-amber-700"}`}>
                {paid ? "PAID" : order.paymentMethod === "cod" ? "COD — Pay On Delivery" : "UNPAID"}
              </div>
            </div>
          </div>

          {/* Bill to */}
          <div className="grid sm:grid-cols-2 gap-6 py-6 text-sm">
            <div>
              <div className="text-xs uppercase tracking-wider text-black/50">Billed To</div>
              <div className="mt-1 font-medium">{order.customerName}</div>
              <div className="text-black/70">{order.customerPhone}</div>
              <div className="text-black/70">{order.address}</div>
            </div>
            <div className="sm:text-right">
              <div className="text-xs uppercase tracking-wider text-black/50">Order</div>
              <div className="mt-1">#{order.id.slice(-6).toUpperCase()}</div>
              <div className="text-black/70">Status: {STATUS_LABEL[order.status as OrderStatus]}</div>
              <div className="text-black/70">Payment: {order.paymentMethod === "cod" ? "Cash On Delivery" : order.paymentMethod === "cashfree" ? "Online (Cashfree)" : order.paymentMethod === "manual" ? "Manual" : "Online (Razorpay)"}{order.paymentStatus === "REFUNDED" ? " · Refunded" : ""}</div>
              {order.deliveryDate && (
                <div className="text-black/70">
                  Delivery: {new Date(order.deliveryDate).toLocaleDateString("en-IN", { timeZone: "UTC", day: "numeric", month: "short" })}
                  {order.deliverySlot ? ` · ${order.deliverySlot.label}` : ""}
                </div>
              )}
            </div>
          </div>

          {/* Items */}
          <table className="w-full text-sm">
            <thead>
              <tr className="border-y border-black/10 text-left text-xs uppercase tracking-wider text-black/50">
                <th className="py-2">Item</th>
                <th className="py-2 text-center">Qty</th>
                <th className="py-2 text-right">Rate</th>
                <th className="py-2 text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {order.items.map((it) => (
                <tr key={it.id} className="border-b border-black/5">
                  <td className="py-3">{it.name}</td>
                  <td className="py-3 text-center">{it.qty}</td>
                  <td className="py-3 text-right">
                    {inr(it.price)}
                    {it.mrp > it.price && <span className="ml-1 text-xs text-black/40 line-through">{inr(it.mrp)}</span>}
                  </td>
                  <td className="py-3 text-right">{inr(it.price * it.qty)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          {/* Totals */}
          <div className="mt-4 ml-auto max-w-xs space-y-1.5 text-sm">
            <Row label="Subtotal" value={inr(order.subtotal)} />
            {order.discountTotal > 0 && <Row label="You Saved" value={`- ${inr(order.discountTotal)}`} green />}
            {order.membershipDiscount > 0 && <Row label="Member Discount" value={`- ${inr(order.membershipDiscount)}`} green />}
            {order.couponDiscount > 0 && <Row label={`Coupon${order.couponCode ? ` (${order.couponCode})` : ""}`} value={`- ${inr(order.couponDiscount)}`} green />}
            <Row label="Delivery" value={order.deliveryFee > 0 ? inr(order.deliveryFee) : "Free"} />
            <div className="my-2 border-t border-black/10" />
            <div className="flex items-center justify-between font-serif text-lg">
              <span>Total</span>
              <span>{inr(order.total)}</span>
            </div>
            {gst > 0 && (
              <>
                <Row label={`Includes CGST ${tax.gst.rate / 2}%`} value={paise(cgst)} />
                <Row label={`Includes SGST ${tax.gst.rate / 2}%`} value={paise(gst - cgst)} />
              </>
            )}
            {order.source === "subscription" && (
              <Row label="Prepaid By Meal Plan" value={`- ${inr(order.subtotal)}`} green />
            )}
            {/* Only a real up-front payment is worth showing; plain COD has none. */}
            {order.codConfirmPaid > 0 && (
              <Row label="Paid Online (Confirmation)" value={inr(order.codConfirmPaid)} green />
            )}
            {received > 0 && <Row label="Payment Received" value={inr(received)} green />}
            {order.paymentMethod === "cod" && !paid && order.codBalanceDue > received && (
              <div className="flex items-center justify-between font-medium">
                <span>{order.codConfirmPaid > 0 ? "Balance Due On Delivery" : "To Pay On Delivery"}</span>
                <span>{inr(order.codBalanceDue - received)}</span>
              </div>
            )}
          </div>

          <div className="mt-8 border-t border-black/10 pt-4 text-center text-xs text-black/50">
            Thank you for ordering from Ela &amp; Co. · Questions? WhatsApp us at +91 79075 77979
          </div>
        </div>
      </div>
    </main>
  );
}

function Row({ label, value, green }: { label: string; value: string; green?: boolean }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-black/60">{label}</span>
      <span className={green ? "text-green-600" : ""}>{value}</span>
    </div>
  );
}
