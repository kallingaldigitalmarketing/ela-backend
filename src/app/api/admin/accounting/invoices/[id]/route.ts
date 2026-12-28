import { prisma } from "@/lib/db";
import { AccountingError, adminRoute } from "@/lib/accounting/guard";
import { keyLookup, loadAccounts, loadInvoices, loadSettings } from "@/lib/accounting/books";
import { gatewayPaid, gstInside, impliedCash, invoiceRef, invoiceState, orderEntries } from "@/lib/accounting/ledger";
import { istDateKey } from "@/lib/delivery";

export const runtime = "nodejs";

/** GET — one invoice: its lines, payments and the entries it makes in the books. */
export const GET = adminRoute<{ id: string }>(async ({ params }) => {
  const [[doc], accounts, settings, extra] = await Promise.all([
    loadInvoices({ id: params.id }),
    loadAccounts(),
    loadSettings(),
    prisma.order.findUnique({ where: { id: params.id }, select: { items: true, address: true, couponCode: true, couponDiscount: true, membershipDiscount: true, razorpayPaymentId: true, cashfreePaymentId: true } }),
  ]);
  if (!doc || !extra) throw new AccountingError("Invoice not found.", 404);
  const names = new Map(accounts.map((a) => [a.id, a.name]));
  return {
    invoice: {
      ...doc,
      ...extra,
      ref: invoiceRef(doc),
      state: invoiceState(doc, istDateKey()),
      online: gatewayPaid(doc),
      impliedCash: impliedCash(doc),
      tax: gstInside(doc.total * 100, doc.date, settings.gst),
      receipts: doc.receipts.map((r) => ({ ...r, account: names.get(r.accountId) })),
    },
    entries: orderEntries(doc, keyLookup(accounts), settings.gst).map((e) => ({ ...e, lines: e.lines.map((l) => ({ ...l, account: names.get(l.accountId) })) })),
  };
});
