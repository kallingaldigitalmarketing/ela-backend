import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { loadSettings } from "@/lib/accounting/books";
import { prisma } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { invoiceShare } from "@/lib/share-links";
import { InvoiceView } from "@/components/docs/InvoiceView";
import { DocToolbar } from "@/components/docs/DocToolbar";

export const dynamic = "force-dynamic";

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const s = await getSession();
  if (!s) redirect(`/login?next=/orders/${id}/invoice`);

  const order = await prisma.order.findUnique({ where: { id }, include: { items: true, deliverySlot: true, receipts: true } });
  if (!order) notFound();
  if (s.role === "customer" && order.customerId !== s.sub) redirect("/orders");

  const back = (
    <Link href="/orders" className="inline-flex items-center gap-2 text-sm text-foreground/70 hover:text-foreground">
      <ArrowLeft className="h-4 w-4" /> Back To Orders
    </Link>
  );
  return <InvoiceView order={order} tax={await loadSettings()} toolbar={<DocToolbar back={back} share={invoiceShare(order)} />} />;
}
