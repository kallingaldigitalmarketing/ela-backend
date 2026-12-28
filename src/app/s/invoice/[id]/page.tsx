import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { loadSettings } from "@/lib/accounting/books";
import { prisma } from "@/lib/db";
import { invoiceShare, validOrderDocKey } from "@/lib/share-links";
import { InvoiceView } from "@/components/docs/InvoiceView";
import { DocToolbar } from "@/components/docs/DocToolbar";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Invoice", robots: { index: false, follow: false } };

/** A shared invoice: opens without logging in, with the secret key from the Share button. */
export default async function SharedInvoicePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ k?: string }> }) {
  const [{ id }, { k }] = await Promise.all([params, searchParams]);
  if (!validOrderDocKey("invoice", id, k)) notFound();
  const order = await prisma.order.findUnique({ where: { id }, include: { items: true, deliverySlot: true, receipts: true } });
  if (!order) notFound();
  return <InvoiceView order={order} tax={await loadSettings()} toolbar={<DocToolbar share={invoiceShare(order)} />} />;
}
