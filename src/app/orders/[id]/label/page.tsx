import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { prisma } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { labelShare } from "@/lib/share-links";
import { LabelView } from "@/components/docs/LabelView";
import { DocToolbar } from "@/components/docs/DocToolbar";

export const dynamic = "force-dynamic";

/** Kitchen delivery label (see LabelView). */
export default async function LabelPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const s = await getSession();
  if (!s) redirect(`/staff/login`);
  if (s.role === "customer") redirect("/orders");

  const order = await prisma.order.findUnique({ where: { id }, include: { items: true, deliverySlot: true, receipts: true } });
  if (!order) notFound();

  const back = (
    <Link href="/kitchen" className="inline-flex items-center gap-2 text-sm text-foreground/70 hover:text-foreground">
      <ArrowLeft className="h-4 w-4" /> Back to board
    </Link>
  );
  return <LabelView order={order} toolbar={<DocToolbar back={back} share={labelShare(order)} />} />;
}
