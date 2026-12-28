import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { labelShare, validOrderDocKey } from "@/lib/share-links";
import { LabelView } from "@/components/docs/LabelView";
import { DocToolbar } from "@/components/docs/DocToolbar";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Delivery Label", robots: { index: false, follow: false } };

/** A shared delivery label: opens without logging in, with the secret key from the Share button. */
export default async function SharedLabelPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ k?: string }> }) {
  const [{ id }, { k }] = await Promise.all([params, searchParams]);
  if (!validOrderDocKey("label", id, k)) notFound();
  const order = await prisma.order.findUnique({ where: { id }, include: { items: true, deliverySlot: true, receipts: true } });
  if (!order) notFound();
  return <LabelView order={order} toolbar={<DocToolbar share={labelShare(order)} />} />;
}
